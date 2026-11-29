import { createClient, SupabaseClient } from '@supabase/supabase-js';
import {
  Brand,
  Designer,
  SessionState,
  StudioData,
  StudioSettings,
  StudioTask,
  TaskStatus,
  UserRole,
} from '../types/studio';
import { todayIso } from './studioUtils';

export interface PublicRuntimeConfig {
  configured: boolean;
  supabaseUrl: string;
  supabaseAnonKey: string;
  geminiConfigured: boolean;
}

let cachedClient: SupabaseClient | null = null;
let cachedConfig: PublicRuntimeConfig | null = null;

export async function fetchRuntimeConfig(): Promise<PublicRuntimeConfig> {
  if (cachedConfig) return cachedConfig;
  const res = await fetch('/api/config');
  if (!res.ok) {
    throw new Error('Failed to load studio configuration.');
  }
  const json = (await res.json()) as PublicRuntimeConfig;
  cachedConfig = json;
  return json;
}

export async function getSupabaseClient(): Promise<SupabaseClient | null> {
  if (cachedClient) return cachedClient;
  const cfg = await fetchRuntimeConfig();
  if (!cfg.configured || !cfg.supabaseUrl || !cfg.supabaseAnonKey) {
    return null;
  }
  cachedClient = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
  return cachedClient;
}

interface ProfileRow {
  id: string;
  display_name: string | null;
  login_email: string | null;
  role: UserRole;
}

export async function getCurrentProfile(client: SupabaseClient): Promise<ProfileRow> {
  const { data: userRes, error: userErr } = await client.auth.getUser();
  if (userErr || !userRes?.user) {
    throw new Error('Please sign in.');
  }
  const { data, error } = await client
    .from('profiles')
    .select('id,display_name,login_email,role')
    .eq('id', userRes.user.id)
    .single();
  if (error || !data) {
    throw new Error('Your YARA profile is not configured in Supabase.');
  }
  return data as ProfileRow;
}

export async function loadStudioState(client: SupabaseClient): Promise<StudioData> {
  const [brandsRes, profilesRes, tasksRes, updatesRes, eventsRes, settingsRes, authRes] =
    await Promise.all([
      client.from('brands').select('id,name,deliverable_types(id,name)').order('name'),
      client.from('profiles').select('id,display_name,login_email,role').order('display_name'),
      client.from('tasks').select('*').order('assigned_at', { ascending: false }),
      client.from('task_updates').select('*').order('created_at', { ascending: true }),
      client.from('task_status_events').select('*').order('created_at', { ascending: true }),
      client.from('studio_settings').select('*').eq('id', true).maybeSingle(),
      client.auth.getUser(),
    ]);

  if (brandsRes.error) throw brandsRes.error;
  if (profilesRes.error) throw profilesRes.error;
  if (tasksRes.error) throw tasksRes.error;
  if (updatesRes.error) throw updatesRes.error;
  if (eventsRes.error) throw eventsRes.error;
  if (settingsRes.error) throw settingsRes.error;

  const brands: Brand[] = (brandsRes.data || []).map((b: any) => ({
    id: b.id,
    name: b.name,
    deliverables: (b.deliverable_types || []).map((d: any) => d.name),
  }));

  const designers: Designer[] = (profilesRes.data || [])
    .filter((p: any) => p.role === 'designer')
    .map((p: any) => {
      const email = p.login_email || '';
      const username = email.endsWith('@designer.yaraofficial.com')
        ? email.slice(0, -'@designer.yaraofficial.com'.length)
        : email;
      return {
        id: p.id,
        name: p.display_name || email || 'Designer',
        username,
        loginEmail: email,
      };
    });

  const updatesByTask = new Map<string, any[]>();
  for (const u of updatesRes.data || []) {
    const arr = updatesByTask.get(u.task_id) || [];
    arr.push({
      id: u.id,
      date: (u.created_at || '').slice(0, 10),
      at: u.created_at,
      text: u.update_text,
      designerId: u.designer_id,
    });
    updatesByTask.set(u.task_id, arr);
  }

  const eventsByTask = new Map<string, any[]>();
  for (const ev of eventsRes.data || []) {
    const arr = eventsByTask.get(ev.task_id) || [];
    arr.push({
      id: ev.id,
      from: ev.previous_status,
      status: ev.new_status,
      action: ev.action,
      at: ev.created_at,
    });
    eventsByTask.set(ev.task_id, arr);
  }

  const tasks: StudioTask[] = (tasksRes.data || []).map((t: any) => ({
    id: t.id,
    brandId: t.brand_id,
    deliverable: t.deliverable_name,
    designerId: t.designer_id,
    status: t.status,
    dueDate: t.deadline || '',
    createdAt: (t.assigned_at || '').slice(0, 10),
    firstStartedAt: t.first_started_at,
    lastHeldAt: t.last_held_at,
    lastRestartedAt: t.last_restarted_at,
    completedAt: t.completed_at,
    updates: updatesByTask.get(t.id) || [],
    statusHistory: eventsByTask.get(t.id) || [],
  }));

  const settingsData = settingsRes.data as any;
  const settings: StudioSettings = {
    theme: settingsData?.theme === 'light' ? 'light' : 'dark',
    studioName: settingsData?.studio_name || 'YARA OFFICIAL',
  };

  const userMeta = authRes.data?.user?.user_metadata as Record<string, any> | undefined;

  return {
    brands,
    designers,
    tasks,
    adminAuth: {
      username: userMeta?.username || 'admin',
    },
    settings,
  };
}

