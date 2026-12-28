import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { LogOut, Menu, Moon, Shield, Sun, X } from 'lucide-react';
import { AuthProvider, useAuth } from './lib/authContext';
import { REQUIRE_LOGIN } from './lib/authConfig';
import { DashboardPage } from './components/DashboardPage';
import { ScanDocumentsPage } from './components/ScanDocumentsPage';
import { StudentsPage } from './components/StudentsPage';
import { StudentDetailPage } from './components/StudentDetailPage';
import { AdminSettingsPage } from './components/AdminSettingsPage';
import { OfflineFormPage } from './components/OfflineFormPage';
import { FileRenameGuetPage } from './components/FileRenameGuetPage';
import { WorkPortfolioPage } from './components/WorkPortfolioPage';
import { UniversityVaultModal } from './components/UniversityVaultModal';
import {
  HeaderNavSwitcher,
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
  const [visitedTabs, setVisitedTabs] = useState<Set<WorkspaceNavTab>>(
    () => new Set<WorkspaceNavTab>(['dashboard'])
  );
  const [navOriginY, setNavOriginY] = useState<number>(18);
  const [selectedStudentId, setSelectedStudentId] = useState<number | null>(null);
  const [darkMode, setDarkMode] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [vaultOpen, setVaultOpen] = useState(false);
  const [offlineFormsRefreshKey, setOfflineFormsRefreshKey] = useState(0);
  const mainRevealRef = useRef<HTMLDivElement | null>(null);
  const hasMountedRevealRef = useRef(false);
  const [crmBrand, setCrmBrand] = useState({
    agencyName: DEFAULT_CRM_CONTROL_CONFIG.agencyName,
    agencySubtitle: DEFAULT_CRM_CONTROL_CONFIG.agencySubtitle,
    heroTheme: DEFAULT_CRM_CONTROL_CONFIG.heroTheme,
    heroBloodDripEnabled: DEFAULT_CRM_CONTROL_CONFIG.heroBloodDripEnabled,
    heroClickRippleEnabled: DEFAULT_CRM_CONTROL_CONFIG.heroClickRippleEnabled,
    heroHighlightScrollEnabled: DEFAULT_CRM_CONTROL_CONFIG.heroHighlightScrollEnabled,
    heroFlagCountries: DEFAULT_CRM_CONTROL_CONFIG.heroFlagCountries,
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
            heroTheme: res.config.heroTheme,
            heroBloodDripEnabled: Boolean(res.config.heroBloodDripEnabled),
            heroClickRippleEnabled:
              typeof res.config.heroClickRippleEnabled === 'boolean'
                ? res.config.heroClickRippleEnabled
                : true,
            heroHighlightScrollEnabled:
              typeof res.config.heroHighlightScrollEnabled === 'boolean'
                ? res.config.heroHighlightScrollEnabled
                : true,
            heroFlagCountries: res.config.heroFlagCountries,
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
          heroTheme: detail.heroTheme,
          heroBloodDripEnabled: Boolean(detail.heroBloodDripEnabled),
          heroClickRippleEnabled:
            typeof detail.heroClickRippleEnabled === 'boolean'
              ? detail.heroClickRippleEnabled
              : true,
          heroHighlightScrollEnabled:
            typeof detail.heroHighlightScrollEnabled === 'boolean'
              ? detail.heroHighlightScrollEnabled
              : true,
          heroFlagCountries: detail.heroFlagCountries,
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

  const handlePrefetchNav = useCallback((tab: WorkspaceNavTab) => {
    setVisitedTabs((prev) => {
      if (prev.has(tab)) return prev;
      const next = new Set(prev);
      next.add(tab);
      return next;
    });
  }, []);

  useEffect(() => {
    if (!staffUser) return;
    const t1 = window.setTimeout(() => {
      setVisitedTabs((prev) => {
        if (prev.has('students') && prev.has('scan')) return prev;
        const next = new Set(prev);
        next.add('students');
        next.add('scan');
        return next;
      });
    }, 260);
    const t2 = window.setTimeout(() => {
      setVisitedTabs((prev) => {
        if (
          prev.has('offline-forms') &&
          prev.has('file-rename-guet') &&
          prev.has('portfolio') &&
          prev.has('settings')
        ) {
          return prev;
        }
        const next = new Set(prev);
        next.add('offline-forms');
        next.add('file-rename-guet');
        next.add('portfolio');
        next.add('settings');
        return next;
      });
    }, 700);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [staffUser]);

  useEffect(() => {
    if (!hasMountedRevealRef.current) {
      hasMountedRevealRef.current = true;
      return;
    }
    const el = mainRevealRef.current;
    if (!el || typeof el.animate !== 'function') return;
    if (
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }
    el.getAnimations().forEach((anim) => anim.cancel());
    el.animate(
      [
        { opacity: 0.92, transform: 'translate3d(-8px, 0, 0) scale(0.99)' },
        { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
      ],
      {
        duration: 110,
        easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
      }
    );
  }, [activeTab, selectedStudentId]);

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
          <div className="neu-pill mx-auto flex h-16 w-28 items-center justify-center overflow-hidden rounded-2xl bg-white p-2 dark:bg-white/95">
            <img
              src="/assets/aistudio/logo_0cf141de.png"
              alt="MalishaEdu Logo"
              className="h-full w-full animate-pulse object-contain"
            />
          </div>
          <p className="font-serif-display text-lg font-semibold text-[#1E293B] dark:text-[#FFF0F6]">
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
          initial={{ opacity: 0, y: 12, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          className="neu-card w-full max-w-md rounded-3xl p-8 text-center"
        >
          <div className="neu-pill mx-auto flex h-20 w-36 items-center justify-center overflow-hidden rounded-2xl bg-white p-2.5 dark:bg-white/95">
            <img
              src="/assets/aistudio/logo_0cf141de.png"
              alt="MalishaEdu Logo"
              className="h-full w-full object-contain"
            />
          </div>

          <p className="mt-4 text-[11px] font-bold uppercase tracking-[0.22em] text-[#475569] dark:text-[#E3AFC6]">
            {crmBrand.agencySubtitle}
          </p>
          <h1 className="font-serif-display mt-1 text-2xl font-bold tracking-tight text-[#1E293B] dark:text-[#FFF0F6]">
            SIGN IN
          </h1>

          <p className="neu-inset mt-5 rounded-2xl px-4 py-3 text-xs leading-relaxed text-[#475569] dark:text-[#E3AFC6]">
            Sign in with your agency staff account to scan student files in parallel, verify Scholaro durations, and manage encrypted university portal credentials.
          </p>

          {authError && (
            <div className="mt-4 rounded-2xl border border-red-200 bg-red-50/85 p-3 text-xs text-red-900 dark:border-red-500/40 dark:bg-red-950/30 dark:text-red-200">
              {authError}
            </div>
          )}

          <button
            type="button"
            onClick={signInWithGoogle}
            className="neu-pill mt-6 flex w-full cursor-pointer items-center justify-center gap-2.5 rounded-full px-6 py-3.5 text-sm font-bold text-[#2563EB] hover:-translate-y-0.5 dark:text-[#EFE94E]"
          >
            <Shield className="h-4 w-4" />
            <span>Sign in with Google Staff Account</span>
          </button>
        </motion.div>
      </div>
    );
  }

  const handleSelectNav = (
    tab: WorkspaceNavTab,
    anchorRect?: { top: number; height: number; left: number; width: number }
  ) => {
    if (anchorRect && typeof window !== 'undefined' && window.innerHeight > 0) {
      const centerRatio = ((anchorRect.top + anchorRect.height / 2) / window.innerHeight) * 100;
      setNavOriginY(Math.max(8, Math.min(88, Math.round(centerRatio))));
    }
    handlePrefetchNav(tab);
    setSelectedStudentId(null);
    setActiveTab(tab);
    setMobileMenuOpen(false);
  };

  const renderSidebarContent = (pillId: string) => (
    <div className="flex h-full flex-col justify-between">
      {/* Top Brand + Workspace Nav */}
      <div>
        <div
          className="flex items-center justify-between gap-2 border-b border-slate-200/80 bg-white px-3.5 py-3.5 select-none dark:border-[#FF8EB4]/20 dark:bg-[#2A1421]"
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
              className="neu-pill flex h-11 w-[68px] shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-xl bg-white p-1 dark:bg-white/95"
            >
              <img
                src="/assets/aistudio/logo_0cf141de.png"
                alt="MalishaEdu Logo"
                className="h-full w-full object-contain"
              />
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
            onPrefetch={handlePrefetchNav}
            orientation="vertical"
            pillId={pillId}
          />
        </div>
      </div>

      {/* Bottom Workspace Info & Controls */}
      <div className="space-y-2.5 border-t border-slate-200/80 bg-white px-3.5 py-3.5 dark:border-[#FF8EB4]/20 dark:bg-[#23101B]">
        <div className="neu-inset rounded-xl px-3 py-2">
          <p className="truncate text-xs font-bold text-[#1E293B] dark:text-[#FFF0F6]">
            CRM Workspace
          </p>
          <p className="truncate text-[11px] font-semibold text-[#475569] dark:text-[#E3AFC6]">
            {staffUser.role === 'admin' ? 'Admin Staff' : staffUser.displayName || 'Staff Member'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setDarkMode((v) => !v)}
          aria-label="Toggle dark mode"
          title={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
          className="neu-pill flex w-full cursor-pointer items-center justify-center gap-2 rounded-full px-3 py-2 text-xs font-bold whitespace-nowrap text-[#2563EB] hover:-translate-y-0.5 dark:text-[#FFF0F6]"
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
            className="neu-pill flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-full px-3 py-2 text-xs font-semibold whitespace-nowrap text-[#475569] hover:text-red-700 dark:text-[#E3AFC6] dark:hover:text-red-300"
          >
            <LogOut className="h-3.5 w-3.5 shrink-0" />
            <span>Sign out</span>
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen flex-col bg-white text-[#1E293B] transition-colors md:flex-row dark:bg-[#170B12] dark:text-[#FFF0F6]">
      {/* Mobile Compact Header Bar (< md) */}
      <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-slate-200/80 bg-white/95 px-4 py-2.5 shadow-[0_6px_16px_rgba(145,160,185,0.28)] backdrop-blur-md md:hidden dark:border-[#FF8EB4]/40 dark:bg-[#24111C]/95">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="neu-pill flex h-9 w-[54px] shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white p-1 dark:bg-white/95">
            <img
              src="/assets/aistudio/logo_0cf141de.png"
              alt="MalishaEdu Logo"
              className="h-full w-full object-contain"
            />
          </div>
          <span className="font-serif-display truncate text-sm font-bold text-[#1E293B] dark:text-[#FFF0F6]">
            {crmBrand.agencyName}
          </span>
        </div>

        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          aria-label="Open workspace sidebar"
          className="neu-pill flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[#1E293B] dark:text-[#FFF0F6]"
        >
          <Menu className="h-4 w-4" />
        </button>
      </header>

      {/* Desktop Left Sticky Sidebar (>= md) */}
      <aside
        aria-label="Primary Workspace Sidebar"
        className="hidden md:sticky md:top-0 md:z-20 md:flex md:h-screen md:w-[238px] lg:w-[252px] md:shrink-0 md:flex-col md:border-r md:border-slate-200/80 md:bg-white md:shadow-[6px_0_20px_rgba(154,169,194,0.22)] dark:md:border-[#FF8EB4]/25 dark:md:bg-[#200E18]"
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
              className="fixed inset-y-0 left-0 z-50 w-[260px] border-r border-slate-200/80 bg-white shadow-2xl md:hidden dark:border-[#FF8EB4]/35 dark:bg-[#200E18]"
            >
              {renderSidebarContent('mobile-sidebar-nav-pill')}
            </motion.aside>
          </>
        )}
      </AnimatePresence>

      {/* Main Content — Keep-Alive Instant Switching + GPU Origin Reveal */}
      <main className="relative min-w-0 flex-1 overflow-x-hidden bg-white px-4 py-6 sm:px-6 lg:px-8 dark:bg-[#170B12]">
        <div
          className={`relative z-10 mx-auto w-full ${
            (activeTab === 'dashboard' || activeTab === 'students' || activeTab === 'portfolio') &&
            selectedStudentId === null
              ? 'max-w-none'
              : 'max-w-6xl'
          }`}
        >
          <div
            ref={mainRevealRef}
            style={{
              transformOrigin: `0% ${navOriginY}%`,
              willChange: 'transform, opacity',
            }}
          >
            {selectedStudentId !== null && (
              <StudentDetailPage
                key={selectedStudentId}
                studentId={selectedStudentId}
                onBack={() => {
                  setSelectedStudentId(null);
                  setActiveTab('students');
                }}
                onNotify={notify}
              />
            )}

            {visitedTabs.has('dashboard') && (
              <div
                className={
                  selectedStudentId === null && activeTab === 'dashboard'
                    ? 'block'
                    : 'hidden'
                }
              >
                <DashboardPage
                  active={selectedStudentId === null && activeTab === 'dashboard'}
                  heroTheme={crmBrand.heroTheme}
                  heroBloodDripEnabled={crmBrand.heroBloodDripEnabled}
                  heroClickRippleEnabled={crmBrand.heroClickRippleEnabled}
                  heroHighlightScrollEnabled={crmBrand.heroHighlightScrollEnabled}
                  heroFlagCountries={crmBrand.heroFlagCountries}
                  onSelectStudent={(id) => setSelectedStudentId(id)}
                  onNavigateTab={(tab) => handleSelectNav(tab)}
                />
              </div>
            )}

            {visitedTabs.has('scan') && (
              <div
                className={
                  selectedStudentId === null && activeTab === 'scan'
                    ? 'block'
                    : 'hidden'
                }
              >
                <ScanDocumentsPage
                  onSavedStudent={(id) => {
                    window.dispatchEvent(new CustomEvent('crm-students-updated'));
                    setSelectedStudentId(id);
                    setActiveTab('students');
                  }}
                  onNotify={notify}
                />
              </div>
            )}

            {visitedTabs.has('students') && (
              <div
                className={
                  selectedStudentId === null && activeTab === 'students'
                    ? 'block'
                    : 'hidden'
                }
              >
                <StudentsPage
                  onSelectStudent={(id) => setSelectedStudentId(id)}
                  onStartScan={() => {
                    handlePrefetchNav('scan');
                    setSelectedStudentId(null);
                    setActiveTab('scan');
                  }}
                  onNotify={notify}
                />
              </div>
            )}

            {visitedTabs.has('offline-forms') && (
              <div
                className={
                  selectedStudentId === null && activeTab === 'offline-forms'
                    ? 'block'
                    : 'hidden'
                }
              >
                <OfflineFormPage
                  mode="viewer"
                  refreshKey={offlineFormsRefreshKey}
                  onNotify={notify}
                />
              </div>
            )}

            {visitedTabs.has('file-rename-guet') && (
              <div
                className={
                  selectedStudentId === null && activeTab === 'file-rename-guet'
                    ? 'block'
                    : 'hidden'
                }
              >
                <FileRenameGuetPage onNotify={notify} />
              </div>
            )}

            {visitedTabs.has('portfolio') && (
              <div
                className={
                  selectedStudentId === null && activeTab === 'portfolio'
                    ? 'block'
                    : 'hidden'
                }
              >
                <WorkPortfolioPage
                  active={selectedStudentId === null && activeTab === 'portfolio'}
                  onSelectStudent={(id) => setSelectedStudentId(id)}
                  onNotify={notify}
                />
              </div>
            )}

            {visitedTabs.has('settings') && (
              <div
                className={
                  selectedStudentId === null && activeTab === 'settings'
                    ? 'block'
                    : 'hidden'
                }
              >
                <AdminSettingsPage
                  onNotify={notify}
                  onOfflineFormsChanged={() => setOfflineFormsRefreshKey((k) => k + 1)}
                  onConfigSaved={(cfg) =>
                    setCrmBrand({
                      agencyName: cfg.agencyName,
                      agencySubtitle: cfg.agencySubtitle,
                      heroTheme: cfg.heroTheme,
                      heroBloodDripEnabled: Boolean(cfg.heroBloodDripEnabled),
                      heroClickRippleEnabled:
                        typeof cfg.heroClickRippleEnabled === 'boolean'
                          ? cfg.heroClickRippleEnabled
                          : true,
                      heroHighlightScrollEnabled:
                        typeof cfg.heroHighlightScrollEnabled === 'boolean'
                          ? cfg.heroHighlightScrollEnabled
                          : true,
                      heroFlagCountries: cfg.heroFlagCountries,
                    })
                  }
                />
              </div>
            )}
          </div>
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
              className={`rounded-2xl px-4 py-3 text-xs font-semibold ${
                t.tone === 'success'
                  ? 'neu-card text-[#0B1F3A] dark:text-[#EFE94E]'
                  : t.tone === 'error'
                  ? 'border border-red-300 bg-red-600 text-white shadow-lg'
                  : 'neu-card text-[#1E293B] dark:text-[#FFF0F6]'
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
