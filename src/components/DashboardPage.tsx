import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Building2,
  CheckCircle2,
  ClipboardList,
  Clock,
  FileSpreadsheet,
  FileWarning,
  GraduationCap,
  Link2,
  RefreshCw,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import { MalishaEduHero } from './MalishaEduHero';
import { ChinaAdmissionHero } from './ChinaAdmissionHero';
import { useAuth } from '../lib/authContext';
import type {
  DashboardExcelSummary,
  DashboardMetrics,
  DashboardStatusCounts,
  HeroAnimationTheme,
} from '../types/crm';
import type { WorkspaceNavTab } from './HeaderNavSwitcher';

interface DashboardPageProps {
  active?: boolean;
  heroTheme?: HeroAnimationTheme;
  heroFlagCountries?: string[];
  onSelectStudent?: (studentId: number) => void;
  onNavigateTab?: (tab: WorkspaceNavTab) => void;
}

const EMPTY_STATUS_COUNTS: DashboardStatusCounts = {
  Draft: 0,
  Applied: 0,
  Submitted: 0,
  Rejected: 0,
  'Pre admission': 0,
  'Admission letter': 0,
  'Admission+jw': 0,
  Offer: 0,
};

interface StatusSummaryBoxDef {
  id: string;
  label: string;
  accentClass: string;
  dotClass: string;
  getValue: (
    mode: 'crm' | 'excel',
    metrics: DashboardMetrics | null,
    excel: DashboardExcelSummary | null
  ) => number | null;
}

const DASHBOARD_SUMMARY_BOXES: StatusSummaryBoxDef[] = [
  {
    id: 'total',
    label: 'Total Student',
    accentClass: 'text-[#0F172A] dark:text-white',
    dotClass: 'bg-[#7F1D1D] dark:bg-[#FB7185]',
    getValue: (mode, metrics, excel) =>
      mode === 'excel'
        ? excel?.totalStudents ?? null
        : metrics?.totals?.students ?? null,
  },
  {
    id: 'applied',
    label: 'Applied',
    accentClass: 'text-emerald-700 dark:text-emerald-300',
    dotClass: 'bg-emerald-500',
    getValue: (mode, metrics, excel) =>
      mode === 'excel'
        ? excel?.counts.Applied ?? null
        : metrics?.statusCounts?.Applied ?? metrics?.totals?.applied ?? null,
  },
  {
    id: 'submitted',
    label: 'Submitted',
    accentClass: 'text-sky-700 dark:text-sky-300',
    dotClass: 'bg-sky-500',
    getValue: (mode, metrics, excel) =>
      mode === 'excel'
        ? excel?.counts.Submitted ?? null
        : metrics?.statusCounts?.Submitted ?? metrics?.totals?.submitted ?? null,
  },
  {
    id: 'rejected',
    label: 'Rejected',
    accentClass: 'text-rose-700 dark:text-rose-300',
    dotClass: 'bg-rose-500',
    getValue: (mode, metrics, excel) =>
      mode === 'excel'
        ? excel?.counts.Rejected ?? null
        : metrics?.statusCounts?.Rejected ?? metrics?.totals?.rejected ?? null,
  },
  {
    id: 'pre_admission',
    label: 'Pre admission',
    accentClass: 'text-violet-700 dark:text-violet-300',
    dotClass: 'bg-violet-500',
    getValue: (mode, metrics, excel) =>
      mode === 'excel'
        ? excel?.counts['Pre admission'] ?? null
        : metrics?.statusCounts?.['Pre admission'] ?? metrics?.totals?.preAdmission ?? null,
  },
  {
    id: 'admission_letter',
    label: 'Admission letter',
    accentClass: 'text-indigo-700 dark:text-indigo-300',
    dotClass: 'bg-indigo-500',
    getValue: (mode, metrics, excel) =>
      mode === 'excel'
        ? excel?.counts['Admission letter'] ?? null
        : metrics?.statusCounts?.['Admission letter'] ?? metrics?.totals?.admissionLetter ?? null,
  },
  {
    id: 'admission_jw',
    label: 'Admission+jw',
    accentClass: 'text-teal-700 dark:text-teal-300',
    dotClass: 'bg-teal-500',
    getValue: (mode, metrics, excel) =>
      mode === 'excel'
        ? excel?.counts['Admission+jw'] ?? null
        : metrics?.statusCounts?.['Admission+jw'] ?? metrics?.totals?.admissionJw ?? null,
  },
];