export async function restoreCloudSession(): Promise<SessionState | null> {
  const client = await getSupabaseClient();
  if (!client) return null;
  const { data, error } = await client.auth.getSession();
  if (error || !data?.session) return null;
  const profile = await getCurrentProfile(client);
  const studio = await loadStudioState(client);
  return {
    role: profile.role,
    designerId: profile.role === 'designer' ? profile.id : undefined,
    userId: profile.id,
    email: profile.login_email || undefined,
    accessToken: data.session.access_token,
    data: studio,
  };
}

export async function loginWithPortal(
  identifier: string,
  password: string,
  portalRole: UserRole
): Promise<SessionState> {
  const client = await getSupabaseClient();
  if (!client) {
    throw new Error(
      'Supabase is not connected yet. Set SUPABASE_URL and SUPABASE_ANON_KEY in Settings -> Secrets.'
    );
  }
  const cleanId = identifier.trim().toLowerCase();
  if (!cleanId || !password) {
    throw new Error('Enter your User ID / Email and password.');
  }

  if (portalRole === 'admin') {
    if (cleanId.includes('@')) {
      const { error } = await client.auth.signInWithPassword({
        email: cleanId,
        password,
      });
      if (error) throw error;
    } else {
      const resp = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: cleanId, password }),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(json.error || 'Admin sign in failed.');
      }
      const { error } = await client.auth.setSession({
        access_token: json.access_token,
        refresh_token: json.refresh_token,
      });
      if (error) throw error;
    }
  } else {
    const email = cleanId.includes('@')
      ? cleanId
      : `${cleanId}@designer.yaraofficial.com`;
    const { error } = await client.auth.signInWithPassword({ email, password });
    if (error) throw error;
  }

  const profile = await getCurrentProfile(client);
  if (profile.role !== portalRole) {
    await client.auth.signOut();
    throw new Error(
      portalRole === 'admin'
        ? 'This account is not a YARA OFFICIAL administrator.'
        : 'This account is not a designer account.'
    );
  }

  const { data: sessionRes } = await client.auth.getSession();
  const token = sessionRes.session?.access_token || '';
  const studio = await loadStudioState(client);

  return {
    role: profile.role,
    designerId: profile.role === 'designer' ? profile.id : undefined,
    userId: profile.id,
    email: profile.login_email || undefined,
    accessToken: token,
    data: studio,
  };
}

export async function signOutCloud(): Promise<void> {
  const client = await getSupabaseClient();
  if (client) {
    await client.auth.signOut();
  }
}

export async function sendPasswordRecovery(email: string): Promise<void> {
  const client = await getSupabaseClient();
  if (!client) throw new Error('Supabase is not connected.');
  const clean = email.trim();
  if (!clean) throw new Error('Enter your email address first.');
  const redirectUrl = new URL(window.location.origin);
  redirectUrl.searchParams.set('type', 'recovery');
  const { error } = await client.auth.resetPasswordForEmail(clean, {
    redirectTo: redirectUrl.toString(),
  });
  if (error) throw error;
}

