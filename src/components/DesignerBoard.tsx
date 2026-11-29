import React, { useState } from 'react';
import { Clock, MessageSquarePlus, AlertTriangle } from 'lucide-react';
import { StudioData, StudioTask, TaskStatus } from '../types/studio';
import {
  computeTrackedMinutes,
  daysOverdue,
  formatDateTime,
  formatMinutesAsHours,
  formatShortDate,
  getBrandName,
  isTaskOverdue,
  STATUS_META,
  STATUS_ORDER,
} from '../lib/studioUtils';

interface DesignerBoardProps {
  data: StudioData;
  designerId: string;
  onUpdateStatus: (task: StudioTask, status: TaskStatus) => Promise<void>;
  onAddComment: (taskId: string, text: string) => Promise<void>;
}

export const DesignerBoard: React.FC<DesignerBoardProps> = ({
  data,
  designerId,
  onUpdateStatus,
  onAddComment,
}) => {
  const [mobileStatus, setMobileStatus] = useState<TaskStatus>('ongoing');
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);

  const myTasks = data.tasks.filter((t) => t.designerId === designerId);
  const designer = data.designers.find((d) => d.id === designerId);
  const activeCount = myTasks.filter((t) => t.status !== 'done').length;
  const overdueCount = myTasks.filter(isTaskOverdue).length;

  const handleStatusChange = async (task: StudioTask, nextStatus: TaskStatus) => {
    setBusyTaskId(task.id);
    try {
      await onUpdateStatus(task, nextStatus);
    } finally {
      setBusyTaskId(null);
    }
  };

  const handlePostComment = async (taskId: string) => {
    const text = (commentDrafts[taskId] || '').trim();
    if (!text) return;
    setBusyTaskId(taskId);
    try {
      await onAddComment(taskId, text);
      setCommentDrafts((prev) => ({ ...prev, [taskId]: '' }));
    } finally {
      setBusyTaskId(null);
    }
  };

  const renderTaskCard = (task: StudioTask) => {
    const overdue = isTaskOverdue(task);
    const overDays = daysOverdue(task);
    const tracked = formatMinutesAsHours(computeTrackedMinutes(task));
    const brandName = getBrandName(data.brands, task.brandId);

    return (
      <article
        key={task.id}
        className={`rounded-2xl border p-4 space-y-3 transition-colors ${
          overdue
            ? 'yara-overdue-card'
            : 'border-[var(--yara-border)] bg-[var(--yara-surface)]'
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p
              className={`text-xs font-medium truncate ${
                overdue ? 'yara-overdue-muted' : 'text-[var(--yara-ink-muted)]'
              }`}
            >
              {brandName}
            </p>
            <h3 className="font-display text-sm font-bold leading-snug mt-0.5 break-words">
              {task.deliverable}
            </h3>
          </div>
          {overdue && (
            <span className="yara-overdue-flag shrink-0 inline-flex items-center gap-1 text-[11px] font-mono-num font-bold">
              <AlertTriangle size={12} />
              <span>{overDays}d</span>
            </span>
          )}
        </div>

        <div
          className={`flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-mono-num ${
            overdue ? 'yara-overdue-muted' : 'text-[var(--yara-ink-muted)]'
          }`}
        >
          <span>Due {formatShortDate(task.dueDate)}</span>
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1">
            <Clock size={12} />
            {tracked}
          </span>
        </div>

        <div>
          <label className="sr-only" htmlFor={`status-${task.id}`}>
            Update work status
          </label>
          <select
            id={`status-${task.id}`}
            disabled={busyTaskId === task.id}
            value={task.status}
            onChange={(e) => handleStatusChange(task, e.target.value as TaskStatus)}
            className="w-full min-h-[44px] rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-bg-elevated)] px-3 text-xs font-semibold text-[var(--yara-ink)] focus:outline-none"
          >
            {STATUS_ORDER.map((s) => (
              <option key={s} value={s}>
                {STATUS_META[s].label}
              </option>
            ))}
          </select>
        </div>

        {(task.firstStartedAt || task.lastHeldAt || task.completedAt) && (
          <div
            className={`pt-2.5 border-t text-[11px] space-y-0.5 font-mono-num ${
              overdue
                ? 'border-zinc-300 yara-overdue-muted'
                : 'border-[var(--yara-border)] text-[var(--yara-ink-muted)]'
            }`}
          >
            {task.firstStartedAt && <div>Started: {formatDateTime(task.firstStartedAt)}</div>}
            {task.lastHeldAt && <div>Last hold: {formatDateTime(task.lastHeldAt)}</div>}
            {task.completedAt && <div>Completed: {formatDateTime(task.completedAt)}</div>}
          </div>
        )}

        <div
          className={`pt-2.5 border-t space-y-2 ${
            overdue ? 'border-zinc-300' : 'border-[var(--yara-border)]'
          }`}
        >
          {task.updates.length > 0 && (
            <div className="space-y-1.5 max-h-28 overflow-y-auto">
              {task.updates.slice(-3).map((u) => (
                <div key={u.id} className="text-xs leading-snug">
                  <span
                    className={`font-mono-num text-[10px] mr-1.5 ${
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

          <div className="flex gap-1.5">
            <input
              type="text"
              value={commentDrafts[task.id] || ''}
              onChange={(e) =>
                setCommentDrafts((prev) => ({ ...prev, [task.id]: e.target.value }))
              }
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handlePostComment(task.id);
                }
              }}
              placeholder="Add daily update..."
              className="flex-1 min-h-[40px] rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-bg-elevated)] px-3 text-xs text-[var(--yara-ink)] placeholder:text-[var(--yara-ink-muted)] focus:outline-none"
            />
            <button
              type="button"
              disabled={busyTaskId === task.id || !(commentDrafts[task.id] || '').trim()}
              onClick={() => handlePostComment(task.id)}
              aria-label="Post update comment"
              className="min-h-[40px] min-w-[40px] px-3 rounded-xl bg-[var(--yara-accent)] text-[var(--yara-accent-ink)] inline-flex items-center justify-center disabled:opacity-40"
            >
              <MessageSquarePlus size={15} />
            </button>
          </div>
        </div>
      </article>
    );
  };

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-[var(--yara-border)] bg-[var(--yara-surface)] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight">
            {designer?.name || 'Designer Workspace'}
          </h1>
          <p className="text-xs text-[var(--yara-ink-muted)] mt-0.5">
            Update work statuses, log progress notes, or switch to yara ai for voice updates.
          </p>
        </div>
        <div className="font-mono-num text-xs text-[var(--yara-ink-muted)]">
          {activeCount} active · {overdueCount} overdue
        </div>
      </div>

      {/* Mobile Status Switcher (< md) */}
      <div className="md:hidden space-y-4">
        <div className="grid grid-cols-4 gap-1 p-1 rounded-xl border border-[var(--yara-border)] bg-[var(--yara-surface)]">
          {STATUS_ORDER.map((s) => {
            const count = myTasks.filter((t) => t.status === s).length;
            const active = mobileStatus === s;
            return (
              <button
                key={s}
                type="button"
                onClick={() => setMobileStatus(s)}
                className={`min-h-[42px] px-1.5 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[var(--yara-accent)] text-[var(--yara-accent-ink)]'
                    : 'text-[var(--yara-ink-muted)]'
                }`}
              >
                {STATUS_META[s].shortLabel} ({count})
              </button>
            );
          })}
        </div>

        <div className="space-y-3">
          {myTasks.filter((t) => t.status === mobileStatus).length === 0 ? (
            <div className="rounded-2xl border border-[var(--yara-border)] bg-[var(--yara-surface)] p-8 text-center text-xs text-[var(--yara-ink-muted)]">
              No tasks in {STATUS_META[mobileStatus].label}.
            </div>
          ) : (
            myTasks.filter((t) => t.status === mobileStatus).map(renderTaskCard)
          )}
        </div>
      </div>

      {/* Desktop / Tablet 4-Column Kanban (>= md) */}
      <div className="hidden md:grid md:grid-cols-2 xl:grid-cols-4 gap-4 items-start">
        {STATUS_ORDER.map((s) => {
          const list = myTasks.filter((t) => t.status === s);
          return (
            <div
              key={s}
              className="rounded-2xl border border-[var(--yara-border)] bg-[var(--yara-bg-elevated)] p-3.5 space-y-3"
            >
              <div className="flex items-center justify-between pb-2 border-b border-[var(--yara-border)]">
                <span className="font-display text-xs font-bold tracking-wide">
                  {STATUS_META[s].label}
                </span>
                <span className="font-mono-num text-xs text-[var(--yara-ink-muted)]">
                  {list.length}
                </span>
              </div>
              <div className="space-y-3">
                {list.length === 0 ? (
                  <p className="text-xs text-[var(--yara-ink-muted)] py-6 text-center">
                    Empty
                  </p>
                ) : (
                  list.map(renderTaskCard)
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
