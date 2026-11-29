export type TaskStatus = 'not-started' | 'ongoing' | 'hold' | 'done';

export type UserRole = 'admin' | 'designer';

export type AdminTab =
  | 'dashboard'
  | 'brands'
  | 'designers'
  | 'assign'
  | 'tasks'
  | 'reports'
  | 'settings'
  | 'yara-ai';

export type DesignerTab = 'board' | 'yara-ai';

export interface Brand {
  id: string;
  name: string;
  deliverables: string[];
}

export interface Designer {
  id: string;
  name: string;
  username: string;
  loginEmail?: string;
}

export interface TaskUpdate {
  id: string;
  date: string;
  at: string;
  text: string;
  designerId?: string;
}

export interface TaskStatusEvent {
  id: string;
  from: TaskStatus | null;
  status: TaskStatus;
  action: string;
  at: string;
}

export interface StudioTask {
  id: string;
  brandId: string;
  deliverable: string;
  designerId: string;
  status: TaskStatus;
  dueDate: string;
  createdAt: string;
  firstStartedAt?: string | null;
  lastHeldAt?: string | null;
  lastRestartedAt?: string | null;
  completedAt?: string | null;
  updates: TaskUpdate[];
  statusHistory: TaskStatusEvent[];
}

export interface StudioSettings {
  theme: 'dark' | 'light';
  studioName: string;
}

export interface StudioData {
  brands: Brand[];
  designers: Designer[];
  tasks: StudioTask[];
  adminAuth: {
    username: string;
  };
  settings: StudioSettings;
}

export interface SessionState {
  role: UserRole;
  designerId?: string;
  userId: string;
  email?: string;
  accessToken: string;
  data: StudioData;
}

export type VoiceProposalActionType =
  | 'add_brand'
  | 'add_deliverable'
  | 'add_designer'
  | 'assign_task'
  | 'update_task_status'
  | 'edit_task'
  | 'add_task_comment'
  | 'update_settings';

export interface VoiceProposalDetail {
  label: string;
  value: string;
}

export interface VoiceProposal {
  id: string;
  actionType: VoiceProposalActionType;
  title: string;
  summary: string;
  details: VoiceProposalDetail[];
  payload: Record<string, unknown>;
  status: 'pending' | 'applying' | 'approved' | 'rejected' | 'error';
  errorMessage?: string;
  createdAt: string;
}

export interface VoiceTranscriptItem {
  id: string;
  speaker: 'user' | 'yara' | 'system';
  text: string;
  timestamp: string;
}