export async function completePasswordRecovery(newPassword: string): Promise<SessionState> {
  const client = await getSupabaseClient();
  if (!client) throw new Error('Supabase is not connected.');
  if (newPassword.length < 8) {
    throw new Error('Use at least 8 characters for your new password.');
  }
  const code = new URLSearchParams(window.location.search).get('code');
  if (code) {
    await client.auth.exchangeCodeForSession(code);
  }
  const { error } = await client.auth.updateUser({ password: newPassword });
  if (error) throw error;
  window.history.replaceState({}, document.title, window.location.pathname);
  const restored = await restoreCloudSession();
  if (!restored) throw new Error('Session expired after password reset. Please sign in.');
  return restored;
}

export async function getActiveAccessToken(): Promise<string> {
  const client = await getSupabaseClient();
  if (!client) throw new Error('Supabase is not connected.');
  const { data } = await client.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error('Your session has expired. Please sign in again.');
  return token;
}

// ---------- Cloud Mutations ----------

export async function cloudAddBrand(name: string, deliverables: string[]): Promise<void> {
  const client = await getSupabaseClient();
  if (!client) throw new Error('Supabase is not connected.');
  const cleanName = name.trim();
  if (!cleanName) throw new Error('Brand name is required.');

  const brandId = crypto.randomUUID();
  const { error: bErr } = await client.from('brands').insert({
    id: brandId,
    name: cleanName,
    updated_at: new Date().toISOString(),
  });
  if (bErr) throw bErr;

  const uniqueDelivs = Array.from(
    new Map(
      deliverables
        .map((d) => d.trim())
        .filter(Boolean)
        .map((d) => [d.toLowerCase(), d])
    ).values()
  );
  if (uniqueDelivs.length > 0) {
    const { error: dErr } = await client
      .from('deliverable_types')
      .insert(uniqueDelivs.map((d) => ({ brand_id: brandId, name: d })));
    if (dErr) throw dErr;
  }
}

export async function cloudDeleteBrand(brandId: string): Promise<void> {
  const client = await getSupabaseClient();
  if (!client) throw new Error('Supabase is not connected.');
  const { error } = await client.from('brands').delete().eq('id', brandId);
  if (error) throw error;
}

export async function cloudAddDeliverable(brandId: string, deliverableName: string): Promise<void> {
  const client = await getSupabaseClient();
  if (!client) throw new Error('Supabase is not connected.');
  const clean = deliverableName.trim();
  if (!clean) throw new Error('Deliverable name is required.');
  const { data: existing, error: qErr } = await client
    .from('deliverable_types')
    .select('id,name')
    .eq('brand_id', brandId);
  if (qErr) throw qErr;
  if ((existing || []).some((d: any) => d.name.toLowerCase() === clean.toLowerCase())) {
    return;
  }
  const { error } = await client
    .from('deliverable_types')
    .insert({ brand_id: brandId, name: clean });
  if (error) throw error;
}

export async function cloudRemoveDeliverable(brandId: string, deliverableName: string): Promise<void> {
  const client = await getSupabaseClient();
  if (!client) throw new Error('Supabase is not connected.');
  const { error } = await client
    .from('deliverable_types')
    .delete()
    .eq('brand_id', brandId)
    .eq('name', deliverableName);
  if (error) throw error;
}

export async function cloudCreateDesigner(
  name: string,
  userId: string,
  password: string
): Promise<void> {
  const token = await getActiveAccessToken();
  const resp = await fetch('/api/designers', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ name: name.trim(), userId: userId.trim(), password }),
  });
  const json = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(json.error || 'Could not add designer.');
}

