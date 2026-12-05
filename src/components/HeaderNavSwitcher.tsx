import React, { useRef } from 'react';
import { motion } from 'motion/react';
import {
  FilePenLine,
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
  { id: 'settings', label: 'Control Panel', icon: SlidersHorizontal },
];

interface HeaderNavSwitcherProps {
  activeTab: WorkspaceNavTab;
  isStudentDetail?: boolean;
  onChange: (tab: WorkspaceNavTab) => void;
  orientation?: 'vertical' | 'horizontal';
  pillId?: string;
}

export function HeaderNavSwitcher({
  activeTab,
  isStudentDetail = false,
  onChange,
  orientation = 'vertical',
  pillId = 'sidebar-nav-active-pill',
}: HeaderNavSwitcherProps) {
  const hasSwitchedRef = useRef(false);
  const isVertical = orientation === 'vertical';

  return (
    <nav
      role="tablist"
      aria-orientation={orientation}
      aria-label="Workspace Navigation"
      className={
        isVertical
          ? 'flex w-full flex-col gap-1 rounded-xl border border-[#B5BBC5]/85 bg-[#FFFFFF] p-1.5 shadow-[0_9px_16px_-6px_rgba(15,23,42,0.16)] dark:border-white/15 dark:bg-[#0B1F3A]'
          : 'inline-flex max-w-full shrink-0 items-center gap-1 overflow-x-auto rounded-lg border border-[#B5BBC5] bg-[#FFFFFF] p-1 shadow-[0_9px_16px_-6px_rgba(15,23,42,0.22)] dark:border-white/15 dark:bg-[#0B1F3A]'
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
            onClick={() => {
              if (!isActive) {
                hasSwitchedRef.current = true;
              }
              onChange(item.id);
            }}
            className={`relative z-10 inline-flex shrink-0 cursor-pointer items-center whitespace-nowrap transition-colors duration-150 select-none ${
              isVertical
                ? 'w-full justify-start gap-2.5 rounded-lg px-3.5 py-2.5 text-[13px] font-semibold'
                : 'gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold'
            } ${
              isActive
                ? 'text-white'
                : 'text-[#334155] hover:bg-[#0B1F3A]/[0.04] hover:text-[#081C3E] dark:text-[#CBD5E1] dark:hover:bg-white/5 dark:hover:text-white'
            }`}
          >
            {isActive && (
              <motion.span
                layoutId={pillId}
                aria-hidden="true"
                initial={
                  hasSwitchedRef.current ? { scaleX: 1, scaleY: 1 } : false
                }
                animate={
                  hasSwitchedRef.current
                    ? {
                        scaleX: [1.06, 0.98, 1],
                        scaleY: [0.94, 1.03, 1],
                      }
                    : { scaleX: 1, scaleY: 1 }
                }
                transition={{
                  layout: {
                    type: 'spring',
                    stiffness: 170,
                    damping: 16,
                    mass: 1.15,
                  },
                  scaleX: {
                    duration: 0.42,
                    times: [0, 0.45, 1],
                    ease: [0.22, 1, 0.36, 1],
                  },
                  scaleY: {
                    duration: 0.42,
                    times: [0, 0.45, 1],
                    ease: [0.22, 1, 0.36, 1],
                  },
                }}
                className="absolute inset-0 -z-10 origin-center rounded-lg bg-[linear-gradient(180deg,#0D2959_0%,#081C3E_55%,#05132C_100%)] shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_3px_8px_rgba(5,19,44,0.28)]"
              />
            )}
            <Icon className={isVertical ? 'h-4 w-4 shrink-0' : 'h-3.5 w-3.5 shrink-0'} />
            <span className="truncate">{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
}