export function DashboardPage({
  active = true,
  heroTheme,
  heroFlagCountries,
  onSelectStudent,
  onNavigateTab,
}: DashboardPageProps) {
  const { apiFetch } = useAuth();
  const [metrics, setMetrics] = useState<DashboardMetrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [sourceMode, setSourceMode] = useState<'crm' | 'excel'>('crm');
  const [excelUploading, setExcelUploading] = useState(false);
  const [excelClearing, setExcelClearing] = useState(false);
  const [excelError, setExcelError] = useState<string | null>(null);
  const [excelLinkUrl, setExcelLinkUrl] = useState('');
  const [excelLinkLoading, setExcelLinkLoading] = useState(false);
  const excelInputRef = useRef<HTMLInputElement | null>(null);

  const loadMetrics = useCallback(async () => {
    try {
      const data = await apiFetch<DashboardMetrics>('/api/dashboard');
      setMetrics(data);
      if (!data.excelSummary) {
        setSourceMode('crm');
      } else if (data.excelSummary.sourceUrl) {
        setExcelLinkUrl((prev) => prev || data.excelSummary?.sourceUrl || '');
      }
    } catch {
      // Keep previous metrics silently if background refresh fails
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    if (active) {
      void loadMetrics();
    }
  }, [active, loadMetrics]);

  useEffect(() => {
    const onUpdated = () => {
      void loadMetrics();
    };
    window.addEventListener('crm-students-updated', onUpdated);
    return () => window.removeEventListener('crm-students-updated', onUpdated);
  }, [loadMetrics]);

  const applyExcelSummaryUpdate = (summary: DashboardExcelSummary) => {
    setMetrics((prev) =>
      prev
        ? { ...prev, excelSummary: summary }
        : {
            totals: { students: 0, applications: 0, offers: 0, documents: 0 },
            statusCounts: { ...EMPTY_STATUS_COUNTS },
            excelSummary: summary,
            studentsPerUniversity: [],
            applicationsByStatus: [],
            documentsPerDay: [],
            studentPassportSlips: [],
            recentAuditLogs: [],
          }
    );
    if (summary.sourceUrl) {
      setExcelLinkUrl(summary.sourceUrl);
    }
    setSourceMode('excel');
  };

  const handleExcelFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setExcelError(null);
    setExcelUploading(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await apiFetch<{ ok: boolean; excelSummary: DashboardExcelSummary }>(
        '/api/dashboard/excel-summary',
        {
          method: 'POST',
          body: formData,
        }
      );
      applyExcelSummaryUpdate(res.excelSummary);
    } catch (err) {
      setExcelError(err instanceof Error ? err.message : 'Failed to parse Excel sheet.');
    } finally {
      setExcelUploading(false);
    }
  };

  const handleLoadExcelLink = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const targetUrl = excelLinkUrl.trim();
    if (!targetUrl) {
      setExcelError('Please paste a WeCom, Excel, or Google Sheet link first.');
      return;
    }
    setExcelError(null);
    setExcelLinkLoading(true);
    try {
      const res = await apiFetch<{ ok: boolean; excelSummary: DashboardExcelSummary }>(
        '/api/dashboard/excel-link',
        {
          method: 'POST',
          body: JSON.stringify({ url: targetUrl }),
        }
      );
      applyExcelSummaryUpdate(res.excelSummary);
    } catch (err) {
      setExcelError(err instanceof Error ? err.message : 'Could not load counts from this link.');
    } finally {
      setExcelLinkLoading(false);
    }
  };

  const handleSyncLinkedExcel = async () => {
    setExcelError(null);
    setExcelLinkLoading(true);
    try {
      const res = await apiFetch<{ ok: boolean; excelSummary: DashboardExcelSummary }>(
        '/api/dashboard/excel-sync',
        { method: 'POST' }
      );
      applyExcelSummaryUpdate(res.excelSummary);
    } catch (err) {
      setExcelError(err instanceof Error ? err.message : 'Failed to sync from Excel link.');
    } finally {
      setExcelLinkLoading(false);
    }
  };

  const handleClearExcel = async () => {
    setExcelError(null);
    setExcelClearing(true);
    try {
      await apiFetch('/api/dashboard/excel-summary', { method: 'DELETE' });
      setMetrics((prev) => (prev ? { ...prev, excelSummary: null } : prev));
      setExcelLinkUrl('');
      setSourceMode('crm');
    } catch (err) {
      setExcelError(err instanceof Error ? err.message : 'Failed to clear Excel summary.');
    } finally {
      setExcelClearing(false);
    }
  };

  const totals = metrics?.totals;
  const excelSummary = metrics?.excelSummary ?? null;
  const effectiveSource: 'crm' | 'excel' =
    sourceMode === 'excel' && excelSummary ? 'excel' : 'crm';
  const expiringAlerts = metrics?.expiringAlerts || [];
  const incompletePortfolios = metrics?.incompletePortfolios || [];
  const statusRows = metrics?.applicationsByStatus || [];
  const universityRows = metrics?.studentsPerUniversity || [];
  const recentLogs = (metrics?.recentAuditLogs || []).slice(0, 6);
  const totalApps = Math.max(1, totals?.applications || 1);
  const maxUniCount = Math.max(1, ...universityRows.map((u) => u.count));

  if (heroTheme === 'china_admission') {
    return (
      <div className="space-y-4 pb-6">
        <ChinaAdmissionHero active={active} />

        <section
          aria-label="Student Status Breakdown"
          className="w-full rounded-2xl border border-slate-200/90 bg-white p-4 shadow-sm dark:border-white/12 dark:bg-[#1a1e2a]"
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1 dark:border-white/15 dark:bg-[#12141c]">
                <button
                  type="button"
                  onClick={() => setSourceMode('crm')}
                  className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                    effectiveSource === 'crm'
                      ? 'bg-gradient-to-r from-[#7F1D1D] to-[#991B1B] text-white shadow-sm'
                      : 'text-[#475569] hover:text-[#7F1D1D] dark:text-[#cbd5e1] dark:hover:text-white'
                  }`}
                >
                  CRM Live
                </button>
                <button
                  type="button"
                  disabled={!excelSummary}
                  onClick={() => {
                    if (excelSummary) setSourceMode('excel');
                  }}
                  title={
                    excelSummary
                      ? `Show counts from ${excelSummary.fileName}`
                      : 'Upload an .xlsx or .csv file first'
                  }
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                    !excelSummary
                      ? 'cursor-not-allowed text-slate-400 opacity-55 dark:text-slate-500'
                      : effectiveSource === 'excel'
                      ? 'cursor-pointer bg-gradient-to-r from-[#7F1D1D] to-[#991B1B] text-white shadow-sm'
                      : 'cursor-pointer text-[#475569] hover:text-[#7F1D1D] dark:text-[#cbd5e1] dark:hover:text-white'
                  }`}
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  <span>Excel Sheet</span>
                </button>
              </div>

              {effectiveSource === 'excel' && excelSummary && (
                <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-[#64748B] dark:text-[#9aa1b5]">
                  <span>
                    {excelSummary.fileName} · {excelSummary.sheetName}
                    {excelSummary.matchedColumn
                      ? ` · Column: ${excelSummary.matchedColumn}`
                      : ''}
                  </span>
                  {excelSummary.sourceUrl && (
                    <button
                      type="button"
                      disabled={excelLinkLoading}
                      onClick={() => void handleSyncLinkedExcel()}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-bold text-[#7F1D1D] transition hover:border-[#7F1D1D]/40 hover:bg-[#FFF5F5] disabled:opacity-60 dark:border-white/15 dark:bg-[#12141c] dark:text-[#FDA4AF]"
                    >
                      <RefreshCw
                        className={`h-3 w-3 ${excelLinkLoading ? 'animate-spin' : ''}`}
                      />
                      <span>Sync Link</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <form
                onSubmit={(e) => void handleLoadExcelLink(e)}
                className="flex items-center gap-1.5"
              >
                <div className="relative flex items-center">
                  <Link2 className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[#64748B] dark:text-[#9aa1b5]" />
                  <input
                    type="url"
                    value={excelLinkUrl}
                    onChange={(e) => setExcelLinkUrl(e.target.value)}
                    placeholder="Paste WeCom / Excel link..."
                    aria-label="WeCom or Excel spreadsheet URL"
                    className="w-48 rounded-xl border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-2.5 text-xs text-[#0F172A] placeholder:text-slate-400 focus:border-[#7F1D1D]/50 focus:bg-white focus:outline-none sm:w-64 dark:border-white/15 dark:bg-[#12141c] dark:text-white dark:placeholder:text-slate-500"
                  />
                </div>
                <button
                  type="submit"
                  disabled={excelLinkLoading || !excelLinkUrl.trim()}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-[#7F1D1D]/30 bg-[#FFF5F5] px-3 py-1.5 text-xs font-bold text-[#7F1D1D] transition hover:bg-[#7F1D1D] hover:text-white disabled:cursor-not-allowed disabled:opacity-50 dark:border-[#FDA4AF]/30 dark:bg-[#2A1421] dark:text-[#FDA4AF] dark:hover:bg-[#9F1239] dark:hover:text-white"
                >
                  <span>{excelLinkLoading ? 'Syncing...' : 'Load Link'}</span>
                </button>
              </form>

              <input
                ref={excelInputRef}
                type="file"
                accept=".xlsx,.csv"
                onChange={handleExcelFileSelect}
                className="hidden"
              />
              <button
                type="button"
                disabled={excelUploading}
                onClick={() => excelInputRef.current?.click()}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7F1D1D] to-[#991B1B] px-3.5 py-1.5 text-xs font-bold text-white shadow-sm transition hover:opacity-95 disabled:opacity-60"
              >
                <Upload className={`h-3.5 w-3.5 ${excelUploading ? 'animate-pulse' : ''}`} />
                <span>{excelUploading ? 'Reading Excel...' : 'Upload Excel'}</span>
              </button>

              {excelSummary && (
                <button
                  type="button"
                  disabled={excelClearing}
                  onClick={() => void handleClearExcel()}
                  title="Clear uploaded Excel counts"
                  className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-[#64748B] transition hover:border-red-300 hover:text-red-700 disabled:opacity-60 dark:border-white/15 dark:bg-[#12141c] dark:text-[#cbd5e1] dark:hover:border-red-400/40 dark:hover:text-red-300"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Clear</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => void loadMetrics()}
                title="Refresh counts"
                className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-[#475569] transition hover:border-[#7F1D1D]/40 hover:text-[#7F1D1D] dark:border-white/15 dark:bg-[#12141c] dark:text-[#cbd5e1] dark:hover:border-white/35 dark:hover:text-white"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {excelError && (
            <div className="mb-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700 dark:border-red-500/30 dark:bg-red-950/40 dark:text-red-300">
              {excelError}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
            {DASHBOARD_SUMMARY_BOXES.map((box) => {
              const rawCount = box.getValue(effectiveSource, metrics, excelSummary);
              const displayValue = rawCount === null ? '—' : rawCount.toLocaleString();
              const clickable = effectiveSource === 'crm' && Boolean(onNavigateTab);

              return (
                <button
                  key={box.id}
                  type="button"
                  onClick={() => {
                    if (clickable) onNavigateTab?.('students');
                  }}
                  className={`crm-hover-card rounded-2xl border border-slate-200/90 bg-slate-50/70 px-4 py-3.5 text-left dark:border-white/10 dark:bg-[#12141c] ${
                    clickable ? 'cursor-pointer' : 'cursor-default'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[11px] font-bold uppercase tracking-wide text-[#64748B] dark:text-[#9aa1b5]">
                      {box.label}
                    </span>
                    <span className={`h-2 w-2 shrink-0 rounded-full ${box.dotClass}`} />
                  </div>
                  <p
                    className={`mt-2 text-2xl font-extrabold tracking-tight tabular-nums ${box.accentClass}`}
                  >
                    {displayValue}
                  </p>
                </button>
              );
            })}
          </div>

          {effectiveSource === 'excel' &&
            excelSummary &&
            excelSummary.unmappedStatuses.length > 0 && (
              <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2.5 text-[11px] text-[#64748B] dark:border-white/10 dark:text-[#9aa1b5]">
                <span className="font-semibold">Other Excel statuses:</span>
                {excelSummary.unmappedStatuses.slice(0, 8).map((item) => (
                  <span
                    key={item.label}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-0.5 font-medium tabular-nums dark:border-white/12 dark:bg-[#12141c]"
                  >
                    {item.label}: {item.count}
                  </span>
                ))}
              </div>
            )}
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-8 pb-8">
      <MalishaEduHero
        active={active}
        heroTheme={heroTheme}
        heroFlagCountries={heroFlagCountries}
      />

      {/* Admissions Command Center */}
      <section aria-label="Admissions Command Center" className="mx-auto max-w-6xl space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#7F1D1D] dark:text-[#FDA4AF]">
              Admissions Command Center
            </p>
            <h2 className="font-serif-display text-xl font-bold tracking-tight text-[#1E293B] dark:text-[#FFF0F6]">
              Live Pipeline, Expiry Alerts &amp; Portfolio Readiness
            </h2>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadMetrics()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-[#475569] transition hover:border-[#7F1D1D]/40 hover:text-[#7F1D1D] dark:border-white/15 dark:bg-[#23101B] dark:text-[#E3AFC6] dark:hover:border-[#FDA4AF]/40 dark:hover:text-white"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
            {onNavigateTab && (
              <button
                type="button"
                onClick={() => onNavigateTab('scan')}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7F1D1D] to-[#991B1B] px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:opacity-95"
              >
                <span>New Scan</span>
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* 4 Single-Elevation KPI Cards */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <button
            type="button"
            onClick={() => onNavigateTab?.('students')}
            className="group cursor-pointer rounded-2xl border border-slate-200/90 bg-white p-5 text-left transition-all duration-150 ease-out hover:-translate-y-1 hover:border-[#7F1D1D]/40 hover:bg-[#FFF7F7] hover:shadow-[0_12px_24px_rgba(127,29,29,0.10)] dark:border-white/12 dark:bg-[#23101B] dark:hover:border-[#FDA4AF]/45 dark:hover:bg-[#311626]"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#64748B] dark:text-[#E3AFC6]">
                Active Portfolios
              </span>
              <Users className="h-4 w-4 text-[#7F1D1D] dark:text-[#FDA4AF]" />
            </div>
            <p className="mt-2 text-3xl font-bold tracking-tight text-[#0F172A] tabular-nums dark:text-white">
              {totals ? totals.students : '—'}
            </p>
            <p className="mt-1.5 text-xs text-[#64748B] tabular-nums dark:text-[#D59EB7]">
              {totals?.trashStudentsCount ? `${totals.trashStudentsCount} in 30d Trash` : 'All portfolios synced'}
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigateTab?.('students')}
            className="group cursor-pointer rounded-2xl border border-slate-200/90 bg-white p-5 text-left transition-all duration-150 ease-out hover:-translate-y-1 hover:border-[#7F1D1D]/40 hover:bg-[#FFF7F7] hover:shadow-[0_12px_24px_rgba(127,29,29,0.10)] dark:border-white/12 dark:bg-[#23101B] dark:hover:border-[#FDA4AF]/45 dark:hover:bg-[#311626]"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#64748B] dark:text-[#E3AFC6]">
                Applications &amp; Offers
              </span>
              <GraduationCap className="h-4 w-4 text-[#0F766E] dark:text-[#5EEAD4]" />
            </div>
            <p className="mt-2 text-3xl font-bold tracking-tight text-[#0F172A] tabular-nums dark:text-white">
              {totals ? `${totals.offers} / ${totals.applications}` : '—'}
            </p>
            <p className="mt-1.5 text-xs text-[#64748B] tabular-nums dark:text-[#D59EB7]">
              {totals ? `${totals.drafts ?? 0} Draft · ${totals.applied ?? 0} Applied` : 'Loading pipeline'}
            </p>
          </button>

          <div className="rounded-2xl border border-slate-200/90 bg-white p-5 text-left dark:border-white/12 dark:bg-[#23101B]">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#64748B] dark:text-[#E3AFC6]">
                Expiry &amp; Renewal Alerts
              </span>
              <AlertTriangle
                className={`h-4 w-4 ${
                  (totals?.expiringAlertsCount || 0) > 0
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-emerald-600 dark:text-emerald-400'
                }`}
              />
            </div>
            <p className="mt-2 text-3xl font-bold tracking-tight text-[#0F172A] tabular-nums dark:text-white">
              {totals ? totals.expiringAlertsCount ?? 0 : '—'}
            </p>
            <p className="mt-1.5 text-xs text-[#64748B] dark:text-[#D59EB7]">
              Passport, Medical &amp; Non-Criminal (&le;90d)
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200/90 bg-white p-5 text-left dark:border-white/12 dark:bg-[#23101B]">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#64748B] dark:text-[#E3AFC6]">
                Incomplete Portfolios
              </span>
              <FileWarning
                className={`h-4 w-4 ${
                  (totals?.incompleteCount || 0) > 0
                    ? 'text-[#991B1B] dark:text-[#FDA4AF]'
                    : 'text-emerald-600 dark:text-emerald-400'
                }`}
              />
            </div>
            <p className="mt-2 text-3xl font-bold tracking-tight text-[#0F172A] tabular-nums dark:text-white">
              {totals ? totals.incompleteCount ?? 0 : '—'}
            </p>
            <p className="mt-1.5 text-xs text-[#64748B] dark:text-[#D59EB7]">
              Missing key application or parent info
            </p>
          </div>
        </div>

        {/* Action Queues: Expiring Alerts + Incomplete Portfolios */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {/* Expiry Alerts Watchlist */}
          <div className="rounded-2xl border border-slate-200/90 bg-white p-5 dark:border-white/12 dark:bg-[#23101B]">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-white/10">
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
                  Expiring &amp; Expired Documents
                </h3>
              </div>
              <span className="text-xs font-semibold text-[#64748B] tabular-nums dark:text-[#E3AFC6]">
                {expiringAlerts.length} alert{expiringAlerts.length === 1 ? '' : 's'}
              </span>
            </div>

            {expiringAlerts.length === 0 ? (
              <div className="flex items-center gap-2.5 py-8 text-xs text-[#64748B] dark:text-[#D59EB7]">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span>All student passports, medicals, and non-criminal reports are currently valid.</span>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-white/8 max-h-[320px] overflow-y-auto pr-1">
                {expiringAlerts.map((item, idx) => (
                  <button
                    key={`${item.studentId}-${item.docLabel}-${idx}`}
                    type="button"
                    onClick={() => onSelectStudent?.(item.studentId)}
                    className="flex w-full cursor-pointer items-center justify-between gap-3 py-3 text-left transition hover:bg-slate-50/80 dark:hover:bg-white/5 rounded-lg px-2 -mx-2"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-bold text-[#0F172A] dark:text-white">
                        {item.fullName}
                      </p>
                      <p className="mt-0.5 truncate text-[11px] text-[#64748B] dark:text-[#D59EB7]">
                        {item.docLabel} · {item.passportNumber || 'No Passport'} · {item.universityName}
                      </p>
                    </div>
                    <div className="shrink-0 text-right tabular-nums">
                      <p
                        className={`text-xs font-bold ${
                          item.status === 'expired'
                            ? 'text-red-700 dark:text-red-300'
                            : 'text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {item.daysRemaining !== null
                          ? item.daysRemaining <= 0
                            ? `Expired ${Math.abs(item.daysRemaining)}d ago`
                            : `${item.daysRemaining}d left`
                          : 'Needs Update'}
                      </p>
                      <p className="text-[11px] text-[#64748B] dark:text-[#D59EB7]">
                        {item.expiryDate || 'No date'}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Incomplete Portfolios Watchlist */}
          <div className="rounded-2xl border border-slate-200/90 bg-white p-5 dark:border-white/12 dark:bg-[#23101B]">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-white/10">
              <div className="flex items-center gap-2">
                <ClipboardList className="h-4 w-4 text-[#7F1D1D] dark:text-[#FDA4AF]" />
                <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
                  Incomplete Portfolios Watchlist
                </h3>
              </div>
              <span className="text-xs font-semibold text-[#64748B] tabular-nums dark:text-[#E3AFC6]">
                {incompletePortfolios.length} student{incompletePortfolios.length === 1 ? '' : 's'}
              </span>
            </div>

            {incompletePortfolios.length === 0 ? (
              <div className="flex items-center gap-2.5 py-8 text-xs text-[#64748B] dark:text-[#D59EB7]">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span>Every active portfolio has complete identity, parent, contact, and school info.</span>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-white/8 max-h-[320px] overflow-y-auto pr-1">
                {incompletePortfolios.map((item) => (
                  <button
                    key={item.studentId}
                    type="button"
                    onClick={() => onSelectStudent?.(item.studentId)}
                    className="flex w-full cursor-pointer items-center justify-between gap-3 py-3 text-left transition hover:bg-slate-50/80 dark:hover:bg-white/5 rounded-lg px-2 -mx-2"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-bold text-[#0F172A] dark:text-white">
                        {item.fullName}
                      </p>
                      <p className="mt-0.5 truncate text-[11px] text-[#64748B] dark:text-[#D59EB7]">
                        Missing: {item.missingLabels.slice(0, 4).join(' · ')}
                        {item.missingLabels.length > 4
                          ? ` +${item.missingLabels.length - 4} more`
                          : ''}
                      </p>
                    </div>
                    <div className="shrink-0 text-right tabular-nums">
                      <span className="text-xs font-bold text-[#7F1D1D] dark:text-[#FDA4AF]">
                        {item.missingCount} missing
                      </span>
                      <p className="max-w-[140px] truncate text-[11px] text-[#64748B] dark:text-[#D59EB7]">
                        {item.universityName}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Bottom Row: University Pipeline & Recent Activity */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div className="rounded-2xl border border-slate-200/90 bg-white p-5 dark:border-white/12 dark:bg-[#23101B]">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-white/10">
              <div className="flex items-center gap-2">
                <Building2 className="h-4 w-4 text-[#7F1D1D] dark:text-[#FDA4AF]" />
                <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
                  University &amp; Status Pipeline
                </h3>
              </div>
              <span className="text-xs text-[#64748B] tabular-nums dark:text-[#D59EB7]">
                {statusRows.map((s) => `${s.status}: ${s.count}`).join(' · ')}
              </span>
            </div>

            <div className="mt-4 space-y-3">
              {universityRows.length === 0 ? (
                <p className="py-4 text-xs text-[#64748B] dark:text-[#D59EB7]">
                  No university applications recorded yet.
                </p>
              ) : (
                universityRows.map((u) => {
                  const pct = Math.max(8, Math.round((u.count / maxUniCount) * 100));
                  return (
                    <div key={u.university} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="truncate font-semibold text-[#1E293B] dark:text-[#FFF0F6]">
                          {u.university}
                        </span>
                        <span className="ml-2 shrink-0 font-bold text-[#475569] tabular-nums dark:text-[#E3AFC6]">
                          {u.count}
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-white/10">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-[#7F1D1D] to-[#B91C1C] dark:from-[#9F1239] dark:to-[#FB7185]"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })
              )}

              {totals && totals.applications > 0 && (
                <div className="pt-2 border-t border-slate-100 dark:border-white/10">
                  <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-white/10">
                    {statusRows.map((sr) => {
                      const widthPct = (sr.count / totalApps) * 100;
                      if (widthPct <= 0) return null;
                      const barColor =
                        sr.status === 'Offer'
                          ? 'bg-emerald-600'
                          : sr.status === 'Applied'
                          ? 'bg-amber-500'
                          : sr.status === 'Rejected'
                          ? 'bg-red-500'
                          : 'bg-slate-400';
                      return (
                        <div
                          key={sr.status}
                          title={`${sr.status}: ${sr.count}`}
                          className={barColor}
                          style={{ width: `${widthPct}%` }}
                        />
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200/90 bg-white p-5 dark:border-white/12 dark:bg-[#23101B]">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-white/10">
              <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
                Recent Admissions Activity
              </h3>
              <span className="text-xs text-[#64748B] dark:text-[#D59EB7]">Latest actions</span>
            </div>

            {recentLogs.length === 0 ? (
              <p className="py-6 text-xs text-[#64748B] dark:text-[#D59EB7]">
                No recent audit activity yet.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-white/8">
                {recentLogs.map((log) => (
                  <div key={log.id} className="flex items-start justify-between gap-3 py-2.5">
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-[#1E293B] dark:text-[#FFF0F6]">
                        {log.details || log.action}
                      </p>
                      <p className="mt-0.5 truncate text-[11px] text-[#64748B] dark:text-[#D59EB7]">
                        {log.actorEmail} · {log.action.replace(/_/g, ' ')}
                      </p>
                    </div>
                    <span className="shrink-0 text-[11px] text-[#64748B] tabular-nums dark:text-[#D59EB7]">
                      {new Date(log.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
