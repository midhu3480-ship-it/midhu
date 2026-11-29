import React, { useMemo, useState } from 'react';
import {
  Plus,
  Trash2,
  Printer,
  Download,
  Search,
  Edit3,
  MessageSquarePlus,
  Check,
  X,
  AlertTriangle,
} from 'lucide-react';
import { AdminTab, StudioData, StudioSettings, StudioTask, TaskStatus } from '../types/studio';
import {
  computeMonthlyReport,
  computeTrackedMinutes,
  countStatusActions,
  currentMonthIso,
  daysOverdue,
  formatDateTime,
  formatMinutesAsHours,
  formatMonthHeading,
  formatShortDate,
  getBrandName,
  getDesignerName,
  isTaskOverdue,
  STATUS_META,
  STATUS_ORDER,
  todayIso,
} from '../lib/studioUtils';
import { downloadStudioReportPdf } from '../lib/pdfExport';

interface AdminViewsProps {
  tab: Exclude<AdminTab, 'yara-ai'>;
  data: StudioData;
  onNavigateTab: (tab: AdminTab) => void;
  onAddBrand: (name: string, deliverables: string[]) => Promise<void>;
  onDeleteBrand: (brandId: string) => Promise<void>;
  onAddDeliverable: (brandId: string, name: string) => Promise<void>;
  onRemoveDeliverable: (brandId: string, name: string) => Promise<void>;
  onCreateDesigner: (name: string, userId: string, password: string) => Promise<void>;
  onDeleteDesigner: (designerId: string) => Promise<void>;
  onAssignTask: (input: {
    brandId: string;
    deliverable: string;
    designerId: string;
    dueDate: string;
    initialComment?: string;
  }) => Promise<void>;
  onUpdateTaskStatus: (task: StudioTask, status: TaskStatus) => Promise<void>;
  onEditTask: (
    taskId: string,
    patch: { brandId?: string; deliverable?: string; designerId?: string; dueDate?: string }
  ) => Promise<void>;
  onDeleteTask: (taskId: string) => Promise<void>;
  onAddComment: (taskId: string, text: string) => Promise<void>;
  onUpdateSettings: (settings: StudioSettings) => Promise<void>;
  onUpdateAdminUserId: (userId: string, currentPassword: string) => Promise<void>;
}

