import 'dotenv/config';
import http from 'http';
import path from 'path';
import crypto from 'crypto';
import express, { NextFunction, Request, Response } from 'express';
import { createServer as createViteServer } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import {
  FunctionDeclaration,
  GoogleGenAI,
  LiveServerMessage,
  Modality,
  Type,
} from '@google/genai';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

function getSupabaseEnv() {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const anonKey = (
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    ''
  ).trim();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  return { url, anonKey, serviceKey };
}

function createAnonSupabase(): SupabaseClient | null {
  const { url, anonKey } = getSupabaseEnv();
  if (!url || !anonKey) return null;
  return createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function createAdminSupabase(): SupabaseClient | null {
  const { url, serviceKey } = getSupabaseEnv();
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function createGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

interface AuthenticatedRequest extends Request {
  authUser?: {
    id: string;
    email?: string;
    role: string;
  };
}

async function verifyBearerUser(token: string): Promise<{
  id: string;
  email?: string;
  role: string;
} | null> {
  const anon = createAnonSupabase();
  if (!anon || !token) return null;
  const { data: userRes, error } = await anon.auth.getUser(token);
  if (error || !userRes?.user) return null;

  const client = createAdminSupabase() || anon;
  const { data: profile } = await client
    .from('profiles')
    .select('id, role, login_email')
    .eq('id', userRes.user.id)
    .maybeSingle();

  return {
    id: userRes.user.id,
    email: userRes.user.email || profile?.login_email || undefined,
    role: profile?.role || 'designer',
  };
}

async function requireAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  try {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Unauthorized: Missing bearer token.' });
    }
    const token = authHeader.slice('Bearer '.length).trim();
    const user = await verifyBearerUser(token);
    if (!user) {
      return res.status(401).json({ error: 'Unauthorized: Invalid session.' });
    }
    if (user.role !== 'admin') {
      return res.status(403).json({ error: 'Forbidden: Administrator role required.' });
    }
    req.authUser = user;
    next();
  } catch (err) {
    console.error('Auth verification failed:', err);
    res.status(401).json({ error: 'Authentication verification failed.' });
  }
}

// ---------- Studio Snapshot Helper Functions for Gemini Live Tools ----------

interface SnapshotBrand {
  id: string;
  name: string;
  deliverables: string[];
}

interface SnapshotDesigner {
  id: string;
  name: string;
  username: string;
}

interface SnapshotTask {
  id: string;
  brandId: string;
  deliverable: string;
  designerId: string;
  status: 'not-started' | 'ongoing' | 'hold' | 'done';
  dueDate: string;
  createdAt: string;
  firstStartedAt?: string | null;
  lastHeldAt?: string | null;
  lastRestartedAt?: string | null;
  completedAt?: string | null;
  updates?: Array<{ date: string; at: string; text: string }>;
}

interface StudioSnapshot {
  role?: 'admin' | 'designer';
  designerId?: string;
  studioName?: string;
  brands: SnapshotBrand[];
  designers: SnapshotDesigner[];
  tasks: SnapshotTask[];
}

function todayStr(): string {
  return new Date().toISOString().slice(0, 10);
}

function findBrandByName(snapshot: StudioSnapshot, name?: string): SnapshotBrand | undefined {
  if (!name) return undefined;
  const q = name.trim().toLowerCase();
  return (
    snapshot.brands.find((b) => b.name.toLowerCase() === q) ||
    snapshot.brands.find((b) => b.name.toLowerCase().includes(q))
  );
}

function findDesignerByName(
  snapshot: StudioSnapshot,
  name?: string
): SnapshotDesigner | undefined {
  if (!name) return undefined;
  const q = name.trim().toLowerCase();
  return (
    snapshot.designers.find(
      (d) => d.name.toLowerCase() === q || d.username.toLowerCase() === q
    ) ||
    snapshot.designers.find(
      (d) => d.name.toLowerCase().includes(q) || d.username.toLowerCase().includes(q)
    )
  );
}

