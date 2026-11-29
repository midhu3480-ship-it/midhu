import React, { useState } from 'react';
import {
  LayoutDashboard,
  Tag,
  Users,
  PlusSquare,
  ListChecks,
  FileBarChart2,
  Settings,
  Mic,
  LogOut,
  Menu,
  X,
  Sun,
  Moon,
  Kanban,
} from 'lucide-react';
import { AdminTab, DesignerTab, UserRole } from '../types/studio';
import { YaraLogo } from './YaraLogo';

interface SidebarNavProps {
  role: UserRole;
  studioName: string;
  userLabel: string;
  theme: 'dark' | 'light';
  activeAdminTab: AdminTab;
  activeDesignerTab: DesignerTab;
  pendingProposalsCount: number;
  onSelectAdminTab: (tab: AdminTab) => void;
  onSelectDesignerTab: (tab: DesignerTab) => void;
  onToggleTheme: () => void;
  onSignOut: () => void;
}

const ADMIN_ITEMS: Array<{ id: AdminTab; label: string; icon: React.ComponentType<any> }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'brands', label: 'Brands', icon: Tag },
  { id: 'designers', label: 'Designers', icon: Users },
  { id: 'assign', label: 'Assign task', icon: PlusSquare },
  { id: 'tasks', label: 'All tasks', icon: ListChecks },
  { id: 'reports', label: 'Reports', icon: FileBarChart2 },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const DESIGNER_ITEMS: Array<{ id: DesignerTab; label: string; icon: React.ComponentType<any> }> = [
  { id: 'board', label: 'My Board', icon: Kanban },
];