export const AdminViews: React.FC<AdminViewsProps> = ({
  tab,
  data,
  onNavigateTab,
  onAddBrand,
  onDeleteBrand,
  onAddDeliverable,
  onRemoveDeliverable,
  onCreateDesigner,
  onDeleteDesigner,
  onAssignTask,
  onUpdateTaskStatus,
  onEditTask,
  onDeleteTask,
  onAddComment,
  onUpdateSettings,
  onUpdateAdminUserId,
}) => {
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Brands state
  const [brandName, setBrandName] = useState('');
  const [brandDeliverables, setBrandDeliverables] = useState('');
  const [inlineDelivBrandId, setInlineDelivBrandId] = useState<string | null>(null);
  const [inlineDelivName, setInlineDelivName] = useState('');
  const [confirmDeleteBrandId, setConfirmDeleteBrandId] = useState<string | null>(null);

  // Designers state
  const [designerName, setDesignerName] = useState('');
  const [designerUserId, setDesignerUserId] = useState('');
  const [designerPassword, setDesignerPassword] = useState('');
  const [confirmDeleteDesignerId, setConfirmDeleteDesignerId] = useState<string | null>(null);

  // Assign task state
  const [assignBrandId, setAssignBrandId] = useState(data.brands[0]?.id || '');
  const [assignDeliverable, setAssignDeliverable] = useState('');
  const [assignCustomDeliverable, setAssignCustomDeliverable] = useState('');
  const [assignDesignerId, setAssignDesignerId] = useState(data.designers[0]?.id || '');
  const [assignDueDate, setAssignDueDate] = useState(todayIso());
  const [assignComment, setAssignComment] = useState('');

  // All tasks state
  const [searchQuery, setSearchQuery] = useState('');
  const [filterBrandId, setFilterBrandId] = useState('all');
  const [filterDesignerId, setFilterDesignerId] = useState('all');
  const [filterStatus, setFilterStatus] = useState<'all' | TaskStatus | 'overdue'>('all');
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [editPatch, setEditPatch] = useState<{
    brandId: string;
    deliverable: string;
    designerId: string;
    dueDate: string;
  }>({ brandId: '', deliverable: '', designerId: '', dueDate: '' });
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});

  // Reports state
  const [reportMonth, setReportMonth] = useState(currentMonthIso());

  // Settings state
  const [studioNameInput, setStudioNameInput] = useState(data.settings.studioName);
  const [newAdminUserId, setNewAdminUserId] = useState(data.adminAuth.username || 'admin');
  const [adminCurrentPass, setAdminCurrentPass] = useState('');

  const runAction = async (fn: () => Promise<void>, successMessage?: string) => {
    setBusy(true);
    setFeedback(null);
    try {
      await fn();
      if (successMessage) setFeedback({ type: 'ok', text: successMessage });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.message || 'Action failed.' });
    } finally {
      setBusy(false);
    }
  };

  const monthlyReport = useMemo(
    () => computeMonthlyReport(data, reportMonth),
    [data, reportMonth]
  );

  const selectedBrand = data.brands.find((b) => b.id === assignBrandId) || data.brands[0];

  const filteredTasks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return data.tasks.filter((t) => {
      if (filterBrandId !== 'all' && t.brandId !== filterBrandId) return false;
      if (filterDesignerId !== 'all' && t.designerId !== filterDesignerId) return false;
      if (filterStatus === 'overdue') {
        if (!isTaskOverdue(t)) return false;
      } else if (filterStatus !== 'all' && t.status !== filterStatus) {
        return false;
      }
      if (q) {
        const b = getBrandName(data.brands, t.brandId).toLowerCase();
        const d = getDesignerName(data.designers, t.designerId).toLowerCase();
        if (
          !t.deliverable.toLowerCase().includes(q) &&
          !b.includes(q) &&
          !d.includes(q)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [data, searchQuery, filterBrandId, filterDesignerId, filterStatus]);

  const renderFeedback = () =>
    feedback ? (
      <div
        className={`no-print rounded-xl border px-4 py-3 text-xs font-medium flex items-center justify-between gap-3 ${
          feedback.type === 'ok'
            ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
            : 'border-red-500/40 bg-red-500/10 text-red-300'
        }`}
      >
        <span>{feedback.text}</span>
        <button type="button" onClick={() => setFeedback(null)} aria-label="Dismiss notice">
          <X size={14} />
        </button>
      </div>
    ) : null;

  // ---------------- DASHBOARD ----------------
  if (tab === 'dashboard') {
    const total = data.tasks.length;
    const active = data.tasks.filter((t) => t.status !== 'done').length;
    const ongoing = data.tasks.filter((t) => t.status === 'ongoing').length;
    const done = data.tasks.filter((t) => t.status === 'done').length;
    const overdueList = data.tasks.filter(isTaskOverdue);
    const totalMinutes = data.tasks.reduce((s, t) => s + computeTrackedMinutes(t), 0);

    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight">
              Studio Dashboard
            </h1>
            <p className="text-sm text-[var(--yara-ink-muted)] mt-1">
              Live overview across {data.brands.length} brands and {data.designers.length} designers.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => onNavigateTab('assign')}
              className="min-h-[44px] px-4 rounded-xl bg-[var(--yara-accent)] text-[var(--yara-accent-ink)] text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap"
            >
              <Plus size={15} />
              <span>Assign Task</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab('yara-ai')}
              className="min-h-[44px] px-4 rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-surface)] text-xs font-semibold whitespace-nowrap"
            >
              Open yara ai
            </button>
          </div>
        </div>

        {/* KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {[
            { label: 'Total Works', value: String(total) },
            { label: 'Active Queue', value: String(active) },
            { label: 'In Progress', value: String(ongoing) },
            { label: 'Overdue', value: String(overdueList.length) },
            { label: 'Tracked Hours', value: formatMinutesAsHours(totalMinutes) },
          ].map((k) => (
            <div
              key={k.label}
              className="rounded-2xl border border-[var(--yara-border)] bg-[var(--yara-surface)] p-4"
            >
              <div className="font-mono-num text-2xl font-bold tracking-tight">{k.value}</div>
              <div className="text-xs text-[var(--yara-ink-muted)] mt-1">{k.label}</div>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          {/* Overdue Attention */}
          <section className="rounded-2xl border border-[var(--yara-border)] bg-[var(--yara-surface)] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-bold">Overdue Attention</h2>
              <span className="font-mono-num text-xs text-[var(--yara-ink-muted)]">
                {overdueList.length} items
              </span>
            </div>
            {overdueList.length === 0 ? (
              <p className="text-xs text-[var(--yara-ink-muted)] py-6 text-center">
                All active studio deliverables are within deadline.
              </p>
            ) : (
              <div className="space-y-2.5">
                {overdueList.slice(0, 6).map((t) => (
                  <div
                    key={t.id}
                    className="yara-overdue-card rounded-xl border p-3.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-medium yara-overdue-muted truncate">
                        {getBrandName(data.brands, t.brandId)} ·{' '}
                        {getDesignerName(data.designers, t.designerId)}
                      </p>
                      <p className="font-display text-sm font-bold truncate">
                        {t.deliverable}
                      </p>
                    </div>
                    <span className="yara-overdue-flag font-mono-num text-xs font-bold shrink-0">
                      {daysOverdue(t)}d late
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Designer Load */}
          <section className="rounded-2xl border border-[var(--yara-border)] bg-[var(--yara-surface)] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-bold">Designer Workload</h2>
              <span className="font-mono-num text-xs text-[var(--yara-ink-muted)]">
                {done} completed
              </span>
            </div>
            {data.designers.length === 0 ? (
              <p className="text-xs text-[var(--yara-ink-muted)] py-6 text-center">
                No designers added yet.
              </p>
            ) : (
              <div className="divide-y divide-[var(--yara-border)]">
                {data.designers.map((d) => {
                  const list = data.tasks.filter((t) => t.designerId === d.id);
                  const dActive = list.filter((t) => t.status !== 'done').length;
                  const dOverdue = list.filter(isTaskOverdue).length;
                  const dDone = list.filter((t) => t.status === 'done').length;
                  return (
                    <div
                      key={d.id}
                      className="py-3 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-sm truncate">{d.name}</p>
                        <p className="text-[var(--yara-ink-muted)] font-mono-num">
                          @{d.username}
                        </p>
                      </div>
                      <div className="font-mono-num text-right shrink-0">
                        <span>{dActive} active</span>
                        <span className="mx-1.5 text-[var(--yara-ink-muted)]">·</span>
                        <span>{dDone} done</span>
                        {dOverdue > 0 && (
                          <>
                            <span className="mx-1.5 text-[var(--yara-ink-muted)]">·</span>
                            <span className="text-amber-400">{dOverdue} late</span>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    );
  }

  // ---------------- BRANDS ----------------
  if (tab === 'brands') {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight">Brands & Deliverables</h1>
          <p className="text-sm text-[var(--yara-ink-muted)] mt-1">
            Add YARA client brands and configure deliverable catalogs per brand.
          </p>
        </div>

        {renderFeedback()}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            const delivs = brandDeliverables
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean);
            runAction(async () => {
              await onAddBrand(brandName, delivs);
              setBrandName('');
              setBrandDeliverables('');
            }, 'Brand added to Supabase.');
          }}
          className="rounded-2xl border border-[var(--yara-border)] bg-[var(--yara-surface)] p-5 grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
        >
          <div className="md:col-span-4">
            <label className="block text-xs font-medium text-[var(--yara-ink-muted)] mb-1.5">
              Brand Name
            </label>
            <input
              type="text"
              required
              value={brandName}
              onChange={(e) => setBrandName(e.target.value)}
              placeholder="e.g. YARA Couture"
              className="w-full min-h-[44px] rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-input-bg)] px-3.5 text-sm focus:outline-none focus:border-[var(--yara-ink)]"
            />
          </div>
          <div className="md:col-span-6">
            <label className="block text-xs font-medium text-[var(--yara-ink-muted)] mb-1.5">
              Deliverables (comma-separated)
            </label>
            <input
              type="text"
              value={brandDeliverables}
              onChange={(e) => setBrandDeliverables(e.target.value)}
              placeholder="Reel, Campaign Poster, Lookbook, Packaging"
              className="w-full min-h-[44px] rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-input-bg)] px-3.5 text-sm focus:outline-none focus:border-[var(--yara-ink)]"
            />
          </div>
          <div className="md:col-span-2">
            <button
              type="submit"
              disabled={busy}
              className="w-full min-h-[44px] px-4 rounded-xl bg-[var(--yara-accent)] text-[var(--yara-accent-ink)] text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50"
            >
              <Plus size={15} />
              <span>Add Brand</span>
            </button>
          </div>
        </form>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {data.brands.map((b) => (
            <div
              key={b.id}
              className="rounded-2xl border border-[var(--yara-border)] bg-[var(--yara-surface)] p-5 space-y-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-bold">{b.name}</h2>
                  <p className="text-xs font-mono-num text-[var(--yara-ink-muted)] mt-0.5">
                    {b.deliverables.length} deliverable types ·{' '}
                    {data.tasks.filter((t) => t.brandId === b.id).length} tasks
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setInlineDelivBrandId(inlineDelivBrandId === b.id ? null : b.id);
                      setInlineDelivName('');
                    }}
                    aria-label={`Add deliverable to ${b.name}`}
                    className="min-h-[40px] min-w-[40px] rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-bg-elevated)] inline-flex items-center justify-center hover:border-[var(--yara-ink)]"
                  >
                    <Plus size={17} />
                  </button>
                  {confirmDeleteBrandId === b.id ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        runAction(async () => {
                          await onDeleteBrand(b.id);
                          setConfirmDeleteBrandId(null);
                        }, 'Brand deleted.')
                      }
                      className="min-h-[40px] px-3 rounded-xl bg-red-600 text-white text-xs font-semibold"
                    >
                      Confirm
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteBrandId(b.id)}
                      aria-label={`Delete ${b.name}`}
                      className="min-h-[40px] min-w-[40px] rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-bg-elevated)] inline-flex items-center justify-center text-[var(--yara-ink-muted)] hover:text-red-400"
                    >
                      <Trash2 size={15} />
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {b.deliverables.length === 0 ? (
                  <span className="text-xs text-[var(--yara-ink-muted)]">
                    No deliverables added yet.
                  </span>
                ) : (
                  b.deliverables.map((deliv) => (
                    <div
                      key={deliv}
                      className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border border-[var(--yara-border)] bg-[var(--yara-bg-elevated)] text-xs"
                    >
                      <span>{deliv}</span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          runAction(() => onRemoveDeliverable(b.id, deliv))
                        }
                        aria-label={`Remove ${deliv}`}
                        className="w-5 h-5 rounded-full inline-flex items-center justify-center hover:bg-red-600 hover:text-white transition-colors"
                      >
                        <X size={12} />
                      </button>
                    </div>
                  ))
                )}
              </div>

              {inlineDelivBrandId === b.id && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    runAction(async () => {
                      await onAddDeliverable(b.id, inlineDelivName);
                      setInlineDelivName('');
                      setInlineDelivBrandId(null);
                    }, 'Deliverable added.');
                  }}
                  className="pt-3 border-t border-[var(--yara-border)] flex gap-2"
                >
                  <input
                    type="text"
                    required
                    value={inlineDelivName}
                    onChange={(e) => setInlineDelivName(e.target.value)}
                    placeholder="New deliverable name..."
                    className="flex-1 min-h-[42px] rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-input-bg)] px-3 text-sm focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="min-h-[42px] px-4 rounded-xl bg-[var(--yara-accent)] text-[var(--yara-accent-ink)] text-xs font-semibold whitespace-nowrap"
                  >
                    Save
                  </button>
                </form>
              )}
            </div>
          ))}
        </div>
      </div>
    );
  }

  // ---------------- DESIGNERS ----------------
  if (tab === 'designers') {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight">Designers Roster</h1>
          <p className="text-sm text-[var(--yara-ink-muted)] mt-1">
            Add creative team members and provision their Supabase portal logins.
          </p>
        </div>

        {renderFeedback()}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            runAction(async () => {
              await onCreateDesigner(designerName, designerUserId, designerPassword);
              setDesignerName('');
              setDesignerUserId('');
              setDesignerPassword('');
            }, 'Designer account created.');
          }}
          className="rounded-2xl border border-[var(--yara-border)] bg-[var(--yara-surface)] p-5 grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
        >
          <div className="md:col-span-4">
            <label className="block text-xs font-medium text-[var(--yara-ink-muted)] mb-1.5">
              Designer Full Name
            </label>
            <input
              type="text"
              required
              value={designerName}
              onChange={(e) => setDesignerName(e.target.value)}
              placeholder="e.g. Ayaan Khan"
              className="w-full min-h-[44px] rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-input-bg)] px-3.5 text-sm focus:outline-none"
            />
          </div>
          <div className="md:col-span-3">
            <label className="block text-xs font-medium text-[var(--yara-ink-muted)] mb-1.5">
              Portal User ID
            </label>
            <input
              type="text"
              required
              value={designerUserId}
              onChange={(e) => setDesignerUserId(e.target.value)}
              placeholder="ayaan"
              className="w-full min-h-[44px] rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-input-bg)] px-3.5 text-sm focus:outline-none"
            />
          </div>
          <div className="md:col-span-3">
            <label className="block text-xs font-medium text-[var(--yara-ink-muted)] mb-1.5">
              Portal Password
            </label>
            <input
              type="password"
              required
              minLength={6}
              value={designerPassword}
              onChange={(e) => setDesignerPassword(e.target.value)}
              placeholder="Min 6 chars"
              className="w-full min-h-[44px] rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-input-bg)] px-3.5 text-sm focus:outline-none"
            />
          </div>
          <div className="md:col-span-2">
            <button
              type="submit"
              disabled={busy}
              className="w-full min-h-[44px] px-4 rounded-xl bg-[var(--yara-accent)] text-[var(--yara-accent-ink)] text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50"
            >
              <Plus size={15} />
              <span>Add Designer</span>
            </button>
          </div>
        </form>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {data.designers.map((d) => {
            const list = data.tasks.filter((t) => t.designerId === d.id);
            const active = list.filter((t) => t.status !== 'done').length;
            const done = list.filter((t) => t.status === 'done').length;
            const overdue = list.filter(isTaskOverdue).length;

            return (
              <div
                key={d.id}
                className="rounded-2xl border border-[var(--yara-border)] bg-[var(--yara-surface)] p-5 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="font-display text-base font-bold truncate">{d.name}</h2>
                    <p className="text-xs font-mono-num text-[var(--yara-ink-muted)] truncate">
                      ID: {d.username}
                    </p>
                  </div>
                  {confirmDeleteDesignerId === d.id ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        runAction(async () => {
                          await onDeleteDesigner(d.id);
                          setConfirmDeleteDesignerId(null);
                        }, 'Designer removed.')
                      }
                      className="min-h-[38px] px-3 rounded-xl bg-red-600 text-white text-xs font-semibold"
                    >
                      Confirm
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteDesignerId(d.id)}
                      aria-label={`Remove ${d.name}`}
                      className="min-h-[38px] min-w-[38px] rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-bg-elevated)] inline-flex items-center justify-center text-[var(--yara-ink-muted)] hover:text-red-400"
                    >
                      <Trash2 size={15} />
                    </button>
                  )}
                </div>

                <div className="pt-3 border-t border-[var(--yara-border)] flex items-center justify-between text-xs font-mono-num">
                  <span>{active} active</span>
                  <span>{done} done</span>
                  <span className={overdue > 0 ? 'text-amber-400 font-semibold' : ''}>
                    {overdue} overdue
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // ---------------- ASSIGN TASK ----------------
  if (tab === 'assign') {
    const deliverables = selectedBrand?.deliverables || [];
    const effectiveDeliverable =
      assignDeliverable === '__custom__'
        ? assignCustomDeliverable.trim()
        : assignDeliverable || deliverables[0] || '';

    return (
      <div className="space-y-6 max-w-2xl">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight">Assign Work</h1>
          <p className="text-sm text-[var(--yara-ink-muted)] mt-1">
            Assign a brand deliverable, designer, and deadline directly to Supabase.
          </p>
        </div>

        {renderFeedback()}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!selectedBrand || !assignDesignerId || !effectiveDeliverable) {
              setFeedback({
                type: 'err',
                text: 'Please choose a brand, deliverable, and designer.',
              });
              return;
            }
            runAction(async () => {
              await onAssignTask({
                brandId: selectedBrand.id,
                deliverable: effectiveDeliverable,
                designerId: assignDesignerId,
                dueDate: assignDueDate,
                initialComment: assignComment,
              });
              setAssignCustomDeliverable('');
              setAssignComment('');
            }, 'Work assigned to designer.');
          }}
          className="rounded-2xl border border-[var(--yara-border)] bg-[var(--yara-surface)] p-5 sm:p-6 space-y-4"
        >
          <div>
            <label className="block text-xs font-medium text-[var(--yara-ink-muted)] mb-1.5">
              Brand
            </label>
            <select
              value={selectedBrand?.id || ''}
              onChange={(e) => {
                setAssignBrandId(e.target.value);
                setAssignDeliverable('');
              }}
              className="w-full min-h-[44px] rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-input-bg)] px-3.5 text-sm focus:outline-none"
            >
              {data.brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--yara-ink-muted)] mb-1.5">
              Deliverable
            </label>
            <select
              value={assignDeliverable || deliverables[0] || '__custom__'}
              onChange={(e) => setAssignDeliverable(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-input-bg)] px-3.5 text-sm focus:outline-none"
            >
              {deliverables.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
              <option value="__custom__">+ Custom deliverable name</option>
            </select>
          </div>

          {(assignDeliverable === '__custom__' || deliverables.length === 0) && (
            <div>
              <label className="block text-xs font-medium text-[var(--yara-ink-muted)] mb-1.5">
                Custom Deliverable Title
              </label>
              <input
                type="text"
                required
                value={assignCustomDeliverable}
                onChange={(e) => setAssignCustomDeliverable(e.target.value)}
                placeholder="e.g. Eid Launch Reel Cut 01"
                className="w-full min-h-[44px] rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-input-bg)] px-3.5 text-sm focus:outline-none"
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[var(--yara-ink-muted)] mb-1.5">
                Assign Designer
              </label>
              <select
                value={assignDesignerId}
                onChange={(e) => setAssignDesignerId(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-input-bg)] px-3.5 text-sm focus:outline-none"
              >
                {data.designers.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--yara-ink-muted)] mb-1.5">
                Deadline
              </label>
              <input
                type="date"
                required
                value={assignDueDate}
                onChange={(e) => setAssignDueDate(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-input-bg)] px-3.5 text-sm font-mono-num focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--yara-ink-muted)] mb-1.5">
              Brief / Initial Comment (optional)
            </label>
            <input
              type="text"
              value={assignComment}
              onChange={(e) => setAssignComment(e.target.value)}
              placeholder="Dimensions, campaign mood, or priority notes..."
              className="w-full min-h-[44px] rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-input-bg)] px-3.5 text-sm focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={busy || data.brands.length === 0 || data.designers.length === 0}
            className="w-full sm:w-auto min-h-[46px] px-6 rounded-xl bg-[var(--yara-accent)] text-[var(--yara-accent-ink)] text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <Plus size={16} />
            <span>Assign Task</span>
          </button>
        </form>
      </div>
    );
  }

  // ---------------- ALL TASKS ----------------
  if (tab === 'tasks') {
    return (
      <div className="space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight">All Tasks</h1>
            <p className="text-sm text-[var(--yara-ink-muted)] mt-1">
              Filter deliverables, reassign designers, adjust deadlines, or add studio comments.
            </p>
          </div>
          <span className="font-mono-num text-xs text-[var(--yara-ink-muted)]">
            Showing {filteredTasks.length} of {data.tasks.length}
          </span>
        </div>

        {renderFeedback()}

        {/* Filters */}
        <div className="rounded-2xl border border-[var(--yara-border)] bg-[var(--yara-surface)] p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="relative">
            <Search
              size={15}
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--yara-ink-muted)]"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search task, brand, designer..."
              className="w-full min-h-[44px] rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-input-bg)] pl-9 pr-3 text-sm focus:outline-none"
            />
          </div>
          <select
            value={filterBrandId}
            onChange={(e) => setFilterBrandId(e.target.value)}
            className="w-full min-h-[44px] rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-input-bg)] px-3 text-sm focus:outline-none"
          >
            <option value="all">All Brands</option>
            {data.brands.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
          <select
            value={filterDesignerId}
            onChange={(e) => setFilterDesignerId(e.target.value)}
            className="w-full min-h-[44px] rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-input-bg)] px-3 text-sm focus:outline-none"
          >
            <option value="all">All Designers</option>
            {data.designers.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value as any)}
            className="w-full min-h-[44px] rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-input-bg)] px-3 text-sm focus:outline-none"
          >
            <option value="all">All Statuses</option>
            {STATUS_ORDER.map((s) => (
              <option key={s} value={s}>
                {STATUS_META[s].label}
              </option>
            ))}
            <option value="overdue">Overdue Only</option>
          </select>
        </div>

        {/* Task List */}
        <div className="space-y-3">
          {filteredTasks.length === 0 ? (
            <div className="rounded-2xl border border-[var(--yara-border)] bg-[var(--yara-surface)] p-8 text-center text-xs text-[var(--yara-ink-muted)]">
              No matching tasks found.
            </div>
          ) : (
            filteredTasks.map((t) => {
              const overdue = isTaskOverdue(t);
              const overDays = daysOverdue(t);
              const isEditing = editingTaskId === t.id;
              const tracked = formatMinutesAsHours(computeTrackedMinutes(t));

              return (
                <div
                  key={t.id}
                  className={`rounded-2xl border p-4 space-y-3 ${
                    overdue
                      ? 'yara-overdue-card'
                      : 'border-[var(--yara-border)] bg-[var(--yara-surface)]'
                  }`}
                >
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div
                        className={`text-xs font-medium flex flex-wrap items-center gap-2 ${
                          overdue ? 'yara-overdue-muted' : 'text-[var(--yara-ink-muted)]'
                        }`}
                      >
                        <span>{getBrandName(data.brands, t.brandId)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{getDesignerName(data.designers, t.designerId)}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-num">Due {formatShortDate(t.dueDate)}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-num">{tracked}</span>
                      </div>
                      <div className="flex items-center gap-2 mt-1">
                        <h3 className="font-display text-base font-bold break-words">
                          {t.deliverable}
                        </h3>
                        {overdue && (
                          <span className="yara-overdue-flag inline-flex items-center gap-1 text-xs font-mono-num font-bold shrink-0">
                            <AlertTriangle size={13} />
                            {overDays}d overdue
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <select
                        disabled={busy}
                        value={t.status}
                        onChange={(e) =>
                          runAction(() =>
                            onUpdateTaskStatus(t, e.target.value as TaskStatus)
                          )
                        }
                        className="min-h-[42px] rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-bg-elevated)] px-3 text-xs font-semibold text-[var(--yara-ink)]"
                      >
                        {STATUS_ORDER.map((s) => (
                          <option key={s} value={s}>
                            {STATUS_META[s].label}
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        onClick={() => {
                          if (isEditing) {
                            setEditingTaskId(null);
                          } else {
                            setEditingTaskId(t.id);
                            setEditPatch({
                              brandId: t.brandId,
                              deliverable: t.deliverable,
                              designerId: t.designerId,
                              dueDate: t.dueDate,
                            });
                          }
                        }}
                        aria-label="Edit task"
                        className="min-h-[42px] min-w-[42px] rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-bg-elevated)] text-[var(--yara-ink)] inline-flex items-center justify-center"
                      >
                        <Edit3 size={15} />
                      </button>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          runAction(() => onDeleteTask(t.id), 'Task deleted.')
                        }
                        aria-label="Delete task"
                        className="min-h-[42px] min-w-[42px] rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-bg-elevated)] text-[var(--yara-ink)] hover:text-red-400 inline-flex items-center justify-center"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>

                  {isEditing && (
                    <div className="pt-3 border-t border-[var(--yara-border)] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 items-end">
                      <div>
                        <label className="block text-[11px] mb-1">Brand</label>
                        <select
                          value={editPatch.brandId}
                          onChange={(e) =>
                            setEditPatch((p) => ({ ...p, brandId: e.target.value }))
                          }
                          className="w-full min-h-[42px] rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-bg-elevated)] px-2.5 text-xs text-[var(--yara-ink)]"
                        >
                          {data.brands.map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] mb-1">Deliverable</label>
                        <input
                          type="text"
                          value={editPatch.deliverable}
                          onChange={(e) =>
                            setEditPatch((p) => ({ ...p, deliverable: e.target.value }))
                          }
                          className="w-full min-h-[42px] rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-bg-elevated)] px-2.5 text-xs text-[var(--yara-ink)]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] mb-1">Designer</label>
                        <select
                          value={editPatch.designerId}
                          onChange={(e) =>
                            setEditPatch((p) => ({ ...p, designerId: e.target.value }))
                          }
                          className="w-full min-h-[42px] rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-bg-elevated)] px-2.5 text-xs text-[var(--yara-ink)]"
                        >
                          {data.designers.map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] mb-1">Deadline</label>
                        <input
                          type="date"
                          value={editPatch.dueDate}
                          onChange={(e) =>
                            setEditPatch((p) => ({ ...p, dueDate: e.target.value }))
                          }
                          className="w-full min-h-[42px] rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-bg-elevated)] px-2.5 text-xs font-mono-num text-[var(--yara-ink)]"
                        />
                      </div>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            runAction(async () => {
                              await onEditTask(t.id, editPatch);
                              setEditingTaskId(null);
                            }, 'Task updated.')
                          }
                          className="flex-1 min-h-[42px] rounded-xl bg-[var(--yara-accent)] text-[var(--yara-accent-ink)] text-xs font-semibold inline-flex items-center justify-center gap-1"
                        >
                          <Check size={14} />
                          <span>Save</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Comments */}
                  <div
                    className={`pt-2.5 border-t space-y-2 ${
                      overdue ? 'border-zinc-300' : 'border-[var(--yara-border)]'
                    }`}
                  >
                    {t.updates.length > 0 && (
                      <div className="space-y-1 max-h-28 overflow-y-auto text-xs">
                        {t.updates.map((u) => (
                          <div key={u.id}>
                            <span
                              className={`font-mono-num text-[11px] mr-2 ${
                                overdue ? 'yara-overdue-muted' : 'text-[var(--yara-ink-muted)]'
                              }`}
                            >
                              {u.date}
                            </span>
                            <span>{u.text}</span>
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={commentDrafts[t.id] || ''}
                        onChange={(e) =>
                          setCommentDrafts((p) => ({ ...p, [t.id]: e.target.value }))
                        }
                        placeholder="Add studio comment..."
                        className="flex-1 min-h-[40px] rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-bg-elevated)] px-3 text-xs text-[var(--yara-ink)] placeholder:text-[var(--yara-ink-muted)] focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={busy || !(commentDrafts[t.id] || '').trim()}
                        onClick={() =>
                          runAction(async () => {
                            await onAddComment(t.id, commentDrafts[t.id]);
                            setCommentDrafts((p) => ({ ...p, [t.id]: '' }));
                          }, 'Comment added.')
                        }
                        className="min-h-[40px] px-3 rounded-xl bg-[var(--yara-accent)] text-[var(--yara-accent-ink)] text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-40"
                      >
                        <MessageSquarePlus size={14} />
                        <span>Comment</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    );
  }

  // ---------------- REPORTS & PRINTING ----------------
  if (tab === 'reports') {
    return (
      <div className="space-y-6">
        <div className="no-print flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight">
              Monthly Reports & Printing
            </h1>
            <p className="text-sm text-[var(--yara-ink-muted)] mt-1">
              Print studio reports directly or export an A4 PDF with task history, timings, and dues.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <input
              type="month"
              value={reportMonth}
              onChange={(e) => setReportMonth(e.target.value)}
              className="min-h-[44px] rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-input-bg)] px-3 text-sm font-mono-num focus:outline-none"
            />
            <button
              type="button"
              onClick={() => window.print()}
              className="min-h-[44px] px-4 rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-surface)] text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap hover:border-[var(--yara-ink)]"
            >
              <Printer size={15} />
              <span>Print Report</span>
            </button>
            <button
              type="button"
              onClick={() => {
                downloadStudioReportPdf(data, reportMonth);
                setFeedback({
                  type: 'ok',
                  text: `Exported YARA-Studio-Report-${reportMonth}.pdf`,
                });
              }}
              className="min-h-[44px] px-4 rounded-xl bg-[var(--yara-accent)] text-[var(--yara-accent-ink)] text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap"
            >
              <Download size={15} />
              <span>Export PDF</span>
            </button>
          </div>
        </div>

        {renderFeedback()}

        {/* Printable Report Sheet */}
        <div className="print-surface rounded-2xl border border-[var(--yara-border)] bg-[var(--yara-surface)] p-5 sm:p-6 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-[var(--yara-border)]">
            <div>
              <h2 className="font-display text-lg font-bold">
                {data.settings.studioName} — {formatMonthHeading(reportMonth)}
              </h2>
              <p className="text-xs text-[var(--yara-ink-muted)] font-mono-num">
                Generated {new Date().toLocaleDateString()}
              </p>
            </div>
            <div className="font-mono-num text-xs">
              {monthlyReport.tasksInMonth.length} tasks ·{' '}
              {formatMinutesAsHours(monthlyReport.totalTrackedMinutes)} tracked
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            {[
              ['Tasks This Month', String(monthlyReport.tasksInMonth.length)],
              ['Completed', String(monthlyReport.completedInMonth.length)],
              ['Active / Open', String(monthlyReport.activeNow)],
              ['Overdue', String(monthlyReport.overdueNow)],
              ['Tracked Hours', formatMinutesAsHours(monthlyReport.totalTrackedMinutes)],
            ].map(([label, val]) => (
              <div
                key={label}
                className="rounded-xl border border-[var(--yara-border)] p-3"
              >
                <div className="font-mono-num text-xl font-bold">{val}</div>
                <div className="text-[11px] text-[var(--yara-ink-muted)] mt-0.5">
                  {label}
                </div>
              </div>
            ))}
          </div>

          {/* Designer Summary (Mobile Cards + Desktop Table) */}
          <div className="space-y-3">
            <h3 className="font-display text-sm font-bold">Designer Summary</h3>
            <div className="md:hidden space-y-2.5">
              {monthlyReport.designerRows.map((row) => (
                <div
                  key={row.designerId}
                  className="rounded-xl border border-[var(--yara-border)] p-3.5 text-xs space-y-1.5"
                >
                  <div className="flex justify-between font-bold text-sm">
                    <span>{row.designerName}</span>
                    <span className="font-mono-num">
                      {formatMinutesAsHours(row.trackedMinutes)}
                    </span>
                  </div>
                  <div className="font-mono-num text-[var(--yara-ink-muted)]">
                    Total {row.total} · Done {row.done} · Ongoing {row.ongoing} · Hold {row.hold} · Overdue {row.overdue}
                  </div>
                </div>
              ))}
            </div>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[var(--yara-border)] text-[var(--yara-ink-muted)]">
                    <th className="py-2 pr-3">Designer</th>
                    <th className="py-2 px-3 text-right">Total</th>
                    <th className="py-2 px-3 text-right">Done</th>
                    <th className="py-2 px-3 text-right">Ongoing</th>
                    <th className="py-2 px-3 text-right">Hold</th>
                    <th className="py-2 px-3 text-right">Overdue</th>
                    <th className="py-2 pl-3 text-right">Tracked</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--yara-border)] font-mono-num">
                  {monthlyReport.designerRows.map((row) => (
                    <tr key={row.designerId}>
                      <td className="py-2.5 pr-3 font-sans font-semibold">
                        {row.designerName}
                      </td>
                      <td className="py-2.5 px-3 text-right">{row.total}</td>
                      <td className="py-2.5 px-3 text-right">{row.done}</td>
                      <td className="py-2.5 px-3 text-right">{row.ongoing}</td>
                      <td className="py-2.5 px-3 text-right">{row.hold}</td>
                      <td className="py-2.5 px-3 text-right">{row.overdue}</td>
                      <td className="py-2.5 pl-3 text-right">
                        {formatMinutesAsHours(row.trackedMinutes)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Complete Task History */}
          <div className="space-y-3">
            <h3 className="font-display text-sm font-bold">
              Complete Task History & Timings
            </h3>
            {monthlyReport.tasksInMonth.length === 0 ? (
              <p className="text-xs text-[var(--yara-ink-muted)] py-4">
                No tasks found for {formatMonthHeading(reportMonth)}.
              </p>
            ) : (
              <>
                <div className="md:hidden space-y-2.5">
                  {monthlyReport.tasksInMonth.map((t) => {
                    const { holds, restarts } = countStatusActions(t);
                    return (
                      <div
                        key={t.id}
                        className="rounded-xl border border-[var(--yara-border)] p-3.5 text-xs space-y-1"
                      >
                        <div className="flex justify-between gap-2 font-bold">
                          <span>
                            {getBrandName(data.brands, t.brandId)} · {t.deliverable}
                          </span>
                          <span className="font-mono-num shrink-0">
                            {STATUS_META[t.status].label}
                          </span>
                        </div>
                        <div className="text-[var(--yara-ink-muted)] font-mono-num">
                          {getDesignerName(data.designers, t.designerId)} · Due{' '}
                          {formatShortDate(t.dueDate)} ·{' '}
                          {formatMinutesAsHours(computeTrackedMinutes(t))}
                        </div>
                        <div className="text-[11px] text-[var(--yara-ink-muted)] font-mono-num">
                          Holds: {holds} · Restarts: {restarts} · Completed:{' '}
                          {formatDateTime(t.completedAt)}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-[var(--yara-border)] text-[var(--yara-ink-muted)]">
                        <th className="py-2 pr-3">Brand & Deliverable</th>
                        <th className="py-2 px-3">Designer</th>
                        <th className="py-2 px-3">Status</th>
                        <th className="py-2 px-3">Due</th>
                        <th className="py-2 px-3">Started</th>
                        <th className="py-2 px-3">Completed</th>
                        <th className="py-2 px-3 text-right">Holds/Restarts</th>
                        <th className="py-2 pl-3 text-right">Hours</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--yara-border)]">
                      {monthlyReport.tasksInMonth.map((t) => {
                        const { holds, restarts } = countStatusActions(t);
                        const late = daysOverdue(t);
                        return (
                          <tr key={t.id}>
                            <td className="py-2.5 pr-3">
                              <div className="font-semibold">{t.deliverable}</div>
                              <div className="text-[11px] text-[var(--yara-ink-muted)]">
                                {getBrandName(data.brands, t.brandId)}
                              </div>
                            </td>
                            <td className="py-2.5 px-3">
                              {getDesignerName(data.designers, t.designerId)}
                            </td>
                            <td className="py-2.5 px-3 font-mono-num">
                              {STATUS_META[t.status].label}
                              {late > 0 ? ` (${late}d late)` : ''}
                            </td>
                            <td className="py-2.5 px-3 font-mono-num">
                              {formatShortDate(t.dueDate)}
                            </td>
                            <td className="py-2.5 px-3 font-mono-num">
                              {formatDateTime(t.firstStartedAt)}
                            </td>
                            <td className="py-2.5 px-3 font-mono-num">
                              {formatDateTime(t.completedAt)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono-num">
                              {holds} / {restarts}
                            </td>
                            <td className="py-2.5 pl-3 text-right font-mono-num">
                              {formatMinutesAsHours(computeTrackedMinutes(t))}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ---------------- SETTINGS ----------------
  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight">Studio Settings</h1>
        <p className="text-sm text-[var(--yara-ink-muted)] mt-1">
          Configure studio identity, office theme, and administrator credentials.
        </p>
      </div>

      {renderFeedback()}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            runAction(
              () =>
                onUpdateSettings({
                  ...data.settings,
                  studioName: studioNameInput.trim() || 'YARA OFFICIAL',
                }),
              'Studio settings saved.'
            );
          }}
          className="rounded-2xl border border-[var(--yara-border)] bg-[var(--yara-surface)] p-5 space-y-4"
        >
          <h2 className="font-display text-base font-bold">Office Theme & Identity</h2>
          <div>
            <label className="block text-xs font-medium text-[var(--yara-ink-muted)] mb-1.5">
              Studio Name
            </label>
            <input
              type="text"
              value={studioNameInput}
              onChange={(e) => setStudioNameInput(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-input-bg)] px-3.5 text-sm focus:outline-none"
            />
          </div>

          <div>
            <span className="block text-xs font-medium text-[var(--yara-ink-muted)] mb-2">
              Office Theme
            </span>
            <div className="grid grid-cols-2 gap-2">
              {(['dark', 'light'] as const).map((t) => {
                const selected = data.settings.theme === t;
                return (
                  <button
                    key={t}
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      runAction(
                        () => onUpdateSettings({ ...data.settings, theme: t }),
                        `Switched to ${t === 'dark' ? 'Black Studio' : 'Light Office'} theme.`
                      )
                    }
                    className={`min-h-[44px] rounded-xl border text-xs font-semibold ${
                      selected
                        ? 'bg-[var(--yara-accent)] text-[var(--yara-accent-ink)] border-[var(--yara-accent)]'
                        : 'border-[var(--yara-border-strong)] bg-[var(--yara-bg-elevated)] text-[var(--yara-ink)]'
                    }`}
                  >
                    {t === 'dark' ? 'Black Studio' : 'Light Office'}
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="w-full min-h-[44px] rounded-xl bg-[var(--yara-accent)] text-[var(--yara-accent-ink)] text-xs font-semibold"
          >
            Save Studio Name
          </button>
        </form>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            runAction(async () => {
              await onUpdateAdminUserId(newAdminUserId, adminCurrentPass);
              setAdminCurrentPass('');
            }, 'Administrator User ID updated.');
          }}
          className="rounded-2xl border border-[var(--yara-border)] bg-[var(--yara-surface)] p-5 space-y-4"
        >
          <h2 className="font-display text-base font-bold">Administrator User ID</h2>
          <div>
            <label className="block text-xs font-medium text-[var(--yara-ink-muted)] mb-1.5">
              User ID
            </label>
            <input
              type="text"
              required
              minLength={3}
              value={newAdminUserId}
              onChange={(e) => setNewAdminUserId(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-input-bg)] px-3.5 text-sm focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--yara-ink-muted)] mb-1.5">
              Confirm Current Password
            </label>
            <input
              type="password"
              required
              value={adminCurrentPass}
              onChange={(e) => setAdminCurrentPass(e.target.value)}
              placeholder="Enter current password"
              className="w-full min-h-[44px] rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-input-bg)] px-3.5 text-sm focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="w-full min-h-[44px] rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-bg-elevated)] text-xs font-semibold hover:bg-[var(--yara-accent)] hover:text-[var(--yara-accent-ink)] transition-colors"
          >
            Update User ID
          </button>
        </form>
      </div>
    </div>
  );
};