function findMatchingTask(
  snapshot: StudioSnapshot,
  args: {
    taskId?: string;
    brandName?: string;
    deliverable?: string;
    designerName?: string;
  }
): SnapshotTask | undefined {
  if (args.taskId) {
    const exact = snapshot.tasks.find((t) => t.id === args.taskId);
    if (exact) return exact;
  }
  const brand = findBrandByName(snapshot, args.brandName);
  const designer = findDesignerByName(snapshot, args.designerName);
  const delivQ = (args.deliverable || '').trim().toLowerCase();

  let candidates = snapshot.tasks;
  if (brand) candidates = candidates.filter((t) => t.brandId === brand.id);
  if (designer) candidates = candidates.filter((t) => t.designerId === designer.id);
  if (delivQ) {
    const filtered = candidates.filter((t) =>
      t.deliverable.toLowerCase().includes(delivQ)
    );
    if (filtered.length > 0) candidates = filtered;
  }
  return candidates[0];
}

function executeReadTool(
  name: string,
  args: Record<string, any>,
  snapshot: StudioSnapshot
): Record<string, unknown> {
  const brandMap = new Map(snapshot.brands.map((b) => [b.id, b.name]));
  const designerMap = new Map(snapshot.designers.map((d) => [d.id, d.name]));
  const today = todayStr();
  const isOverdue = (t: SnapshotTask) =>
    t.status !== 'done' && Boolean(t.dueDate) && t.dueDate.slice(0, 10) < today;

  if (name === 'get_studio_summary') {
    const total = snapshot.tasks.length;
    const byStatus = {
      'not-started': snapshot.tasks.filter((t) => t.status === 'not-started').length,
      ongoing: snapshot.tasks.filter((t) => t.status === 'ongoing').length,
      hold: snapshot.tasks.filter((t) => t.status === 'hold').length,
      done: snapshot.tasks.filter((t) => t.status === 'done').length,
    };
    const overdueTasks = snapshot.tasks.filter(isOverdue).map((t) => ({
      id: t.id,
      brand: brandMap.get(t.brandId) || 'Unknown',
      deliverable: t.deliverable,
      designer: designerMap.get(t.designerId) || 'Unassigned',
      dueDate: t.dueDate,
      status: t.status,
    }));
    return {
      studioName: snapshot.studioName || 'YARA OFFICIAL',
      totalBrands: snapshot.brands.length,
      brandNames: snapshot.brands.map((b) => b.name),
      totalDesigners: snapshot.designers.length,
      designerNames: snapshot.designers.map((d) => d.name),
      totalTasks: total,
      byStatus,
      overdueCount: overdueTasks.length,
      overdueTasks: overdueTasks.slice(0, 10),
    };
  }

  if (name === 'search_tasks') {
    let list = [...snapshot.tasks];
    if (args.brandName) {
      const b = findBrandByName(snapshot, String(args.brandName));
      if (b) list = list.filter((t) => t.brandId === b.id);
    }
    if (args.designerName) {
      const d = findDesignerByName(snapshot, String(args.designerName));
      if (d) list = list.filter((t) => t.designerId === d.id);
    }
    if (args.status) {
      list = list.filter((t) => t.status === args.status);
    }
    if (args.overdueOnly) {
      list = list.filter(isOverdue);
    }
    if (args.query) {
      const q = String(args.query).toLowerCase();
      list = list.filter(
        (t) =>
          t.deliverable.toLowerCase().includes(q) ||
          (brandMap.get(t.brandId) || '').toLowerCase().includes(q) ||
          (designerMap.get(t.designerId) || '').toLowerCase().includes(q)
      );
    }
    return {
      count: list.length,
      tasks: list.slice(0, 20).map((t) => ({
        id: t.id,
        brand: brandMap.get(t.brandId) || 'Unknown',
        deliverable: t.deliverable,
        designer: designerMap.get(t.designerId) || 'Unassigned',
        status: t.status,
        dueDate: t.dueDate,
        overdue: isOverdue(t),
        latestComment: t.updates?.[t.updates.length - 1]?.text || null,
      })),
    };
  }

  if (name === 'get_designer_workload') {
    const targetDesigner = args.designerName
      ? findDesignerByName(snapshot, String(args.designerName))
      : undefined;
    const list = targetDesigner ? [targetDesigner] : snapshot.designers;
    return {
      designers: list.map((d) => {
        const tasks = snapshot.tasks.filter((t) => t.designerId === d.id);
        return {
          id: d.id,
          name: d.name,
          username: d.username,
          totalTasks: tasks.length,
          notStarted: tasks.filter((t) => t.status === 'not-started').length,
          ongoing: tasks.filter((t) => t.status === 'ongoing').length,
          hold: tasks.filter((t) => t.status === 'hold').length,
          done: tasks.filter((t) => t.status === 'done').length,
          overdue: tasks.filter(isOverdue).length,
          activeItems: tasks
            .filter((t) => t.status !== 'done')
            .slice(0, 8)
            .map((t) => `${brandMap.get(t.brandId) || 'Brand'}: ${t.deliverable} (${t.status}, due ${t.dueDate})`),
        };
      }),
    };
  }

  if (name === 'get_monthly_report') {
    const month = String(args.month || today.slice(0, 7));
    const tasksInMonth = snapshot.tasks.filter(
      (t) =>
        (t.createdAt || '').slice(0, 7) === month ||
        (t.dueDate || '').slice(0, 7) === month ||
        (t.completedAt || '').slice(0, 7) === month
    );
    return {
      month,
      tasksInMonth: tasksInMonth.length,
      completed: tasksInMonth.filter((t) => t.status === 'done').length,
      active: tasksInMonth.filter((t) => t.status !== 'done').length,
      overdue: tasksInMonth.filter(isOverdue).length,
      brandBreakdown: snapshot.brands.map((b) => {
        const bt = tasksInMonth.filter((t) => t.brandId === b.id);
        return {
          brand: b.name,
          total: bt.length,
          done: bt.filter((t) => t.status === 'done').length,
          overdue: bt.filter(isOverdue).length,
        };
      }),
    };
  }

  return { error: `Unknown tool ${name}` };
}

