import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Mic,
  MicOff,
  Square,
  Send,
  Check,
  X,
  Volume2,
  AlertCircle,
  Loader2,
  Trash2,
} from 'lucide-react';
import {
  StudioData,
  UserRole,
  VoiceProposal,
  VoiceTranscriptItem,
} from '../types/studio';
import { getActiveAccessToken } from '../lib/supabaseCloud';

interface YaraAiWorkspaceProps {
  role: UserRole;
  designerId?: string;
  data: StudioData;
  proposals: VoiceProposal[];
  onAddProposal: (proposal: VoiceProposal) => void;
  onApproveProposal: (proposal: VoiceProposal) => Promise<void>;
  onRejectProposal: (proposalId: string) => void;
  onClearResolvedProposals: () => void;
}

type VoiceStatus = 'idle' | 'connecting' | 'listening' | 'speaking' | 'error';

function float32ToBase64Pcm16(samples: Float32Array): string {
  const buffer = new ArrayBuffer(samples.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64Pcm16ToFloat32(base64: string): Float32Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const floats = new Float32Array(new ArrayBuffer(sampleCount * 4));
  for (let i = 0; i < sampleCount; i++) {
    floats[i] = view.getInt16(i * 2, true) / 32768;
  }
  return floats;
}

const QUICK_PROMPTS = [
  'Give me a studio summary and overdue tasks',
  'Check each designer workload right now',
  'Assign a new deliverable task to a designer',
  'Add a comment on a task',
];

export const YaraAiWorkspace: React.FC<YaraAiWorkspaceProps> = ({
  role,
  designerId,
  data,
  proposals,
  onAddProposal,
  onApproveProposal,
  onRejectProposal,
  onClearResolvedProposals,
}) => {
  const [status, setStatus] = useState<VoiceStatus>('idle');
  const [muted, setMuted] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [textInput, setTextInput] = useState('');
  const [transcript, setTranscript] = useState<VoiceTranscriptItem[]>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const mutedRef = useRef(false);
  const statusRef = useRef<VoiceStatus>('idle');
  const micStreamRef = useRef<MediaStream | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const inputAnalyserRef = useRef<AnalyserNode | null>(null);
  const outputAnalyserRef = useRef<AnalyserNode | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const levelRef = useRef<number>(0);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [transcript]);

  // Keep server Live session synced with latest StudioData snapshot
  useEffect(() => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: 'context_update',
          studioSnapshot: {
            role,
            designerId,
            studioName: data.settings.studioName,
            brands: data.brands,
            designers: data.designers,
            tasks: data.tasks,
          },
        })
      );
    }
  }, [data, role, designerId]);

  const appendTranscript = useCallback(
    (speaker: 'user' | 'yara' | 'system', text: string) => {
      const clean = text.trim();
      if (!clean) return;
      setTranscript((prev) => {
        const last = prev[prev.length - 1];
        // Coalesce streaming fragments from the same speaker within the same turn
        if (last && last.speaker === speaker && speaker !== 'system') {
          const updated = [...prev];
          updated[updated.length - 1] = {
            ...last,
            text: `${last.text} ${clean}`.replace(/\s+/g, ' ').trim(),
          };
          return updated;
        }
        return [
          ...prev,
          {
            id: crypto.randomUUID(),
            speaker,
            text: clean,
            timestamp: new Date().toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            }),
          },
        ];
      });
    },
    []
  );

  const stopPlaybackQueue = useCallback(() => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // ignore already-stopped sources
      }
    }
    activeSourcesRef.current.clear();
    nextStartTimeRef.current = 0;
  }, []);

  const stopVoiceSession = useCallback(() => {
    stopPlaybackQueue();
    try {
      processorRef.current?.disconnect();
    } catch {
      // ignore
    }
    processorRef.current = null;

    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }

    if (inputCtxRef.current) {
      inputCtxRef.current.close().catch(() => {});
      inputCtxRef.current = null;
    }
    if (outputCtxRef.current) {
      outputCtxRef.current.close().catch(() => {});
      outputCtxRef.current = null;
    }
    inputAnalyserRef.current = null;
    outputAnalyserRef.current = null;

    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
    setStatus('idle');
    setMuted(false);
  }, [stopPlaybackQueue]);

  useEffect(() => {
    return () => {
      stopVoiceSession();
    };
  }, [stopVoiceSession]);

  // Reactive Audio Wave Visualizer Loop (Canvas)
  useEffect(() => {
    let rafId = 0;
    let phase = 0;

    const draw = () => {
      const canvas = canvasRef.current;
      if (!canvas) {
        rafId = requestAnimationFrame(draw);
        return;
      }
      const dpr = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      const targetW = Math.round(rect.width * dpr);
      const targetH = Math.round(rect.height * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        rafId = requestAnimationFrame(draw);
        return;
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      const w = rect.width;
      const h = rect.height;
      const cx = w / 2;
      const cy = h / 2;
      ctx.clearRect(0, 0, w, h);

      // Compute active amplitude & frequency spectrum from input/output Analysers
      const bins = new Uint8Array(64);
      let energy = 0;
      const outAnalyser = outputAnalyserRef.current;
      const inAnalyser = inputAnalyserRef.current;

      if (statusRef.current === 'speaking' && outAnalyser) {
        outAnalyser.getByteFrequencyData(bins);
      } else if (
        (statusRef.current === 'listening' || statusRef.current === 'speaking') &&
        inAnalyser &&
        !mutedRef.current
      ) {
        inAnalyser.getByteFrequencyData(bins);
      }

      for (let i = 0; i < bins.length; i++) {
        energy += bins[i];
      }
      const rawLevel = bins.length ? energy / (bins.length * 255) : 0;
      levelRef.current = levelRef.current * 0.78 + rawLevel * 0.22;
      const amp = levelRef.current;

      const isLight = document.documentElement.getAttribute('data-yara-theme') === 'light';
      const strokeRgb = isLight ? '17, 17, 17' : '255, 255, 255';

      phase += statusRef.current === 'idle' ? 0.015 : 0.045 + amp * 0.12;

      const baseRadius = Math.min(w, h) * 0.23;

      // 3 concentric harmonic wave rings
      for (let ring = 0; ring < 3; ring++) {
        const ringBase = baseRadius + 14 + ring * 16 + amp * (18 + ring * 8);
        const alpha =
          statusRef.current === 'idle'
            ? 0.14 - ring * 0.03
            : Math.min(0.75, 0.24 + amp * 0.65 - ring * 0.08);
        ctx.beginPath();
        const points = 90;
        for (let i = 0; i <= points; i++) {
          const angle = (i / points) * Math.PI * 2;
          const wave =
            Math.sin(angle * (4 + ring * 2) + phase * (ring % 2 === 0 ? 1 : -1.2)) *
            (statusRef.current === 'idle' ? 1.5 : 3 + amp * 18);
          const r = ringBase + wave;
          const x = cx + Math.cos(angle) * r;
          const y = cy + Math.sin(angle) * r;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.strokeStyle = `rgba(${strokeRgb}, ${Math.max(0.05, alpha)})`;
        ctx.lineWidth = ring === 0 ? 1.8 : 1.1;
        ctx.stroke();
      }

      // 48 radial frequency bars reacting around the mic orb
      const barCount = 48;
      for (let i = 0; i < barCount; i++) {
        const angle = (i / barCount) * Math.PI * 2 - Math.PI / 2;
        const binVal = bins[i % 32] / 255;
        const barLen =
          statusRef.current === 'idle'
            ? 5 + Math.sin(angle * 3 + phase) * 2
            : 7 + binVal * 34 + Math.sin(angle * 6 + phase * 2) * (amp * 8);

        const r1 = baseRadius + 4;
        const r2 = r1 + Math.max(4, barLen);
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(angle) * r1, cy + Math.sin(angle) * r1);
        ctx.lineTo(cx + Math.cos(angle) * r2, cy + Math.sin(angle) * r2);
        ctx.strokeStyle = `rgba(${strokeRgb}, ${
          statusRef.current === 'idle' ? 0.22 : Math.min(0.95, 0.35 + binVal * 0.65)
        })`;
        ctx.lineWidth = 2.2;
        ctx.lineCap = 'round';
        ctx.stroke();
      }

      ctx.restore();
      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const playAudioChunk = useCallback((base64Pcm: string) => {
    const ctx = outputCtxRef.current;
    const analyser = outputAnalyserRef.current;
    if (!ctx || !analyser) return;

    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }

    const floats = base64Pcm16ToFloat32(base64Pcm);
    if (floats.length === 0) return;

    const buffer = ctx.createBuffer(1, floats.length, 24000);
    buffer.copyToChannel(floats, 0);

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(analyser);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.015, nextStartTimeRef.current);
    nextStartTimeRef.current = startAt + buffer.duration;

    activeSourcesRef.current.add(src);
    setStatus('speaking');

    src.onended = () => {
      activeSourcesRef.current.delete(src);
      if (activeSourcesRef.current.size === 0 && wsRef.current?.readyState === WebSocket.OPEN) {
        setStatus('listening');
      }
    };
    src.start(startAt);
  }, []);

  const startVoiceSession = useCallback(async () => {
    setErrorText(null);
    setStatus('connecting');

    try {
      const accessToken = await getActiveAccessToken();
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      micStreamRef.current = stream;

      const inputCtx = new AudioContext({ sampleRate: 16000 });
      const outputCtx = new AudioContext({ sampleRate: 24000 });
      inputCtxRef.current = inputCtx;
      outputCtxRef.current = outputCtx;

      const inAnalyser = inputCtx.createAnalyser();
      inAnalyser.fftSize = 128;
      inputAnalyserRef.current = inAnalyser;

      const outAnalyser = outputCtx.createAnalyser();
      outAnalyser.fftSize = 128;
      outAnalyser.connect(outputCtx.destination);
      outputAnalyserRef.current = outAnalyser;

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${protocol}//${window.location.host}/api/live`);
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            type: 'init',
            accessToken,
            studioSnapshot: {
              role,
              designerId,
              studioName: data.settings.studioName,
              brands: data.brands,
              designers: data.designers,
              tasks: data.tasks,
            },
          })
        );
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'ready') {
            setStatus('listening');
            appendTranscript(
              'system',
              'YARA AI voice connected. Speak naturally to analyze tasks, add comments, or propose updates.'
            );

            // Wire microphone PCM capture -> WebSocket
            const source = inputCtx.createMediaStreamSource(stream);
            const processor = inputCtx.createScriptProcessor(4096, 1, 1);
            processorRef.current = processor;

            source.connect(inAnalyser);
            inAnalyser.connect(processor);
            processor.connect(inputCtx.destination);

            processor.onaudioprocess = (ev) => {
              if (mutedRef.current) return;
              if (ws.readyState !== WebSocket.OPEN) return;
              const pcm = ev.inputBuffer.getChannelData(0);
              const b64 = float32ToBase64Pcm16(pcm);
              ws.send(JSON.stringify({ type: 'audio', data: b64 }));
            };
          } else if (msg.type === 'audio' && msg.data) {
            playAudioChunk(msg.data);
          } else if (msg.type === 'input_transcript' && msg.text) {
            appendTranscript('user', msg.text);
          } else if (msg.type === 'output_transcript' && msg.text) {
            appendTranscript('yara', msg.text);
          } else if (msg.type === 'interrupted') {
            stopPlaybackQueue();
            setStatus('listening');
          } else if (msg.type === 'proposal' && msg.proposal) {
            onAddProposal(msg.proposal as VoiceProposal);
            appendTranscript(
              'system',
              `Proposal queued for approval: ${msg.proposal.title}`
            );
          } else if (msg.type === 'error') {
            setErrorText(msg.message || 'Voice connection error.');
            setStatus('error');
          } else if (msg.type === 'closed') {
            if (statusRef.current !== 'idle') {
              stopVoiceSession();
            }
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onerror = () => {
        setErrorText('Unable to connect to YARA AI voice channel.');
        stopVoiceSession();
        setStatus('error');
      };

      ws.onclose = () => {
        if (statusRef.current === 'listening' || statusRef.current === 'speaking') {
          stopVoiceSession();
        }
      };
    } catch (err: any) {
      setErrorText(
        err?.message ||
          'Microphone permission or voice connection failed. Please allow microphone access.'
      );
      stopVoiceSession();
      setStatus('error');
    }
  }, [
    role,
    designerId,
    data,
    appendTranscript,
    playAudioChunk,
    stopPlaybackQueue,
    stopVoiceSession,
    onAddProposal,
  ]);

  const sendTextPrompt = (promptText: string) => {
    const clean = promptText.trim();
    if (!clean) return;
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
      setErrorText('Tap the microphone button first to start your live YARA AI voice session.');
      return;
    }
    appendTranscript('user', clean);
    wsRef.current.send(JSON.stringify({ type: 'text', text: clean }));
    setTextInput('');
  };

  const handleApprove = async (proposal: VoiceProposal) => {
    await onApproveProposal(proposal);
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: 'proposal_resolution',
          proposalId: proposal.id,
          decision: 'approved',
          title: proposal.title,
        })
      );
    }
  };

  const handleReject = (proposal: VoiceProposal) => {
    onRejectProposal(proposal.id);
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: 'proposal_resolution',
          proposalId: proposal.id,
          decision: 'rejected',
          title: proposal.title,
        })
      );
    }
  };

  const pendingProposals = proposals.filter(
    (p) => p.status === 'pending' || p.status === 'applying' || p.status === 'error'
  );
  const resolvedProposals = proposals.filter(
    (p) => p.status === 'approved' || p.status === 'rejected'
  );

  const statusHeading =
    status === 'idle'
      ? 'Tap mic to start live conversation'
      : status === 'connecting'
        ? 'Connecting YARA AI voice...'
        : status === 'speaking'
          ? 'YARA AI is speaking'
          : muted
            ? 'Microphone muted'
            : 'Listening to your voice';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight">
            yara ai
          </h1>
          <p className="text-sm text-[var(--yara-ink-muted)] mt-1">
            Speak to analyze projects, ask questions, add work comments, or propose changes with approval.
          </p>
        </div>
        <div className="text-xs font-mono-num text-[var(--yara-ink-muted)]">
          {data.brands.length} brands · {data.designers.length} designers · {data.tasks.length} tasks
        </div>
      </div>

      {errorText && (
        <div className="rounded-2xl border border-red-500/40 bg-red-500/10 px-4 py-3 flex items-start gap-2.5 text-xs text-red-300">
          <AlertCircle size={16} className="shrink-0 mt-0.5" />
          <span>{errorText}</span>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Main Voice Mic Stage + Transcript */}
        <div className="xl:col-span-7 space-y-5">
          <section className="rounded-2xl border border-[var(--yara-border)] bg-[var(--yara-surface)] p-5 sm:p-7 flex flex-col items-center">
            <div className="relative w-[240px] h-[240px] sm:w-[280px] sm:h-[280px] flex items-center justify-center">
              <canvas
                ref={canvasRef}
                className="absolute inset-0 w-full h-full pointer-events-none"
                aria-hidden="true"
              />

              <button
                type="button"
                onClick={
                  status === 'idle' || status === 'error'
                    ? startVoiceSession
                    : stopVoiceSession
                }
                disabled={status === 'connecting'}
                aria-label={
                  status === 'idle' || status === 'error'
                    ? 'Start YARA AI voice conversation'
                    : 'End voice conversation'
                }
                className={`relative z-10 w-[82px] h-[82px] rounded-full flex items-center justify-center border transition-transform active:scale-95 ${
                  status === 'idle' || status === 'error'
                    ? 'bg-[var(--yara-accent)] text-[var(--yara-accent-ink)] border-[var(--yara-accent)] shadow-lg'
                    : 'bg-[var(--yara-bg-elevated)] text-[var(--yara-ink)] border-[var(--yara-ink)] shadow-xl'
                }`}
              >
                {status === 'connecting' ? (
                  <Loader2 size={28} className="animate-spin" />
                ) : status === 'idle' || status === 'error' ? (
                  <Mic size={28} />
                ) : status === 'speaking' ? (
                  <Volume2 size={28} />
                ) : (
                  <Square size={22} />
                )}
              </button>
            </div>

            <p className="mt-2 text-sm font-semibold text-center">{statusHeading}</p>
            <p className="mt-1 text-xs text-[var(--yara-ink-muted)] text-center max-w-md">
              Every brand, designer, task, status, or comment change proposed by voice requires your tap approval before saving.
            </p>

            {(status === 'listening' || status === 'speaking') && (
              <div className="mt-4 flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setMuted((m) => !m)}
                  className={`min-h-[44px] px-4 rounded-xl border text-xs font-semibold flex items-center gap-2 transition-colors ${
                    muted
                      ? 'bg-[var(--yara-accent)] text-[var(--yara-accent-ink)] border-[var(--yara-accent)]'
                      : 'bg-[var(--yara-bg-elevated)] text-[var(--yara-ink)] border-[var(--yara-border-strong)]'
                  }`}
                >
                  {muted ? <MicOff size={15} /> : <Mic size={15} />}
                  <span>{muted ? 'Unmute Mic' : 'Mute Mic'}</span>
                </button>
                <button
                  type="button"
                  onClick={stopVoiceSession}
                  className="min-h-[44px] px-4 rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-bg-elevated)] text-xs font-semibold text-[var(--yara-ink)] hover:border-[var(--yara-ink)] transition-colors"
                >
                  End Session
                </button>
              </div>
            )}

            {/* Quick Voice/Text Prompts */}
            <div className="w-full mt-6 pt-5 border-t border-[var(--yara-border)]">
              <p className="text-xs font-medium text-[var(--yara-ink-muted)] mb-2.5">
                Quick studio prompts
              </p>
              <div className="flex flex-wrap gap-2">
                {QUICK_PROMPTS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => sendTextPrompt(q)}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl border border-[var(--yara-border)] bg-[var(--yara-bg-elevated)] text-xs text-[var(--yara-ink)] hover:border-[var(--yara-ink)] transition-colors text-left"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* Live Transcript & Text Follow-Up */}
          <section className="rounded-2xl border border-[var(--yara-border)] bg-[var(--yara-surface)] p-4 sm:p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-display text-sm font-bold">Conversation Transcript</h2>
              {transcript.length > 0 && (
                <button
                  type="button"
                  onClick={() => setTranscript([])}
                  className="text-xs text-[var(--yara-ink-muted)] hover:text-[var(--yara-ink)]"
                >
                  Clear
                </button>
              )}
            </div>

            <div className="max-h-[260px] overflow-y-auto space-y-2.5 pr-1">
              {transcript.length === 0 ? (
                <p className="text-xs text-[var(--yara-ink-muted)] py-6 text-center">
                  Start the mic above to talk with YARA AI. Live transcriptions will appear here.
                </p>
              ) : (
                transcript.map((item) => (
                  <div
                    key={item.id}
                    className={`rounded-xl px-3.5 py-2.5 text-xs leading-relaxed border ${
                      item.speaker === 'user'
                        ? 'border-[var(--yara-border-strong)] bg-[var(--yara-bg-elevated)] ml-4 sm:ml-10'
                        : item.speaker === 'yara'
                          ? 'border-[var(--yara-border)] bg-[var(--yara-bg)] mr-4 sm:mr-10'
                          : 'border-[var(--yara-border)] bg-[var(--yara-bg-elevated)] text-[var(--yara-ink-muted)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1 text-[11px] text-[var(--yara-ink-muted)]">
                      <span className="font-semibold text-[var(--yara-ink)]">
                        {item.speaker === 'user'
                          ? 'You'
                          : item.speaker === 'yara'
                            ? 'YARA AI'
                            : 'Studio Notice'}
                      </span>
                      <span className="font-mono-num">{item.timestamp}</span>
                    </div>
                    <p>{item.text}</p>
                  </div>
                ))
              )}
              <div ref={transcriptEndRef} />
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendTextPrompt(textInput);
              }}
              className="mt-3 pt-3 border-t border-[var(--yara-border)] flex gap-2"
            >
              <input
                type="text"
                value={textInput}
                onChange={(e) => setTextInput(e.target.value)}
                placeholder="Type a message or follow-up during voice chat..."
                className="flex-1 min-h-[44px] rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-input-bg)] px-3.5 text-sm text-[var(--yara-ink)] focus:outline-none focus:border-[var(--yara-ink)]"
              />
              <button
                type="submit"
                className="min-h-[44px] min-w-[44px] px-4 rounded-xl bg-[var(--yara-accent)] text-[var(--yara-accent-ink)] font-semibold text-xs inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <Send size={14} />
                <span className="hidden sm:inline">Send</span>
              </button>
            </form>
          </section>
        </div>

        {/* Approval Gate Queue */}
        <div className="xl:col-span-5 space-y-4">
          <section className="rounded-2xl border border-[var(--yara-border)] bg-[var(--yara-surface)] p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2 mb-4">
              <div>
                <h2 className="font-display text-base font-bold">
                  Approval Queue
                </h2>
                <p className="text-xs text-[var(--yara-ink-muted)] mt-0.5">
                  Review and approve changes requested via voice
                </p>
              </div>
              <span className="font-mono-num text-xs font-semibold px-2 py-1 rounded-lg border border-[var(--yara-border)]">
                {pendingProposals.length} pending
              </span>
            </div>

            {pendingProposals.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--yara-border)] p-6 text-center">
                <p className="text-xs text-[var(--yara-ink-muted)]">
                  No pending changes yet. Ask YARA AI to add a brand, assign a designer, update a status, or post a voice comment.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {pendingProposals.map((proposal) => (
                  <div
                    key={proposal.id}
                    className="rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-bg-elevated)] p-4 space-y-3"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="font-display text-sm font-bold">{proposal.title}</h3>
                        <span className="text-[11px] font-mono-num text-[var(--yara-ink-muted)]">
                          Awaiting approval
                        </span>
                      </div>
                      <p className="text-xs text-[var(--yara-ink-muted)] mt-1">
                        {proposal.summary}
                      </p>
                    </div>

                    <div className="rounded-lg border border-[var(--yara-border)] bg-[var(--yara-surface)] p-3 space-y-1.5">
                      {proposal.details.map((d, idx) => (
                        <div
                          key={idx}
                          className="flex items-start justify-between gap-3 text-xs"
                        >
                          <span className="text-[var(--yara-ink-muted)] shrink-0">
                            {d.label}
                          </span>
                          <span className="font-medium text-right break-words">
                            {d.value}
                          </span>
                        </div>
                      ))}
                    </div>

                    {proposal.errorMessage && (
                      <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-400">
                        {proposal.errorMessage}
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-2.5 pt-1">
                      <button
                        type="button"
                        disabled={proposal.status === 'applying'}
                        onClick={() => handleApprove(proposal)}
                        className="min-h-[44px] px-3 rounded-xl bg-[var(--yara-accent)] text-[var(--yara-accent-ink)] text-xs font-semibold flex items-center justify-center gap-1.5 hover:opacity-90 disabled:opacity-50"
                      >
                        {proposal.status === 'applying' ? (
                          <Loader2 size={14} className="animate-spin" />
                        ) : (
                          <Check size={15} />
                        )}
                        <span>
                          {proposal.status === 'applying' ? 'Applying...' : 'Approve & Apply'}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={proposal.status === 'applying'}
                        onClick={() => handleReject(proposal)}
                        className="min-h-[44px] px-3 rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-surface)] text-[var(--yara-ink)] text-xs font-semibold flex items-center justify-center gap-1.5 hover:border-[var(--yara-ink)] disabled:opacity-50"
                      >
                        <X size={15} />
                        <span>Reject</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {resolvedProposals.length > 0 && (
              <div className="mt-5 pt-4 border-t border-[var(--yara-border)]">
                <div className="flex items-center justify-between mb-2.5">
                  <span className="text-xs font-medium text-[var(--yara-ink-muted)]">
                    Recent decisions
                  </span>
                  <button
                    type="button"
                    onClick={onClearResolvedProposals}
                    className="text-xs text-[var(--yara-ink-muted)] hover:text-[var(--yara-ink)] inline-flex items-center gap-1"
                  >
                    <Trash2 size={12} />
                    <span>Clear</span>
                  </button>
                </div>
                <div className="space-y-2">
                  {resolvedProposals.slice(0, 6).map((p) => (
                    <div
                      key={p.id}
                      className="rounded-lg border border-[var(--yara-border)] px-3 py-2 flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="truncate">{p.title}</span>
                      <span className="font-mono-num shrink-0 text-[11px] text-[var(--yara-ink-muted)]">
                        {p.status === 'approved' ? 'Applied' : 'Rejected'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
