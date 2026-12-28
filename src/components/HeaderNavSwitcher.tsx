import React from 'react';
import { motion } from 'motion/react';
import {
  BriefcaseBusiness,
  FilePenLine,
  FolderCog,
  LayoutDashboard,
  ScanLine,
  SlidersHorizontal,
  Users,
} from 'lucide-react';

export type WorkspaceNavTab =
  | 'dashboard'
  | 'scan'
  | 'students'
  | 'offline-forms'
  | 'file-rename-guet'
  | 'portfolio'
  | 'settings';

export interface WorkspaceNavItem {
  id: WorkspaceNavTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

export const WORKSPACE_NAV_ITEMS: WorkspaceNavItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'scan', label: 'Scan File', icon: ScanLine },
  { id: 'students', label: 'Students', icon: Users },
  { id: 'offline-forms', label: 'Offline Form', icon: FilePenLine },
  { id: 'file-rename-guet', label: 'File Rename', icon: FolderCog },
  { id: 'portfolio', label: 'Portfolio', icon: BriefcaseBusiness },
  { id: 'settings', label: 'Control Panel', icon: SlidersHorizontal },
];

interface HeaderNavSwitcherProps {
  activeTab: WorkspaceNavTab;
  isStudentDetail?: boolean;
  onChange: (
    tab: WorkspaceNavTab,
    anchorRect?: { top: number; height: number; left: number; width: number }
  ) => void;
  onPrefetch?: (tab: WorkspaceNavTab) => void;
  orientation?: 'vertical' | 'horizontal';
  pillId?: string;
}

export function HeaderNavSwitcher({
  activeTab,
  isStudentDetail = false,
  onChange,
  onPrefetch,
  orientation = 'vertical',
  pillId = 'sidebar-nav-active-pill',
}: HeaderNavSwitcherProps) {
  const isVertical = orientation === 'vertical';

  return (
    <nav
      role="tablist"
      aria-orientation={orientation}
      aria-label="Workspace Navigation"
      className={
        isVertical
          ? 'neu-tray flex w-full flex-col gap-1 rounded-2xl p-2'
          : 'neu-tray inline-flex max-w-full shrink-0 items-center gap-1 overflow-x-auto rounded-2xl p-1.5'
      }
    >
      {WORKSPACE_NAV_ITEMS.map((item) => {
        const Icon = item.icon;
        const isActive =
          item.id === activeTab && (!isStudentDetail || item.id === 'students');

        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            onMouseEnter={() => onPrefetch?.(item.id)}
            onFocus={() => onPrefetch?.(item.id)}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              onChange(item.id, {
                top: r.top,
                height: r.height,
                left: r.left,
                width: r.width,
              });
            }}
            className={`relative z-10 inline-flex shrink-0 cursor-pointer items-center whitespace-nowrap transition-none active:scale-[0.985] select-none ${
              isVertical
                ? 'w-full justify-start gap-2.5 rounded-xl px-3.5 py-2.5 text-[13px] font-semibold'
                : 'gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold'
            } ${
              isActive
                ? 'text-white dark:text-white'
                : 'text-[#475569] hover:bg-[#FDF2F2] hover:text-[#7F1D1D] dark:text-[#E3AFC6] dark:hover:bg-white/12 dark:hover:text-[#FDA4AF]'
            }`}
          >
            {isActive && (
              <motion.span
                layoutId={pillId}
                aria-hidden="true"
                initial={false}
                transition={{
                  layout: {
                    type: 'tween',
                    duration: 0.075,
                    ease: 'easeOut',
                  },
                }}
                className="absolute inset-0 -z-10 rounded-xl border border-[#7F1D1D] bg-gradient-to-r from-[#7F1D1D] to-[#991B1B] shadow-[0_6px_16px_rgba(127,29,29,0.30)] dark:border-[#FB7185]/35 dark:from-[#881337] dark:to-[#9F1239] dark:shadow-[0_6px_16px_rgba(159,18,57,0.40)]"
              />
            )}
            <Icon
              className={`shrink-0 transition-none ${
                isVertical ? 'h-4 w-4' : 'h-3.5 w-3.5'
              } ${isActive ? 'text-white' : ''}`}
            />
            <span className="truncate">{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
}