function buildProposalFromToolCall(
  name: string,
  args: Record<string, any>,
  snapshot: StudioSnapshot
) {
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const brandMap = new Map(snapshot.brands.map((b) => [b.id, b.name]));
  const designerMap = new Map(snapshot.designers.map((d) => [d.id, d.name]));

  if (name === 'propose_add_brand') {
    const brandName = String(args.name || '').trim();
    const deliverables = Array.isArray(args.deliverables)
      ? args.deliverables.map((x) => String(x).trim()).filter(Boolean)
      : [];
    return {
      id,
      actionType: 'add_brand',
      title: `Add Brand: ${brandName || 'Untitled'}`,
      summary: `Create new YARA client brand "${brandName}"${deliverables.length ? ` with ${deliverables.length} deliverables` : ''}.`,
      details: [
        { label: 'Brand Name', value: brandName || '—' },
        {
          label: 'Deliverables',
          value: deliverables.length ? deliverables.join(', ') : 'None yet',
        },
      ],
      payload: { name: brandName, deliverables },
      status: 'pending',
      createdAt,
    };
  }

  if (name === 'propose_add_deliverable') {
    const brand = findBrandByName(snapshot, args.brandName);
    const deliverableName = String(args.deliverableName || '').trim();
    return {
      id,
      actionType: 'add_deliverable',
      title: `Add Deliverable to ${brand?.name || args.brandName || 'Brand'}`,
      summary: `Add deliverable "${deliverableName}" under brand "${brand?.name || args.brandName}".`,
      details: [
        { label: 'Brand', value: brand?.name || String(args.brandName || 'Not found') },
        { label: 'Deliverable', value: deliverableName },
      ],
      payload: {
        brandId: brand?.id || '',
        brandName: brand?.name || String(args.brandName || ''),
        deliverableName,
      },
      status: 'pending',
      createdAt,
    };
  }

  if (name === 'propose_add_designer') {
    const designerName = String(args.name || '').trim();
    const userId = String(args.username || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]/g, '');
    const password = String(args.password || 'yara2026');
    return {
      id,
      actionType: 'add_designer',
      title: `Add Designer: ${designerName || userId}`,
      summary: `Provision a new designer portal account for ${designerName} (User ID: ${userId}).`,
      details: [
        { label: 'Designer Name', value: designerName || '—' },
        { label: 'Portal User ID', value: userId || '—' },
        { label: 'Initial Password', value: '••••••••' },
      ],
      payload: { name: designerName, username: userId, password },
      status: 'pending',
      createdAt,
    };
  }

  if (name === 'propose_assign_task') {
    const brand = findBrandByName(snapshot, args.brandName);
    const designer = findDesignerByName(snapshot, args.designerName);
    const deliverable = String(args.deliverable || '').trim();
    const dueDate = String(args.dueDate || todayStr()).slice(0, 10);
    const initialComment = args.notes ? String(args.notes).trim() : '';
    return {
      id,
      actionType: 'assign_task',
      title: `Assign Work: ${deliverable || 'Task'}`,
      summary: `Assign "${deliverable}" for ${brand?.name || args.brandName} to ${designer?.name || args.designerName} due ${dueDate}.`,
      details: [
        { label: 'Brand', value: brand?.name || String(args.brandName || 'Unknown') },
        { label: 'Deliverable', value: deliverable || '—' },
        { label: 'Designer', value: designer?.name || String(args.designerName || 'Unknown') },
        { label: 'Deadline', value: dueDate },
        ...(initialComment ? [{ label: 'Initial Comment', value: initialComment }] : []),
      ],
      payload: {
        brandId: brand?.id || '',
        brandName: brand?.name || String(args.brandName || ''),
        deliverable,
        designerId: designer?.id || '',
        designerName: designer?.name || String(args.designerName || ''),
        dueDate,
        initialComment,
      },
      status: 'pending',
      createdAt,
    };
  }

  if (name === 'propose_update_task_status') {
    const task = findMatchingTask(snapshot, args);
    const newStatus = String(args.newStatus || 'ongoing');
    const brandLabel = task ? brandMap.get(task.brandId) || 'Brand' : args.brandName || 'Brand';
    const designerLabel = task
      ? designerMap.get(task.designerId) || 'Designer'
      : args.designerName || 'Designer';
    return {
      id,
      actionType: 'update_task_status',
      title: `Update Status -> ${newStatus}`,
      summary: task
        ? `Change "${task.deliverable}" (${brandLabel}) from ${task.status} to ${newStatus}.`
        : `Update matching task "${args.deliverable || ''}" to ${newStatus}.`,
      details: [
        { label: 'Task', value: task ? `${brandLabel} · ${task.deliverable}` : String(args.deliverable || 'Task') },
        { label: 'Designer', value: designerLabel },
        { label: 'Current Status', value: task?.status || 'Unknown' },
        { label: 'Proposed Status', value: newStatus },
      ],
      payload: {
        taskId: task?.id || args.taskId || '',
        newStatus,
      },
      status: 'pending',
      createdAt,
    };
  }

  if (name === 'propose_edit_task') {
    const task = findMatchingTask(snapshot, args);
    const newBrand = args.newBrandName
      ? findBrandByName(snapshot, args.newBrandName)
      : undefined;
    const newDesigner = args.newDesignerName
      ? findDesignerByName(snapshot, args.newDesignerName)
      : undefined;
    const brandLabel = task ? brandMap.get(task.brandId) || 'Brand' : args.brandName || 'Brand';
    const details: Array<{ label: string; value: string }> = [
      {
        label: 'Target Task',
        value: task ? `${brandLabel} · ${task.deliverable}` : String(args.deliverable || 'Task'),
      },
    ];
    if (newBrand) details.push({ label: 'New Brand', value: newBrand.name });
    if (args.newDeliverable)
      details.push({ label: 'New Deliverable', value: String(args.newDeliverable) });
    if (newDesigner) details.push({ label: 'Reassign To', value: newDesigner.name });
    if (args.newDueDate) details.push({ label: 'New Deadline', value: String(args.newDueDate) });

    return {
      id,
      actionType: 'edit_task',
      title: `Edit Task Details`,
      summary: `Modify task "${task?.deliverable || args.deliverable || 'Task'}" details.`,
      details,
      payload: {
        taskId: task?.id || args.taskId || '',
        brandId: newBrand?.id,
        deliverable: args.newDeliverable ? String(args.newDeliverable).trim() : undefined,
        designerId: newDesigner?.id,
        dueDate: args.newDueDate ? String(args.newDueDate).slice(0, 10) : undefined,
      },
      status: 'pending',
      createdAt,
    };
  }

  if (name === 'propose_add_task_comment') {
    const task = findMatchingTask(snapshot, args);
    const commentText = String(args.commentText || '').trim();
    const brandLabel = task ? brandMap.get(task.brandId) || 'Brand' : args.brandName || 'Brand';
    return {
      id,
      actionType: 'add_task_comment',
      title: `Add Voice Comment`,
      summary: `Post update comment on "${task?.deliverable || args.deliverable || 'task'}" (${brandLabel}).`,
      details: [
        {
          label: 'Task',
          value: task ? `${brandLabel} · ${task.deliverable}` : String(args.deliverable || 'Task'),
        },
        { label: 'Comment', value: commentText },
      ],
      payload: {
        taskId: task?.id || args.taskId || '',
        commentText,
      },
      status: 'pending',
      createdAt,
    };
  }

  return {
    id,
    actionType: 'update_settings',
    title: 'Update Studio Settings',
    summary: `Update studio settings${args.studioName ? ` (Name: ${args.studioName})` : ''}${args.theme ? ` (Theme: ${args.theme})` : ''}.`,
    details: [
      ...(args.studioName ? [{ label: 'Studio Name', value: String(args.studioName) }] : []),
      ...(args.theme ? [{ label: 'Office Theme', value: String(args.theme) }] : []),
    ],
    payload: {
      studioName: args.studioName ? String(args.studioName) : undefined,
      theme: args.theme === 'light' || args.theme === 'dark' ? args.theme : undefined,
    },
    status: 'pending',
    createdAt,
  };
}

