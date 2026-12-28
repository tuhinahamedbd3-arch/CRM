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
  heroBloodDripEnabled?: boolean;
  heroClickRippleEnabled?: boolean;
  heroHighlightScrollEnabled?: boolean;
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
  heroBloodDripEnabled = false,
  heroClickRippleEnabled = true,
  heroHighlightScrollEnabled = true,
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

  const totalStudentCount = DASHBOARD_SUMMARY_BOXES[0].getValue(
    effectiveSource,
    metrics,
    excelSummary
  );

  if (heroTheme === 'china_admission') {
    return (
      <div className="space-y-4 pb-6">
        <ChinaAdmissionHero active={active} totalStudentsCount={totalStudentCount} />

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
    <MalishaEduHero
      active={active}
      heroTheme={heroTheme}
      heroBloodDripEnabled={heroBloodDripEnabled}
      heroClickRippleEnabled={heroClickRippleEnabled}
      heroHighlightScrollEnabled={heroHighlightScrollEnabled}
      heroFlagCountries={heroFlagCountries}
    />
  );
}
