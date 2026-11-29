import { useCallback, useEffect, useState } from 'react';
import {
  AdminTab,
  DesignerTab,
  SessionState,
  StudioSettings,
  StudioTask,
  TaskStatus,
  VoiceProposal,
} from './types/studio';
import {
  cloudAddBrand,
  cloudAddDeliverable,
  cloudAddTaskComment,
  cloudAssignTask,
  cloudCreateDesigner,
  cloudDeleteBrand,
  cloudDeleteDesigner,
  cloudDeleteTask,
  cloudEditTask,
  cloudRemoveDeliverable,
  cloudUpdateAdminUserId,
  cloudUpdateSettings,
  cloudUpdateTaskStatus,
  fetchRuntimeConfig,
  getSupabaseClient,
  loadStudioState,
  restoreCloudSession,
  signOutCloud,
} from './lib/supabaseCloud';
import { LoginScreen } from './components/LoginScreen';
import { SidebarNav } from './components/SidebarNav';
import { AdminViews } from './components/AdminViews';
import { DesignerBoard } from './components/DesignerBoard';
import { YaraAiWorkspace } from './components/YaraAiWorkspace';

export default function App() {
  const [booting, setBooting] = useState(true);
  const [supabaseConfigured, setSupabaseConfigured] = useState(true);
  const [session, setSession] = useState<SessionState | null>(null);
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');

  const [adminTab, setAdminTab] = useState<AdminTab>('dashboard');
  const [designerTab, setDesignerTab] = useState<DesignerTab>('board');
  const [proposals, setProposals] = useState<VoiceProposal[]>([]);

  const isRecoveryMode = (() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('type') === 'recovery' || Boolean(params.get('code'));
  })();

  useEffect(() => {
    document.documentElement.setAttribute('data-yara-theme', theme);
  }, [theme]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const cfg = await fetchRuntimeConfig();
        if (!active) return;
        setSupabaseConfigured(cfg.configured);
        if (cfg.configured && !isRecoveryMode) {
          const restored = await restoreCloudSession();
          if (!active) return;
          if (restored) {
            setSession(restored);
            setTheme(restored.data.settings.theme);
          }
        }
      } catch (err) {
        console.error('Boot error:', err);
      } finally {
        if (active) setBooting(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [isRecoveryMode]);

  const refreshData = useCallback(async () => {
    const client = await getSupabaseClient();
    if (!client) return;
    const fresh = await loadStudioState(client);
    setSession((prev) => (prev ? { ...prev, data: fresh } : prev));
    setTheme(fresh.settings.theme);
  }, []);

  const handleToggleTheme = useCallback(async () => {
    const next: 'dark' | 'light' = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    if (session?.role === 'admin') {
      try {
        await cloudUpdateSettings({
          ...session.data.settings,
          theme: next,
        });
        await refreshData();
      } catch {
        // local toggle already applied
      }
    }
  }, [theme, session, refreshData]);

  const handleSignOut = async () => {
    await signOutCloud();
    setSession(null);
    setProposals([]);
    setAdminTab('dashboard');
    setDesignerTab('board');
  };

  // ---------- Studio Mutations ----------

  const handleAddBrand = async (name: string, deliverables: string[]) => {
    await cloudAddBrand(name, deliverables);
    await refreshData();
  };

  const handleDeleteBrand = async (brandId: string) => {
    await cloudDeleteBrand(brandId);
    await refreshData();
  };

  const handleAddDeliverable = async (brandId: string, name: string) => {
    await cloudAddDeliverable(brandId, name);
    await refreshData();
  };

  const handleRemoveDeliverable = async (brandId: string, name: string) => {
    await cloudRemoveDeliverable(brandId, name);
    await refreshData();
  };

  const handleCreateDesigner = async (name: string, userId: string, password: string) => {
    await cloudCreateDesigner(name, userId, password);
    await refreshData();
  };

  const handleDeleteDesigner = async (designerId: string) => {
    await cloudDeleteDesigner(designerId);
    await refreshData();
  };

  const handleAssignTask = async (input: {
    brandId: string;
    deliverable: string;
    designerId: string;
    dueDate: string;
    initialComment?: string;
  }) => {
    await cloudAssignTask(input);
    await refreshData();
  };

  const handleUpdateTaskStatus = async (task: StudioTask, status: TaskStatus) => {
    await cloudUpdateTaskStatus(task, status);
    await refreshData();
  };

  const handleEditTask = async (
    taskId: string,
    patch: { brandId?: string; deliverable?: string; designerId?: string; dueDate?: string }
  ) => {
    await cloudEditTask(taskId, patch);
    await refreshData();
  };

  const handleDeleteTask = async (taskId: string) => {
    await cloudDeleteTask(taskId);
    await refreshData();
  };

  const handleAddComment = async (taskId: string, text: string) => {
    await cloudAddTaskComment(taskId, text);
    await refreshData();
  };

  const handleUpdateSettings = async (settings: StudioSettings) => {
    await cloudUpdateSettings(settings);
    setTheme(settings.theme);
    await refreshData();
  };

  const handleUpdateAdminUserId = async (userId: string, currentPassword: string) => {
    await cloudUpdateAdminUserId(userId, currentPassword);
    await refreshData();
  };

  // ---------- YARA AI Voice Proposal Approval Execution ----------

  const handleAddProposal = useCallback((proposal: VoiceProposal) => {
    setProposals((prev) => [proposal, ...prev]);
  }, []);

  const handleRejectProposal = useCallback((proposalId: string) => {
    setProposals((prev) =>
      prev.map((p) => (p.id === proposalId ? { ...p, status: 'rejected' } : p))
    );
  }, []);

  const handleApproveProposal = useCallback(
    async (proposal: VoiceProposal) => {
      if (!session) return;
      setProposals((prev) =>
        prev.map((p) =>
          p.id === proposal.id ? { ...p, status: 'applying', errorMessage: undefined } : p
        )
      );

      try {
        const p = proposal.payload as Record<string, any>;
        const data = session.data;

        if (proposal.actionType === 'add_brand') {
          await cloudAddBrand(String(p.name || ''), Array.isArray(p.deliverables) ? p.deliverables : []);
        } else if (proposal.actionType === 'add_deliverable') {
          const brandId =
            String(p.brandId || '') ||
            data.brands.find(
              (b) => b.name.toLowerCase() === String(p.brandName || '').toLowerCase()
            )?.id;
          if (!brandId) throw new Error('Matching brand not found.');
          await cloudAddDeliverable(brandId, String(p.deliverableName || ''));
        } else if (proposal.actionType === 'add_designer') {
          await cloudCreateDesigner(
            String(p.name || ''),
            String(p.username || ''),
            String(p.password || 'yara2026')
          );
        } else if (proposal.actionType === 'assign_task') {
          const brandId =
            String(p.brandId || '') ||
            data.brands.find((b) =>
              b.name.toLowerCase().includes(String(p.brandName || '').toLowerCase())
            )?.id;
          const designerId =
            String(p.designerId || '') ||
            data.designers.find((d) =>
              d.name.toLowerCase().includes(String(p.designerName || '').toLowerCase())
            )?.id;
          if (!brandId) throw new Error('Matching brand not found for task assignment.');
          if (!designerId) throw new Error('Matching designer not found for task assignment.');
          await cloudAssignTask({
            brandId,
            deliverable: String(p.deliverable || ''),
            designerId,
            dueDate: String(p.dueDate || ''),
            initialComment: p.initialComment ? String(p.initialComment) : undefined,
          });
        } else if (proposal.actionType === 'update_task_status') {
          const target = data.tasks.find((t) => t.id === p.taskId);
          if (!target) throw new Error('Target task not found.');
          await cloudUpdateTaskStatus(target, p.newStatus as TaskStatus);
        } else if (proposal.actionType === 'edit_task') {
          if (!p.taskId) throw new Error('Target task not found.');
          await cloudEditTask(String(p.taskId), {
            brandId: p.brandId ? String(p.brandId) : undefined,
            deliverable: p.deliverable ? String(p.deliverable) : undefined,
            designerId: p.designerId ? String(p.designerId) : undefined,
            dueDate: p.dueDate ? String(p.dueDate) : undefined,
          });
        } else if (proposal.actionType === 'add_task_comment') {
          if (!p.taskId) throw new Error('Target task not found for comment.');
          await cloudAddTaskComment(String(p.taskId), String(p.commentText || ''));
        } else if (proposal.actionType === 'update_settings') {
          const nextSettings: StudioSettings = {
            studioName: p.studioName ? String(p.studioName) : data.settings.studioName,
            theme:
              p.theme === 'light' || p.theme === 'dark' ? p.theme : data.settings.theme,
          };
          await cloudUpdateSettings(nextSettings);
          setTheme(nextSettings.theme);
        }

        await refreshData();
        setProposals((prev) =>
          prev.map((item) =>
            item.id === proposal.id ? { ...item, status: 'approved' } : item
          )
        );
      } catch (err: any) {
        setProposals((prev) =>
          prev.map((item) =>
            item.id === proposal.id
              ? {
                  ...item,
                  status: 'error',
                  errorMessage: err?.message || 'Could not apply change to Supabase.',
                }
              : item
          )
        );
      }
    },
    [session, refreshData]
  );

  if (booting) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--yara-bg)] text-[var(--yara-ink)]">
        <div className="text-center space-y-2">
          <div className="font-display text-lg font-bold tracking-tight">YARA OFFICIAL</div>
          <p className="text-xs text-[var(--yara-ink-muted)]">Connecting studio workspace...</p>
        </div>
      </div>
    );
  }

  if (!session) {
    return (
      <LoginScreen
        supabaseConfigured={supabaseConfigured}
        isRecoveryMode={isRecoveryMode}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        onAuthenticated={(newSession) => {
          setSession(newSession);
          setTheme(newSession.data.settings.theme);
        }}
      />
    );
  }

  const userLabel =
    session.role === 'admin'
      ? session.data.adminAuth.username || 'admin'
      : session.data.designers.find((d) => d.id === session.designerId)?.name || 'Designer';

  const pendingProposalsCount = proposals.filter(
    (p) => p.status === 'pending' || p.status === 'applying' || p.status === 'error'
  ).length;

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-[var(--yara-bg)] text-[var(--yara-ink)]">
      <SidebarNav
        role={session.role}
        studioName={session.data.settings.studioName}
        userLabel={userLabel}
        theme={theme}
        activeAdminTab={adminTab}
        activeDesignerTab={designerTab}
        pendingProposalsCount={pendingProposalsCount}
        onSelectAdminTab={setAdminTab}
        onSelectDesignerTab={setDesignerTab}
        onToggleTheme={handleToggleTheme}
        onSignOut={handleSignOut}
      />

      <main className="flex-1 min-w-0 px-4 py-5 sm:px-6 lg:px-8 pb-24 lg:pb-10 max-w-[1400px] w-full mx-auto">
        {session.role === 'admin' ? (
          adminTab === 'yara-ai' ? (
            <YaraAiWorkspace
              role="admin"
              data={session.data}
              proposals={proposals}
              onAddProposal={handleAddProposal}
              onApproveProposal={handleApproveProposal}
              onRejectProposal={handleRejectProposal}
              onClearResolvedProposals={() =>
                setProposals((prev) =>
                  prev.filter((p) => p.status === 'pending' || p.status === 'applying' || p.status === 'error')
                )
              }
            />
          ) : (
            <AdminViews
              tab={adminTab}
              data={session.data}
              onNavigateTab={setAdminTab}
              onAddBrand={handleAddBrand}
              onDeleteBrand={handleDeleteBrand}
              onAddDeliverable={handleAddDeliverable}
              onRemoveDeliverable={handleRemoveDeliverable}
              onCreateDesigner={handleCreateDesigner}
              onDeleteDesigner={handleDeleteDesigner}
              onAssignTask={handleAssignTask}
              onUpdateTaskStatus={handleUpdateTaskStatus}
              onEditTask={handleEditTask}
              onDeleteTask={handleDeleteTask}
              onAddComment={handleAddComment}
              onUpdateSettings={handleUpdateSettings}
              onUpdateAdminUserId={handleUpdateAdminUserId}
            />
          )
        ) : designerTab === 'yara-ai' ? (
          <YaraAiWorkspace
            role="designer"
            designerId={session.designerId}
            data={session.data}
            proposals={proposals}
            onAddProposal={handleAddProposal}
            onApproveProposal={handleApproveProposal}
            onRejectProposal={handleRejectProposal}
            onClearResolvedProposals={() =>
              setProposals((prev) =>
                prev.filter((p) => p.status === 'pending' || p.status === 'applying' || p.status === 'error')
              )
            }
          />
        ) : (
          <DesignerBoard
            data={session.data}
            designerId={session.designerId || session.userId}
            onUpdateStatus={handleUpdateTaskStatus}
            onAddComment={handleAddComment}
          />
        )}
      </main>
    </div>
  );
}
