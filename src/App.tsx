import React, { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { GraduationCap, LogOut, Menu, Moon, Shield, Sun, X } from 'lucide-react';
import { AuthProvider, useAuth } from './lib/authContext';
import { REQUIRE_LOGIN } from './lib/authConfig';
import { DashboardPage } from './components/DashboardPage';
import { MalishaEduHero } from './components/MalishaEduHero';
import { ScanDocumentsPage } from './components/ScanDocumentsPage';
import { StudentsPage } from './components/StudentsPage';
import { StudentDetailPage } from './components/StudentDetailPage';
import { AdminSettingsPage } from './components/AdminSettingsPage';
import { OfflineFormPage } from './components/OfflineFormPage';
import { FileRenameGuetPage } from './components/FileRenameGuetPage';
import { UniversityVaultModal } from './components/UniversityVaultModal';
import {
  HeaderNavSwitcher,
  WORKSPACE_NAV_ITEMS,
  type WorkspaceNavTab,
} from './components/HeaderNavSwitcher';
import { DEFAULT_CRM_CONTROL_CONFIG, type CrmControlConfig } from './types/crm';

interface ToastMessage {
  id: number;
  text: string;
  tone: 'success' | 'error' | 'info';
}

function AuthenticatedAppShell() {
  const { staffUser, loading, authError, signInWithGoogle, logout, apiFetch } = useAuth();
  const [activeTab, setActiveTab] = useState<WorkspaceNavTab>('dashboard');
  const [selectedStudentId, setSelectedStudentId] = useState<number | null>(null);
  const [darkMode, setDarkMode] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [vaultOpen, setVaultOpen] = useState(false);
  const [crmBrand, setCrmBrand] = useState({
    agencyName: DEFAULT_CRM_CONTROL_CONFIG.agencyName,
    agencySubtitle: DEFAULT_CRM_CONTROL_CONFIG.agencySubtitle,
  });

  useEffect(() => {
    if (!staffUser) return;
    let active = true;
    apiFetch<{ config?: CrmControlConfig }>('/api/control-panel/config')
      .then((res) => {
        if (active && res?.config) {
          setCrmBrand({
            agencyName: res.config.agencyName,
            agencySubtitle: res.config.agencySubtitle,
          });
        }
      })
      .catch(() => {});

    const onConfigUpdated = (evt: Event) => {
      const detail = (evt as CustomEvent<CrmControlConfig>).detail;
      if (detail) {
        setCrmBrand({
          agencyName: detail.agencyName,
          agencySubtitle: detail.agencySubtitle,
        });
      }
    };
    window.addEventListener('crm-config-updated', onConfigUpdated);
    return () => {
      active = false;
      window.removeEventListener('crm-config-updated', onConfigUpdated);
    };
  }, [staffUser, apiFetch]);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
  }, [darkMode]);

  useEffect(() => {
    if (!staffUser) return;
    let cancelled = false;
    const pushConfig = async () => {
      try {
        const res = await apiFetch<{ token: string }>('/api/auth/extension-token', {
          method: 'POST',
        });
        if (!cancelled && res?.token && typeof window !== 'undefined') {
          window.postMessage(
            {
              type: 'CRM_SYNC_CONFIG',
              apiOrigin: window.location.origin,
              token: res.token,
            },
            window.location.origin
          );
        }
      } catch {
        // Silent background sync
      }
    };
    void pushConfig();
    const onMsg = (event: MessageEvent) => {
      if (event.source === window && event.data?.type === 'CRM_REQUEST_FRESH_CONFIG') {
        void pushConfig();
      }
    };
    window.addEventListener('message', onMsg);
    return () => {
      cancelled = true;
      window.removeEventListener('message', onMsg);
    };
  }, [staffUser, apiFetch]);

  useEffect(() => {
    if (!staffUser || staffUser.role !== 'admin') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'u') {
        e.preventDefault();
        setVaultOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [staffUser]);

  const notify = useCallback(
    (text: string, tone: 'success' | 'error' | 'info' = 'info') => {
      const id = Date.now() + Math.random();
      setToasts((prev) => [...prev, { id, text, tone }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4200);
    },
    []
  );

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-white dark:bg-[#170B12]">
        <div className="space-y-3 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border-2 border-[#141414] bg-white text-[#141414] shadow-[3px_3px_0_#141414] dark:border-[#FF8EB4] dark:bg-[#2A1421] dark:text-[#EFE94E]">
            <GraduationCap className="h-6 w-6 animate-pulse" />
          </div>
          <p className="font-serif-display text-lg font-semibold text-[#141414] dark:text-[#FFF0F6]">
            Loading Student Application CRM...
          </p>
        </div>
      </div>
    );
  }

  if (!staffUser) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-white p-4 dark:bg-[#170B12]">
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          className="w-full max-w-md rounded-2xl border-2 border-[#141414] bg-white p-8 shadow-[6px_6px_0_#141414] dark:border-[#FF8EB4]/55 dark:bg-[#2A1421] dark:shadow-[6px_6px_0_#09090B]"
        >
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl border-2 border-[#141414] bg-[#EFE94E] text-[#141414]">
              <GraduationCap className="h-6 w-6" />
            </div>
            <div>
              <p className="inline-block bg-[#EFE94E] px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-[0.18em] text-[#141414]">
                Admissions Intelligence
              </p>
              <h1 className="font-serif-display mt-1 text-2xl font-bold text-[#141414] dark:text-[#FFF0F6]">
                Student Application CRM
              </h1>
            </div>
          </div>

          <p className="mt-4 rounded-xl border border-[#141414]/20 bg-white/85 p-3 text-sm text-[#141414] dark:border-white/10 dark:bg-[#190C14] dark:text-[#E3AFC6]">
            Sign in with your agency staff account to scan student files in parallel, verify Scholaro durations, and manage encrypted university portal credentials.
          </p>

          {authError && (
            <div className="mt-4 rounded-lg border-2 border-red-700 bg-red-50 p-3 text-xs text-red-900 dark:border-red-500/40 dark:bg-red-950/30 dark:text-red-200">
              {authError}
            </div>
          )}

          <button
            type="button"
            onClick={signInWithGoogle}
            className="mt-6 flex w-full cursor-pointer items-center justify-center gap-3 rounded-xl border-2 border-[#141414] bg-[#0B1F3A] px-5 py-3 text-sm font-semibold text-white shadow-[3px_3px_0_#141414] transition hover:-translate-y-0.5 hover:bg-[#16345d] dark:border-[#EFE94E] dark:bg-[#EFE94E] dark:text-[#141414]"
          >
            <Shield className="h-4 w-4" />
            Sign in with Google Staff Account
          </button>
        </motion.div>
      </div>
    );
  }

  const handleSelectNav = (tab: WorkspaceNavTab) => {
    setSelectedStudentId(null);
    setActiveTab(tab);
    setMobileMenuOpen(false);
  };

  const currentNavIndex = Math.max(
    0,
    WORKSPACE_NAV_ITEMS.findIndex((item) => item.id === activeTab)
  );
  const prevNavItem =
    WORKSPACE_NAV_ITEMS[
      (currentNavIndex - 1 + WORKSPACE_NAV_ITEMS.length) % WORKSPACE_NAV_ITEMS.length
    ];
  const nextNavItem =
    WORKSPACE_NAV_ITEMS[(currentNavIndex + 1) % WORKSPACE_NAV_ITEMS.length];

  const renderSidebarContent = (pillId: string) => (
    <div className="flex h-full flex-col justify-between">
      {/* Top Brand + Workspace Nav */}
      <div>
        <div
          className="flex items-center justify-between gap-2 border-b-2 border-[#141414]/15 bg-white px-4 py-4 select-none dark:border-[#FF8EB4]/20 dark:bg-[#2A1421]"
          onDoubleClick={() => {
            if (staffUser.role === 'admin') setVaultOpen(true);
          }}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                if (staffUser.role === 'admin') setVaultOpen(true);
              }}
              aria-label="CRM Workspace Logo"
              title={
                staffUser.role === 'admin'
                  ? 'Double-click or press Ctrl+Shift+U for University Vault'
                  : crmBrand.agencyName
              }
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border-2 border-[#141414] bg-[#EFE94E] text-[#141414] shadow-[2px_2px_0_#141414] transition hover:brightness-105 dark:border-[#FF8EB4]/60"
            >
              <GraduationCap className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <span className="font-serif-display block truncate text-[15px] font-bold leading-tight text-[#141414] dark:text-[#FFF0F6]">
                {crmBrand.agencyName}
              </span>
              <span className="block truncate text-[11px] font-semibold text-[#5C3A4A] dark:text-[#E3AFC6]">
                {crmBrand.agencySubtitle}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Close navigation menu"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#141414] hover:bg-white/60 md:hidden dark:text-[#FFE4EF] dark:hover:bg-white/10"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="px-3 py-4">
          <p className="mb-2 inline-block rounded bg-[#EFE94E] px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#141414]">
            Workspace
          </p>
          <HeaderNavSwitcher
            activeTab={activeTab}
            isStudentDetail={selectedStudentId !== null}
            onChange={handleSelectNav}
            orientation="vertical"
            pillId={pillId}
          />
        </div>
      </div>

      {/* Bottom Workspace Info & Controls */}
      <div className="space-y-2.5 border-t-2 border-[#141414]/15 bg-white px-3.5 py-3.5 dark:border-[#FF8EB4]/20 dark:bg-[#23101B]">
        <div className="rounded-lg border-2 border-[#141414] bg-[#F5EE9D] px-2.5 py-1.5 shadow-[2px_2px_0_#141414] dark:border-[#FF8EB4]/25 dark:bg-[#2D1724]">
          <p className="truncate text-xs font-bold text-[#141414] dark:text-[#FFF0F6]">
            CRM Workspace
          </p>
          <p className="truncate text-[11px] font-semibold text-[#5C3A4A] dark:text-[#E3AFC6]">
            {staffUser.role === 'admin' ? 'Admin Staff' : staffUser.displayName || 'Staff Member'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setDarkMode((v) => !v)}
          aria-label="Toggle dark mode"
          title={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
          className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg border-2 border-[#141414] bg-white px-3 py-2 text-xs font-semibold whitespace-nowrap text-[#141414] shadow-[2px_2px_0_#141414] transition hover:-translate-y-0.5 hover:bg-[#FEF9D7] dark:border-[#FF8EB4]/50 dark:bg-[#2A1421] dark:text-[#FFF0F6] dark:shadow-[2px_2px_0_#09090B] dark:hover:bg-[#381B2C]"
        >
          {darkMode ? <Sun className="h-3.5 w-3.5 shrink-0" /> : <Moon className="h-3.5 w-3.5 shrink-0" />}
          <span>{darkMode ? 'Light' : 'Dark'}</span>
        </button>

        {REQUIRE_LOGIN && (
          <button
            type="button"
            onClick={logout}
            aria-label="Sign out"
            title="Sign out"
            className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border-2 border-[#141414]/40 bg-white px-3 py-2 text-xs font-semibold whitespace-nowrap text-[#141414] transition hover:border-red-600 hover:bg-red-50 hover:text-red-700 dark:border-white/20 dark:bg-[#190C14] dark:text-[#E3AFC6] dark:hover:border-red-500/50 dark:hover:bg-red-950/30 dark:hover:text-red-300"
          >
            <LogOut className="h-3.5 w-3.5 shrink-0" />
            <span>Sign out</span>
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen flex-col bg-white text-[#141414] transition-colors md:flex-row dark:bg-[#170B12] dark:text-[#FFF0F6]">
      {/* Mobile Compact Header Bar (< md) */}
      <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b-2 border-[#141414] bg-white/95 px-4 py-2.5 backdrop-blur-md md:hidden dark:border-[#FF8EB4]/40 dark:bg-[#24111C]/95">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#141414] bg-[#EFE94E] text-[#141414]">
            <GraduationCap className="h-4 w-4" />
          </div>
          <span className="font-serif-display truncate text-sm font-bold text-[#141414] dark:text-[#FFF0F6]">
            {crmBrand.agencyName}
          </span>
        </div>

        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          aria-label="Open workspace sidebar"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border-2 border-[#141414] bg-white text-[#141414] dark:border-[#FF8EB4]/45 dark:bg-[#2A1421] dark:text-[#FFF0F6]"
        >
          <Menu className="h-4 w-4" />
        </button>
      </header>

      {/* Desktop Left Sticky Sidebar (>= md) */}
      <aside
        aria-label="Primary Workspace Sidebar"
        className="hidden md:sticky md:top-0 md:z-20 md:flex md:h-screen md:w-[238px] lg:w-[252px] md:shrink-0 md:flex-col md:border-r-2 md:border-[#141414]/15 md:bg-white dark:md:border-[#FF8EB4]/25 dark:md:bg-[#200E18]"
      >
        {renderSidebarContent('desktop-sidebar-nav-pill')}
      </aside>

      {/* Mobile Slide-Over Sidebar Drawer */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setMobileMenuOpen(false)}
              className="fixed inset-0 z-40 bg-black/45 backdrop-blur-xs md:hidden"
            />
            <motion.aside
              initial={{ x: -272 }}
              animate={{ x: 0, transition: { duration: 0.24, ease: [0.22, 1, 0.36, 1] } }}
              exit={{ x: -272, transition: { duration: 0.18 } }}
              aria-label="Mobile Workspace Sidebar"
              className="fixed inset-y-0 left-0 z-50 w-[260px] border-r-2 border-[#141414] bg-white shadow-2xl md:hidden dark:border-[#FF8EB4]/35 dark:bg-[#200E18]"
            >
              {renderSidebarContent('mobile-sidebar-nav-pill')}
            </motion.aside>
          </>
        )}
      </AnimatePresence>

      {/* Main Content */}
      <main className="relative min-w-0 flex-1 overflow-x-hidden px-4 py-6 sm:px-6 lg:px-8">
        {!(activeTab === 'dashboard' && selectedStudentId === null) && (
          <div
            aria-hidden="true"
            className="pointer-events-none fixed inset-x-0 top-[57px] bottom-0 z-0 overflow-hidden px-4 py-6 sm:px-6 md:left-[238px] md:top-0 lg:left-[252px] lg:px-8"
          >
            <MalishaEduHero backdropMode />
          </div>
        )}

        <div
          className={`relative z-10 mx-auto w-full ${
            activeTab === 'dashboard' && selectedStudentId === null
              ? 'max-w-none'
              : 'max-w-6xl'
          }`}
        >
          <AnimatePresence mode="wait">
            <motion.div
              key={`${activeTab}-${selectedStudentId ?? 'list'}`}
              initial={{ opacity: 0, x: -64 }}
              animate={{
                opacity: 1,
                x: 0,
                transition: { duration: 0.62, ease: [0.22, 1, 0.36, 1] },
              }}
              exit={{
                opacity: 0,
                x: 36,
                transition: { duration: 0.22 },
              }}
            >
              {selectedStudentId !== null ? (
                <StudentDetailPage
                  studentId={selectedStudentId}
                  onBack={() => {
                    setSelectedStudentId(null);
                    setActiveTab('students');
                  }}
                  onNotify={notify}
                />
              ) : activeTab === 'dashboard' ? (
                <DashboardPage
                  onPrevious={() => handleSelectNav(prevNavItem.id)}
                  onNext={() => handleSelectNav(nextNavItem.id)}
                  previousLabel={prevNavItem.label}
                  nextLabel={nextNavItem.label}
                />
              ) : activeTab === 'scan' ? (
                <ScanDocumentsPage
                  onSavedStudent={(id) => {
                    setSelectedStudentId(id);
                    setActiveTab('students');
                  }}
                  onNotify={notify}
                />
              ) : activeTab === 'students' ? (
                <StudentsPage
                  onSelectStudent={(id) => setSelectedStudentId(id)}
                  onStartScan={() => {
                    setSelectedStudentId(null);
                    setActiveTab('scan');
                  }}
                  onNotify={notify}
                />
              ) : activeTab === 'offline-forms' ? (
                <OfflineFormPage onNotify={notify} />
              ) : activeTab === 'file-rename-guet' ? (
                <FileRenameGuetPage onNotify={notify} />
              ) : (
                <AdminSettingsPage
                  onNotify={notify}
                  onConfigSaved={(cfg) =>
                    setCrmBrand({
                      agencyName: cfg.agencyName,
                      agencySubtitle: cfg.agencySubtitle,
                    })
                  }
                />
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </main>

      <UniversityVaultModal
        open={vaultOpen}
        onClose={() => setVaultOpen(false)}
        onNotify={notify}
      />

      {/* Toast Stack */}
      <div className="fixed bottom-4 right-4 z-50 space-y-2">
        <AnimatePresence>
          {toasts.map((t) => (
            <motion.div
              key={t.id}
              initial={{ opacity: 0, y: 14, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 10, scale: 0.96 }}
              className={`rounded-xl border-2 px-4 py-3 text-xs font-semibold shadow-[3px_3px_0_#141414] ${
                t.tone === 'success'
                  ? 'border-[#141414] bg-[#EFE94E] text-[#141414]'
                  : t.tone === 'error'
                  ? 'border-[#141414] bg-red-600 text-white'
                  : 'border-[#141414] bg-white text-[#141414]'
              }`}
            >
              {t.text}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <AuthProvider>
        <AuthenticatedAppShell />
      </AuthProvider>
    </MotionConfig>
  );
}
