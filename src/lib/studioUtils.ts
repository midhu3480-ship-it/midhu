import { Brand, Designer, StudioData, StudioTask, TaskStatus } from '../types/studio';

export const STATUS_ORDER: TaskStatus[] = ['not-started', 'ongoing', 'hold', 'done'];

export const STATUS_META: Record<
  TaskStatus,
  { label: string; shortLabel: string; color: string; bgDark: string; bgLight: string }
> = {
  'not-started': {
    label: 'Not started',
    shortLabel: 'Queue',
    color: '#9a9a9a',
    bgDark: '#1b1b1b',
    bgLight: '#f2f2f2',
  },
  ongoing: {
    label: 'Ongoing',
    shortLabel: 'Active',
    color: '#ffffff',
    bgDark: '#262626',
    bgLight: '#e5e5e5',
  },
  hold: {
    label: 'Hold',
    shortLabel: 'Hold',
    color: '#c7c7c7',
    bgDark: '#161616',
    bgLight: '#ededed',
  },
  done: {
    label: 'Done',
    shortLabel: 'Done',
    color: '#737373',
    bgDark: '#101010',
    bgLight: '#f8f8f8',
  },
};

export function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export function currentMonthIso(): string {
  return new Date().toISOString().slice(0, 7);
}

export function formatShortDate(iso?: string | null): string {
  if (!iso) return '—';
  const clean = iso.slice(0, 10);
  const d = new Date(`${clean}T00:00:00`);
  if (Number.isNaN(d.getTime())) return clean;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function formatDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatMonthHeading(monthIso: string): string {
  const [y, m] = monthIso.split('-').map(Number);
  if (!y || !m) return monthIso;
  const d = new Date(y, m - 1, 1);
  return d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

export function isTaskOverdue(task: StudioTask): boolean {
  if (task.status === 'done' || !task.dueDate) return false;
  return task.dueDate.slice(0, 10) < todayIso();
}

export function daysOverdue(task: StudioTask): number {
  if (!isTaskOverdue(task)) return 0;
  const due = new Date(`${task.dueDate.slice(0, 10)}T00:00:00`).getTime();
  const now = new Date(`${todayIso()}T00:00:00`).getTime();
  return Math.max(0, Math.round((now - due) / 86400000));
}

export function computeTrackedMinutes(task: StudioTask): number {
  const events = [...(task.statusHistory || [])].sort((a, b) =>
    a.at.localeCompare(b.at)
  );
  if (events.length > 0) {
    let totalMs = 0;
    let activeStart: number | null = null;
    for (const ev of events) {
      const ts = new Date(ev.at).getTime();
      if (Number.isNaN(ts)) continue;
      if (ev.status === 'ongoing') {
        if (activeStart === null) activeStart = ts;
      } else if (activeStart !== null) {
        totalMs += Math.max(0, ts - activeStart);
        activeStart = null;
      }
    }
    if (activeStart !== null && task.status === 'ongoing') {
      totalMs += Math.max(0, Date.now() - activeStart);
    }
    return Math.round(totalMs / 60000);
  }
  if (task.firstStartedAt) {
    const start = new Date(task.firstStartedAt).getTime();
    const end = task.completedAt
      ? new Date(task.completedAt).getTime()
      : task.lastHeldAt
        ? new Date(task.lastHeldAt).getTime()
        : task.status === 'ongoing'
          ? Date.now()
          : start;
    if (!Number.isNaN(start) && !Number.isNaN(end) && end >= start) {
      return Math.round((end - start) / 60000);
    }
  }
  return 0;
}

export function formatMinutesAsHours(minutes: number): string {
  if (!minutes || minutes <= 0) return '0.0h';
  return `${(minutes / 60).toFixed(1)}h`;
}

export function countStatusActions(task: StudioTask): { holds: number; restarts: number } {
  let holds = 0;
  let restarts = 0;
  for (const ev of task.statusHistory || []) {
    if (ev.status === 'hold') holds += 1;
    if (ev.action === 'restarted' || (ev.from === 'hold' && ev.status === 'ongoing')) {
      restarts += 1;
    }
  }
  if (holds === 0 && task.lastHeldAt) holds = 1;
  if (restarts === 0 && task.lastRestartedAt) restarts = 1;
  return { holds, restarts };
}

export function getBrandName(brands: Brand[], brandId: string): string {
  return brands.find((b) => b.id === brandId)?.name || 'Unknown Brand';
}

export function getDesignerName(designers: Designer[], designerId: string): string {
  return designers.find((d) => d.id === designerId)?.name || 'Unassigned';
}

export interface MonthlyReportSummary {
  month: string;
  tasksInMonth: StudioTask[];
  completedInMonth: StudioTask[];
  activeNow: number;
  overdueNow: number;
  totalTrackedMinutes: number;
  designerRows: Array<{
    designerId: string;
    designerName: string;
    total: number;
    done: number;
    ongoing: number;
    hold: number;
    overdue: number;
    trackedMinutes: number;
    brands: string[];
  }>;
  brandRows: Array<{
    brandId: string;
    brandName: string;
    total: number;
    done: number;
    active: number;
    overdue: number;
    trackedMinutes: number;
  }>;
}

export function computeMonthlyReport(data: StudioData, month: string): MonthlyReportSummary {
  const tasksInMonth = data.tasks.filter((t) => {
    const createdMonth = (t.createdAt || '').slice(0, 7);
    const dueMonth = (t.dueDate || '').slice(0, 7);
    const completedMonth = (t.completedAt || '').slice(0, 7);
    const hasUpdateInMonth = (t.updates || []).some((u) => (u.date || '').slice(0, 7) === month);
    return (
      createdMonth === month ||
      dueMonth === month ||
      completedMonth === month ||
      hasUpdateInMonth
    );
  });

  const completedInMonth = tasksInMonth.filter((t) => t.status === 'done');
  const activeNow = tasksInMonth.filter((t) => t.status !== 'done').length;
  const overdueNow = tasksInMonth.filter(isTaskOverdue).length;
  const totalTrackedMinutes = tasksInMonth.reduce(
    (sum, t) => sum + computeTrackedMinutes(t),
    0
  );

  const designerRows = data.designers.map((d) => {
    const list = tasksInMonth.filter((t) => t.designerId === d.id);
    const brandSet = new Set(list.map((t) => getBrandName(data.brands, t.brandId)));
    return {
      designerId: d.id,
      designerName: d.name,
      total: list.length,
      done: list.filter((t) => t.status === 'done').length,
      ongoing: list.filter((t) => t.status === 'ongoing').length,
      hold: list.filter((t) => t.status === 'hold').length,
      overdue: list.filter(isTaskOverdue).length,
      trackedMinutes: list.reduce((s, t) => s + computeTrackedMinutes(t), 0),
      brands: Array.from(brandSet),
    };
  });

  const brandRows = data.brands.map((b) => {
    const list = tasksInMonth.filter((t) => t.brandId === b.id);
    return {
      brandId: b.id,
      brandName: b.name,
      total: list.length,
      done: list.filter((t) => t.status === 'done').length,
      active: list.filter((t) => t.status !== 'done').length,
      overdue: list.filter(isTaskOverdue).length,
      trackedMinutes: list.reduce((s, t) => s + computeTrackedMinutes(t), 0),
    };
  });

  return {
    month,
    tasksInMonth,
    completedInMonth,
    activeNow,
    overdueNow,
    totalTrackedMinutes,
    designerRows,
    brandRows,
  };
}