export async function cloudDeleteDesigner(designerId: string): Promise<void> {
  const token = await getActiveAccessToken();
  const resp = await fetch(`/api/designers/${encodeURIComponent(designerId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  const json = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(json.error || 'Could not remove designer.');
}

export async function cloudAssignTask(input: {
  brandId: string;
  deliverable: string;
  designerId: string;
  dueDate: string;
  initialComment?: string;
}): Promise<void> {
  const client = await getSupabaseClient();
  if (!client) throw new Error('Supabase is not connected.');
  const profile = await getCurrentProfile(client);

  const taskId = crypto.randomUUID();
  const nowIso = new Date().toISOString();

  const { error } = await client.from('tasks').insert({
    id: taskId,
    brand_id: input.brandId,
    deliverable_type_id: null,
    deliverable_name: input.deliverable.trim(),
    designer_id: input.designerId,
    deadline: input.dueDate || todayIso(),
    status: 'not-started',
    assigned_at: nowIso,
    created_by: profile.id,
    updated_at: nowIso,
  });
  if (error) throw error;

  await client.from('task_status_events').insert({
    task_id: taskId,
    previous_status: null,
    new_status: 'not-started',
    action: 'assigned',
    created_at: nowIso,
  });

  if (input.initialComment?.trim()) {
    await client.from('task_updates').insert({
      task_id: taskId,
      designer_id: profile.id,
      update_text: input.initialComment.trim(),
      created_at: nowIso,
    });
  }
}

export async function cloudUpdateTaskStatus(
  task: StudioTask,
  newStatus: TaskStatus
): Promise<void> {
  const client = await getSupabaseClient();
  if (!client) throw new Error('Supabase is not connected.');
  if (task.status === newStatus) return;

  const nowIso = new Date().toISOString();
  const profile = await getCurrentProfile(client);

  let action = 'status-changed';
  if (newStatus === 'ongoing') {
    action = task.status === 'hold' ? 'restarted' : 'started';
  } else if (newStatus === 'hold') {
    action = 'held';
  } else if (newStatus === 'done') {
    action = 'completed';
  }

  if (profile.role === 'admin') {
    const patch: Record<string, any> = {
      status: newStatus,
      updated_at: nowIso,
    };
    if (newStatus === 'ongoing' && !task.firstStartedAt) patch.first_started_at = nowIso;
    if (newStatus === 'ongoing' && task.status === 'hold') patch.last_restarted_at = nowIso;
    if (newStatus === 'hold') patch.last_held_at = nowIso;
    if (newStatus === 'done') patch.completed_at = nowIso;

    const { error } = await client.from('tasks').update(patch).eq('id', task.id);
    if (error) throw error;
  } else {
    const { error } = await client
      .from('tasks')
      .update({ status: newStatus })
      .eq('id', task.id)
      .eq('designer_id', profile.id);
    if (error) throw error;
  }

  // Record status event (best-effort if RLS restricts designer insert on events)
  await client.from('task_status_events').insert({
    task_id: task.id,
    previous_status: task.status,
    new_status: newStatus,
    action,
    created_at: nowIso,
  });
}

export async function cloudEditTask(
  taskId: string,
  patch: {
    brandId?: string;
    deliverable?: string;
    designerId?: string;
    dueDate?: string;
  }
): Promise<void> {
  const client = await getSupabaseClient();
  if (!client) throw new Error('Supabase is not connected.');
  const payload: Record<string, any> = {
    updated_at: new Date().toISOString(),
  };
  if (patch.brandId) payload.brand_id = patch.brandId;
  if (patch.deliverable) payload.deliverable_name = patch.deliverable.trim();
  if (patch.designerId) payload.designer_id = patch.designerId;
  if (patch.dueDate) payload.deadline = patch.dueDate;

  const { error } = await client.from('tasks').update(payload).eq('id', taskId);
  if (error) throw error;
}

export async function cloudDeleteTask(taskId: string): Promise<void> {
  const client = await getSupabaseClient();
  if (!client) throw new Error('Supabase is not connected.');
  const { error } = await client.from('tasks').delete().eq('id', taskId);
  if (error) throw error;
}

export async function cloudAddTaskComment(taskId: string, text: string): Promise<void> {
  const client = await getSupabaseClient();
  if (!client) throw new Error('Supabase is not connected.');
  const clean = text.trim();
  if (!clean) throw new Error('Comment text is required.');
  const profile = await getCurrentProfile(client);
  const { error } = await client.from('task_updates').insert({
    task_id: taskId,
    designer_id: profile.id,
    update_text: clean,
    created_at: new Date().toISOString(),
  });
  if (error) throw error;
}

export async function cloudUpdateSettings(settings: StudioSettings): Promise<void> {
  const client = await getSupabaseClient();
  if (!client) throw new Error('Supabase is not connected.');
  const { error } = await client.from('studio_settings').upsert({
    id: true,
    theme: settings.theme,
    studio_name: settings.studioName.trim() || 'YARA OFFICIAL',
    updated_at: new Date().toISOString(),
  });
  if (error) throw error;
}

export async function cloudUpdateAdminUserId(
  userId: string,
  currentPassword: string
): Promise<string> {
  const token = await getActiveAccessToken();
  const resp = await fetch('/api/account/user-id', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ userId: userId.trim(), currentPassword }),
  });
  const json = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(json.error || 'Could not update administrator User ID.');
  return json.user_id || userId.trim();
}