export const SidebarNav: React.FC<SidebarNavProps> = ({
  role,
  studioName,
  userLabel,
  theme,
  activeAdminTab,
  activeDesignerTab,
  pendingProposalsCount,
  onSelectAdminTab,
  onSelectDesignerTab,
  onToggleTheme,
  onSignOut,
}) => {
  const [drawerOpen, setDrawerOpen] = useState(false);

  const isYaraAiActive =
    role === 'admin' ? activeAdminTab === 'yara-ai' : activeDesignerTab === 'yara-ai';

  const handleSelectAdmin = (tab: AdminTab) => {
    onSelectAdminTab(tab);
    setDrawerOpen(false);
  };

  const handleSelectDesigner = (tab: DesignerTab) => {
    onSelectDesignerTab(tab);
    setDrawerOpen(false);
  };

  const renderSidebarLinks = () => (
    <div className="flex flex-col h-full">
      <div className="px-4 pt-5 pb-4 border-b border-[var(--yara-border)]">
        <YaraLogo studioName={studioName} />
        <p className="mt-2 text-xs text-[var(--yara-ink-muted)] truncate">
          {role === 'admin' ? 'Studio Admin' : 'Designer'} · {userLabel}
        </p>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1" aria-label="Studio Navigation">
        {role === 'admin'
          ? ADMIN_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeAdminTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelectAdmin(item.id)}
                  className={`w-full min-h-[44px] px-3.5 rounded-xl flex items-center gap-3 text-sm font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[var(--yara-accent)] text-[var(--yara-accent-ink)]'
                      : 'text-[var(--yara-ink-muted)] hover:text-[var(--yara-ink)] hover:bg-[var(--yara-surface)]'
                  }`}
                >
                  <Icon size={17} className="shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })
          : DESIGNER_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeDesignerTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelectDesigner(item.id)}
                  className={`w-full min-h-[44px] px-3.5 rounded-xl flex items-center gap-3 text-sm font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[var(--yara-accent)] text-[var(--yara-accent-ink)]'
                      : 'text-[var(--yara-ink-muted)] hover:text-[var(--yara-ink)] hover:bg-[var(--yara-surface)]'
                  }`}
                >
                  <Icon size={17} className="shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}

        <div className="pt-3 mt-3 border-t border-[var(--yara-border)]">
          <button
            type="button"
            onClick={() =>
              role === 'admin'
                ? handleSelectAdmin('yara-ai')
                : handleSelectDesigner('yara-ai')
            }
            className={`w-full min-h-[48px] px-3.5 rounded-xl border flex items-center justify-between gap-2 text-sm font-semibold transition-colors whitespace-nowrap ${
              isYaraAiActive
                ? 'bg-[var(--yara-accent)] text-[var(--yara-accent-ink)] border-[var(--yara-accent)]'
                : 'bg-[var(--yara-surface)] text-[var(--yara-ink)] border-[var(--yara-border-strong)] hover:border-[var(--yara-ink)]'
            }`}
          >
            <span className="flex items-center gap-3 min-w-0">
              <Mic size={17} className="shrink-0" />
              <span className="font-display tracking-tight">yara ai</span>
            </span>
            {pendingProposalsCount > 0 && (
              <span
                className={`font-mono-num text-xs px-1.5 py-0.5 rounded-md ${
                  isYaraAiActive
                    ? 'bg-[var(--yara-accent-ink)] text-[var(--yara-accent)]'
                    : 'bg-[var(--yara-accent)] text-[var(--yara-accent-ink)]'
                }`}
              >
                {pendingProposalsCount}
              </span>
            )}
          </button>
        </div>
      </nav>

      <div className="p-3 border-t border-[var(--yara-border)] space-y-1.5">
        <button
          type="button"
          onClick={onToggleTheme}
          className="w-full min-h-[42px] px-3.5 rounded-xl flex items-center gap-3 text-xs font-medium text-[var(--yara-ink-muted)] hover:text-[var(--yara-ink)] hover:bg-[var(--yara-surface)] transition-colors whitespace-nowrap"
        >
          {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
          <span>{theme === 'dark' ? 'Switch to Light Office' : 'Switch to Black Studio'}</span>
        </button>
        <button
          type="button"
          onClick={onSignOut}
          className="w-full min-h-[42px] px-3.5 rounded-xl flex items-center gap-3 text-xs font-medium text-[var(--yara-ink-muted)] hover:text-[var(--yara-ink)] hover:bg-[var(--yara-surface)] transition-colors whitespace-nowrap"
        >
          <LogOut size={15} />
          <span>Sign out</span>
        </button>
      </div>
    </div>
  );

  // Mobile bottom nav items (max 4 destinations keeping height compact)
  const mobilePrimaryTabs =
    role === 'admin'
      ? [
          {
            id: 'dashboard',
            label: 'Home',
            icon: LayoutDashboard,
            active: activeAdminTab === 'dashboard',
            onClick: () => handleSelectAdmin('dashboard'),
          },
          {
            id: 'tasks',
            label: 'Tasks',
            icon: ListChecks,
            active: activeAdminTab === 'tasks' || activeAdminTab === 'assign',
            onClick: () => handleSelectAdmin('tasks'),
          },
          {
            id: 'reports',
            label: 'Reports',
            icon: FileBarChart2,
            active: activeAdminTab === 'reports',
            onClick: () => handleSelectAdmin('reports'),
          },
          {
            id: 'yara-ai',
            label: 'yara ai',
            icon: Mic,
            active: activeAdminTab === 'yara-ai',
            onClick: () => handleSelectAdmin('yara-ai'),
          },
        ]
      : [
          {
            id: 'board',
            label: 'My Board',
            icon: Kanban,
            active: activeDesignerTab === 'board',
            onClick: () => handleSelectDesigner('board'),
          },
          {
            id: 'yara-ai',
            label: 'yara ai',
            icon: Mic,
            active: activeDesignerTab === 'yara-ai',
            onClick: () => handleSelectDesigner('yara-ai'),
          },
        ];

  return (
    <>
      {/* Desktop Left Side Panel */}
      <aside className="no-print hidden lg:flex lg:flex-col lg:w-[260px] lg:shrink-0 lg:sticky lg:top-0 lg:h-screen border-r border-[var(--yara-border)] bg-[var(--yara-bg-elevated)]">
        {renderSidebarLinks()}
      </aside>

      {/* Mobile Compact Top Header (52px) */}
      <header className="no-print lg:hidden sticky top-0 z-30 h-[52px] px-3 flex items-center justify-between border-b border-[var(--yara-border)] bg-[var(--yara-bg-elevated)]/95 backdrop-blur-md">
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          className="min-h-[44px] min-w-[44px] -ml-1 inline-flex items-center justify-center rounded-xl text-[var(--yara-ink)]"
          aria-label="Open navigation menu"
        >
          <Menu size={20} />
        </button>

        <YaraLogo studioName={studioName} compact />

        <button
          type="button"
          onClick={() =>
            role === 'admin'
              ? handleSelectAdmin('yara-ai')
              : handleSelectDesigner('yara-ai')
          }
          className={`min-h-[38px] px-3 rounded-xl border text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap ${
            isYaraAiActive
              ? 'bg-[var(--yara-accent)] text-[var(--yara-accent-ink)] border-[var(--yara-accent)]'
              : 'bg-[var(--yara-surface)] text-[var(--yara-ink)] border-[var(--yara-border-strong)]'
          }`}
        >
          <Mic size={14} />
          <span>yara ai</span>
        </button>
      </header>

      {/* Mobile Slide-Over Left Drawer */}
      {drawerOpen && (
        <div className="no-print lg:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-sm"
            onClick={() => setDrawerOpen(false)}
          />
          <div className="relative w-[275px] max-w-[82vw] h-full bg-[var(--yara-bg-elevated)] border-r border-[var(--yara-border)] z-10 flex flex-col">
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              className="absolute top-3 right-3 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-[var(--yara-ink-muted)] hover:text-[var(--yara-ink)]"
              aria-label="Close navigation menu"
            >
              <X size={20} />
            </button>
            {renderSidebarLinks()}
          </div>
        </div>
      )}

      {/* Mobile Bottom Thumb-Zone Tab Bar */}
      <nav
        aria-label="Mobile quick navigation"
        className="no-print lg:hidden fixed bottom-0 left-0 right-0 z-30 border-t border-[var(--yara-border)] bg-[var(--yara-bg-elevated)]/95 backdrop-blur-md pb-safe"
      >
        <div
          className={`grid h-14 items-center ${
            mobilePrimaryTabs.length === 4 ? 'grid-cols-4' : 'grid-cols-2'
          }`}
        >
          {mobilePrimaryTabs.map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={tab.onClick}
                className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
                  tab.active
                    ? 'text-[var(--yara-ink)] font-semibold'
                    : 'text-[var(--yara-ink-muted)]'
                }`}
              >
                <span className="relative inline-flex items-center">
                  <Icon size={18} />
                  {tab.id === 'yara-ai' && pendingProposalsCount > 0 && (
                    <span className="ml-1 font-mono-num text-[10px] px-1 rounded bg-[var(--yara-accent)] text-[var(--yara-accent-ink)]">
                      {pendingProposalsCount}
                    </span>
                  )}
                </span>
                <span className="truncate">{tab.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
};