const LIVE_TOOLS: FunctionDeclaration[] = [
  {
    name: 'get_studio_summary',
    description:
      'Returns current YARA studio overview: brands, designers, task counts by status, and overdue items.',
    parameters: { type: Type.OBJECT, properties: {} },
  },
  {
    name: 'search_tasks',
    description:
      'Searches and filters studio tasks by brand name, designer name, status, overdue flag, or text query.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        brandName: { type: Type.STRING },
        designerName: { type: Type.STRING },
        status: {
          type: Type.STRING,
          description: 'One of: not-started, ongoing, hold, done',
        },
        overdueOnly: { type: Type.BOOLEAN },
        query: { type: Type.STRING },
      },
    },
  },
  {
    name: 'get_designer_workload',
    description:
      'Analyzes workload, active/hold/done counts, and overdue tasks for all designers or one named designer.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        designerName: { type: Type.STRING },
      },
    },
  },
  {
    name: 'get_monthly_report',
    description: 'Generates summary analytics for a given YYYY-MM month.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        month: { type: Type.STRING, description: 'YYYY-MM format, e.g. 2026-11' },
      },
    },
  },
  {
    name: 'propose_add_brand',
    description:
      'Proposes adding a new client brand (and optional deliverable types) for user approval in the UI.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        name: { type: Type.STRING, description: 'Brand name' },
        deliverables: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Optional list of deliverable types',
        },
      },
      required: ['name'],
    },
  },
  {
    name: 'propose_add_deliverable',
    description: 'Proposes adding a deliverable type to an existing brand for user approval.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        brandName: { type: Type.STRING },
        deliverableName: { type: Type.STRING },
      },
      required: ['brandName', 'deliverableName'],
    },
  },
  {
    name: 'propose_add_designer',
    description: 'Proposes creating a new designer account for user approval.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        name: { type: Type.STRING },
        username: { type: Type.STRING, description: 'Short User ID for designer sign in' },
        password: { type: Type.STRING, description: 'Initial password (min 6 chars)' },
      },
      required: ['name', 'username'],
    },
  },
  {
    name: 'propose_assign_task',
    description: 'Proposes assigning a new deliverable task to a designer for user approval.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        brandName: { type: Type.STRING },
        deliverable: { type: Type.STRING },
        designerName: { type: Type.STRING },
        dueDate: { type: Type.STRING, description: 'YYYY-MM-DD deadline' },
        notes: { type: Type.STRING, description: 'Optional initial brief or comment' },
      },
      required: ['brandName', 'deliverable', 'designerName', 'dueDate'],
    },
  },
  {
    name: 'propose_update_task_status',
    description:
      'Proposes changing a task status (not-started, ongoing, hold, done) for user approval.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        taskId: { type: Type.STRING },
        brandName: { type: Type.STRING },
        deliverable: { type: Type.STRING },
        designerName: { type: Type.STRING },
        newStatus: {
          type: Type.STRING,
          description: 'One of: not-started, ongoing, hold, done',
        },
      },
      required: ['newStatus'],
    },
  },
  {
    name: 'propose_edit_task',
    description:
      'Proposes editing an existing task deadline, designer reassignment, brand, or deliverable name for user approval.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        taskId: { type: Type.STRING },
        brandName: { type: Type.STRING },
        deliverable: { type: Type.STRING },
        designerName: { type: Type.STRING },
        newBrandName: { type: Type.STRING },
        newDeliverable: { type: Type.STRING },
        newDesignerName: { type: Type.STRING },
        newDueDate: { type: Type.STRING, description: 'YYYY-MM-DD' },
      },
    },
  },
  {
    name: 'propose_add_task_comment',
    description:
      'Proposes adding a work comment / update note to an existing task for user approval.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        taskId: { type: Type.STRING },
        brandName: { type: Type.STRING },
        deliverable: { type: Type.STRING },
        designerName: { type: Type.STRING },
        commentText: { type: Type.STRING },
      },
      required: ['commentText'],
    },
  },
  {
    name: 'propose_update_settings',
    description: 'Proposes changing studio name or office theme (dark/light) for user approval.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        studioName: { type: Type.STRING },
        theme: { type: Type.STRING, description: 'dark or light' },
      },
    },
  },
];

const PROPOSAL_TOOL_NAMES = new Set([
  'propose_add_brand',
  'propose_add_deliverable',
  'propose_add_designer',
  'propose_assign_task',
  'propose_update_task_status',
  'propose_edit_task',
  'propose_add_task_comment',
  'propose_update_settings',
]);

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  // Public Supabase runtime config (never returns service role or Gemini secrets)
  app.get('/api/config', (_req, res) => {
    const { url, anonKey } = getSupabaseEnv();
    const geminiConfigured = Boolean(
      process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'
    );
    res.json({
      configured: Boolean(url && anonKey),
      supabaseUrl: url,
      supabaseAnonKey: anonKey,
      geminiConfigured,
    });
  });

  // Admin User ID -> Supabase email login helper
  app.post('/api/auth/login', async (req, res) => {
    try {
      const userId = String(req.body?.userId || '').trim().toLowerCase();
      const password = String(req.body?.password || '');
      if (!userId || !password) {
        return res.status(400).json({ error: 'User ID and password are required.' });
      }

      const anon = createAnonSupabase();
      const admin = createAdminSupabase();
      if (!anon) {
        return res.status(503).json({ error: 'Supabase is not configured.' });
      }

      let resolvedEmail: string | null = null;
      if (userId.includes('@')) {
        resolvedEmail = userId;
      } else if (admin) {
        const { data: usersData, error: listErr } = await admin.auth.admin.listUsers({
          page: 1,
          perPage: 200,
        });
        if (!listErr && usersData?.users) {
          const match = usersData.users.find(
            (u) =>
              String(u.user_metadata?.username || '').toLowerCase() === userId ||
              String(u.email || '').toLowerCase() === userId
          );
          if (match?.email) resolvedEmail = match.email;
        }
        if (!resolvedEmail) {
          const { data: prof } = await admin
            .from('profiles')
            .select('login_email, display_name, role')
            .eq('role', 'admin')
            .ilike('login_email', `${userId}@%`)
            .maybeSingle();
          if (prof?.login_email) resolvedEmail = prof.login_email;
        }
      }

      if (!resolvedEmail) {
        return res.status(401).json({
          error:
            'Could not resolve admin User ID. Sign in with your Supabase administrator email or ensure SUPABASE_SERVICE_ROLE_KEY is configured.',
        });
      }

      const { data: signData, error: signErr } = await anon.auth.signInWithPassword({
        email: resolvedEmail,
        password,
      });
      if (signErr || !signData.session) {
        return res.status(401).json({ error: signErr?.message || 'Invalid credentials.' });
      }

      res.json({
        access_token: signData.session.access_token,
        refresh_token: signData.session.refresh_token,
      });
    } catch (err: any) {
      console.error('Login error:', err);
      res.status(500).json({ error: err?.message || 'Sign in failed.' });
    }
  });

  // Update Administrator User ID
  app.post('/api/account/user-id', requireAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const userId = String(req.body?.userId || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9._-]/g, '');
      const currentPassword = String(req.body?.currentPassword || '');
      if (!userId || userId.length < 3) {
        return res.status(400).json({ error: 'User ID must be at least 3 characters.' });
      }
      const admin = createAdminSupabase();
      const anon = createAnonSupabase();
      if (!admin || !anon || !req.authUser?.email) {
        return res.status(503).json({
          error: 'SUPABASE_SERVICE_ROLE_KEY is required to update administrator User ID.',
        });
      }
      const { error: verifyErr } = await anon.auth.signInWithPassword({
        email: req.authUser.email,
        password: currentPassword,
      });
      if (verifyErr) {
        return res.status(401).json({ error: 'Current password is incorrect.' });
      }
      const { error: updErr } = await admin.auth.admin.updateUserById(req.authUser.id, {
        user_metadata: { username: userId },
      });
      if (updErr) {
        return res.status(400).json({ error: updErr.message });
      }
      res.json({ user_id: userId });
    } catch (err: any) {
      console.error('Update user ID error:', err);
      res.status(500).json({ error: err?.message || 'Failed to update User ID.' });
    }
  });

  // Create Designer Account
  app.post('/api/designers', requireAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const name = String(req.body?.name || '').trim();
      const userId = String(req.body?.userId || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9._-]/g, '');
      const password = String(req.body?.password || '');

      if (!name || !userId || password.length < 6) {
        return res.status(400).json({
          error: 'Designer name, User ID, and a password (min 6 characters) are required.',
        });
      }

      const admin = createAdminSupabase();
      if (!admin) {
        return res.status(503).json({
          error: 'SUPABASE_SERVICE_ROLE_KEY is required to create designer accounts.',
        });
      }

      const loginEmail = userId.includes('@')
        ? userId
        : `${userId}@designer.yaraofficial.com`;

      const { data: created, error: createErr } = await admin.auth.admin.createUser({
        email: loginEmail,
        password,
        email_confirm: true,
        user_metadata: { display_name: name, username: userId, role: 'designer' },
      });
      if (createErr || !created.user) {
        return res.status(400).json({ error: createErr?.message || 'Could not create user.' });
      }

      const { error: profErr } = await admin.from('profiles').upsert({
        id: created.user.id,
        display_name: name,
        login_email: loginEmail,
        role: 'designer',
      });
      if (profErr) {
        return res.status(400).json({ error: profErr.message });
      }

      res.json({
        id: created.user.id,
        name,
        username: userId,
        loginEmail,
      });
    } catch (err: any) {
      console.error('Create designer error:', err);
      res.status(500).json({ error: err?.message || 'Failed to create designer.' });
    }
  });

  // Delete Designer Account
  app.delete('/api/designers/:id', requireAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const targetId = String(req.params.id || '').trim();
      if (!targetId) return res.status(400).json({ error: 'Designer ID is required.' });

      const admin = createAdminSupabase();
      if (!admin) {
        return res.status(503).json({
          error: 'SUPABASE_SERVICE_ROLE_KEY is required to delete designer accounts.',
        });
      }

      await admin.from('profiles').delete().eq('id', targetId);
      const { error: delErr } = await admin.auth.admin.deleteUser(targetId);
      if (delErr) {
        return res.status(400).json({ error: delErr.message });
      }
      res.json({ deleted: true, id: targetId });
    } catch (err: any) {
      console.error('Delete designer error:', err);
      res.status(500).json({ error: err?.message || 'Failed to delete designer.' });
    }
  });

  // Vite middleware or production static build
  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    if (url.pathname === '/api/live') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } else {
      socket.destroy();
    }
  });

  wss.on('connection', (clientWs: WebSocket) => {
    let liveSession: any = null;
    let studioSnapshot: StudioSnapshot = { brands: [], designers: [], tasks: [] };
    let authenticated = false;
    let closed = false;

    const safeSend = (payload: Record<string, unknown>) => {
      if (!closed && clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    clientWs.on('message', async (raw) => {
      try {
        const msg = JSON.parse(raw.toString());

        if (msg.type === 'init') {
          if (liveSession) return;
          const token = String(msg.accessToken || '');
          const user = await verifyBearerUser(token);
          if (!user) {
            safeSend({
              type: 'error',
              message: 'Please sign in to your YARA Supabase account before starting YARA AI voice.',
            });
            clientWs.close();
            return;
          }
          authenticated = true;
          if (msg.studioSnapshot) {
            studioSnapshot = msg.studioSnapshot;
          }

          const ai = createGeminiClient();
          if (!ai) {
            safeSend({
              type: 'error',
              message:
                'GEMINI_API_KEY is not configured in Settings -> Secrets. Add it to activate YARA AI voice.',
            });
            clientWs.close();
            return;
          }

          const systemInstruction = `You are YARA AI, the creative studio operations partner for ${
            studioSnapshot.studioName || 'YARA OFFICIAL'
          }.
You are speaking in real time with a ${user.role === 'admin' ? 'YARA Studio Administrator' : 'YARA Designer'} via voice.
Keep spoken responses concise, clear, warm, and practical for busy creative teams (2-4 sentences unless asked for a detailed breakdown).

Your capabilities:
1. Analyze projects, designer workloads, overdue deliverables, monthly reports, and answer any studio questions using the read tools (get_studio_summary, search_tasks, get_designer_workload, get_monthly_report).
2. Propose studio updates or voice comments using the proposal tools (propose_add_brand, propose_add_deliverable, propose_add_designer, propose_assign_task, propose_update_task_status, propose_edit_task, propose_add_task_comment, propose_update_settings).

CRITICAL SAFETY RULE FOR EDITS:
- NEVER pretend a change has already been saved when you call a propose_* tool.
- Calling any propose_* tool displays an Approval Card on the user's screen. Always clearly state the exact change you proposed and ask the user to tap "Approve & Apply" or "Reject" on their screen.
- Current date: ${todayStr()}.`;

          liveSession = await ai.live.connect({
            model: 'gemini-3.8-live',
            config: {
              responseModalities: [Modality.AUDIO],
              speechConfig: {
                voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } },
              },
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              tools: [{ functionDeclarations: LIVE_TOOLS }],
              systemInstruction,
            },
            callbacks: {
              onopen: () => {
                safeSend({ type: 'ready' });
              },
              onmessage: (message: LiveServerMessage) => {
                const sc = message.serverContent;
                if (sc?.inputTranscription?.text) {
                  safeSend({
                    type: 'input_transcript',
                    text: sc.inputTranscription.text,
                  });
                }
                if (sc?.outputTranscription?.text) {
                  safeSend({
                    type: 'output_transcript',
                    text: sc.outputTranscription.text,
                  });
                }
                if (sc?.interrupted) {
                  safeSend({ type: 'interrupted' });
                }
                if (sc?.turnComplete) {
                  safeSend({ type: 'turn_complete' });
                }
                for (const part of sc?.modelTurn?.parts ?? []) {
                  if (part.inlineData?.data) {
                    safeSend({
                      type: 'audio',
                      data: part.inlineData.data,
                    });
                  }
                }
                for (const call of message.toolCall?.functionCalls ?? []) {
                  const fnName = call.name || '';
                  const fnArgs = (call.args || {}) as Record<string, any>;

                  if (PROPOSAL_TOOL_NAMES.has(fnName)) {
                    const proposal = buildProposalFromToolCall(
                      fnName,
                      fnArgs,
                      studioSnapshot
                    );
                    safeSend({ type: 'proposal', proposal });
                    liveSession?.sendToolResponse({
                      functionResponses: [
                        {
                          id: call.id,
                          name: fnName,
                          response: {
                            status: 'pending_user_approval',
                            proposalId: proposal.id,
                            message:
                              'Proposal card rendered on screen. Ask the user to tap Approve & Apply or Reject.',
                          },
                        },
                      ],
                    });
                  } else {
                    const result = executeReadTool(fnName, fnArgs, studioSnapshot);
                    liveSession?.sendToolResponse({
                      functionResponses: [
                        {
                          id: call.id,
                          name: fnName,
                          response: result,
                        },
                      ],
                    });
                  }
                }
              },
              onerror: (err: any) => {
                console.error('Gemini Live error:', err);
                safeSend({
                  type: 'error',
                  message: err?.message || 'YARA AI voice session encountered an error.',
                });
              },
              onclose: () => {
                safeSend({ type: 'closed' });
              },
            },
          });
          return;
        }

        if (!authenticated || !liveSession) return;

        if (msg.type === 'context_update' && msg.studioSnapshot) {
          studioSnapshot = msg.studioSnapshot;
          return;
        }

        if (msg.type === 'audio' && typeof msg.data === 'string') {
          liveSession.sendRealtimeInput({
            audio: { data: msg.data, mimeType: 'audio/pcm;rate=16000' },
          });
          return;
        }

        if (msg.type === 'text' && typeof msg.text === 'string' && msg.text.trim()) {
          liveSession.sendRealtimeInput({ text: msg.text.trim() });
          return;
        }

        if (msg.type === 'proposal_resolution') {
          const decision = msg.decision === 'approved' ? 'approved and saved to Supabase' : 'rejected by the user';
          liveSession.sendRealtimeInput({
            text: `[System update: The user ${decision} the proposal "${msg.title || ''}".]`,
          });
        }
      } catch (err: any) {
        console.error('WS message handling error:', err);
        safeSend({ type: 'error', message: err?.message || 'Voice message error.' });
      }
    });

    clientWs.on('close', () => {
      closed = true;
      try {
        liveSession?.close();
      } catch {
        // ignore close cleanup errors
      }
      liveSession = null;
    });
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`YARA Studio Tracker running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
