import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  Check,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  Loader2,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../lib/authContext';
import { parsePastedWorkReport } from '../server/workPortfolioService';
import type {
  PastedWorkReport,
  PortfolioTimeframe,
  PortfolioWorkPayload,
} from '../types/crm';

interface WorkPortfolioPageProps {
  active?: boolean;
  onSelectStudent?: (studentId: number) => void;
  onNotify: (text: string, tone?: 'success' | 'error' | 'info') => void;
}

const TIMEFRAME_OPTIONS: Array<{ id: PortfolioTimeframe; label: string }> = [
  { id: 'daily', label: 'Daily' },
  { id: 'weekly', label: 'Weekly' },
  { id: 'monthly', label: 'Monthly' },
  { id: 'yearly', label: 'Yearly' },
];

const MONTH_OPTIONS = [
  { value: 1, label: 'January' },
  { value: 2, label: 'February' },
  { value: 3, label: 'March' },
  { value: 4, label: 'April' },
  { value: 5, label: 'May' },
  { value: 6, label: 'June' },
  { value: 7, label: 'July' },
  { value: 8, label: 'August' },
  { value: 9, label: 'September' },
  { value: 10, label: 'October' },
  { value: 11, label: 'November' },
  { value: 12, label: 'December' },
];

const REPORTS_VISIBLE_STORAGE_KEY = 'crm_portfolio_reports_visible_v1';

function padTwo(n: number): string {
  return String(Math.max(0, n)).padStart(2, '0');
}

function getDaysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function getTodayIsoLocal(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function WorkPortfolioPage({
  active = true,
  onNotify,
}: WorkPortfolioPageProps) {
  const { apiFetch } = useAuth();
  const [period, setPeriod] = useState<PortfolioTimeframe>('monthly');
  const [selectedDate, setSelectedDate] = useState<string>(() => getTodayIsoLocal());
  const [data, setData] = useState<PortfolioWorkPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [reportsVisible, setReportsVisible] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    try {
      return window.localStorage.getItem(REPORTS_VISIBLE_STORAGE_KEY) !== 'false';
    } catch {
      return true;
    }
  });

  // Paste Report Composer State
  const [rawText, setRawText] = useState('');
  const [reportDate, setReportDate] = useState<string>(() => getTodayIsoLocal());
  const [dateManuallyChanged, setDateManuallyChanged] = useState(false);
  const [editingReportId, setEditingReportId] = useState<string | null>(null);
  const [manualOverrides, setManualOverrides] = useState<{
    onlineApply?: number;
    submitted?: number;
    offlineForm?: number;
    resubmitted?: number;
  }>({});
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  const [selectedYearNum, selectedMonthNum, selectedDayNum] = useMemo(() => {
    const parts = selectedDate.split('-').map(Number);
    return [parts[0] || 2026, parts[1] || 12, parts[2] || 1];
  }, [selectedDate]);

  const yearOptions = useMemo(() => {
    const currentYear = new Date().getFullYear();
    const base = [currentYear - 1, currentYear, currentYear + 1, selectedYearNum];
    return Array.from(new Set(base)).sort((a, b) => a - b);
  }, [selectedYearNum]);

  const dayOptions = useMemo(() => {
    const count = getDaysInMonth(selectedYearNum, selectedMonthNum);
    return Array.from({ length: count }, (_, idx) => idx + 1);
  }, [selectedYearNum, selectedMonthNum]);

  const handleToggleReportsVisible = () => {
    setReportsVisible((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(REPORTS_VISIBLE_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  };

  const handleMonthYearChange = (nextYear: number, nextMonth: number, nextDay = selectedDayNum) => {
    const maxD = getDaysInMonth(nextYear, nextMonth);
    const clampedDay = Math.min(Math.max(1, nextDay), maxD);
    const nextIso = `${nextYear}-${padTwo(nextMonth)}-${padTwo(clampedDay)}`;
    setSelectedDate(nextIso);
    if (!editingReportId && !dateManuallyChanged) {
      setReportDate(nextIso);
    }
    if (period === 'yearly') {
      setPeriod('monthly');
    }
  };

  const fetchReports = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<PortfolioWorkPayload>(
        `/api/portfolio-work?period=${encodeURIComponent(period)}&date=${encodeURIComponent(
          selectedDate
        )}`
      );
      setData(res);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Failed to load saved reports.',
        'error'
      );
    } finally {
      setLoading(false);
    }
  }, [apiFetch, period, selectedDate, onNotify]);

  useEffect(() => {
    if (!active) return;
    void fetchReports();
  }, [active, fetchReports]);

  const liveParsed = useMemo(() => parsePastedWorkReport(rawText), [rawText]);

  const activeCounts = useMemo(() => {
    const onlineApply = manualOverrides.onlineApply ?? liveParsed.onlineApply;
    const submitted = manualOverrides.submitted ?? liveParsed.submitted;
    const offlineForm = manualOverrides.offlineForm ?? liveParsed.offlineForm;
    const resubmitted = manualOverrides.resubmitted ?? liveParsed.resubmitted;
    const totalFile = onlineApply + submitted + offlineForm + resubmitted;
    return { onlineApply, submitted, offlineForm, resubmitted, totalFile };
  }, [liveParsed, manualOverrides]);

  const handleTextChange = (nextText: string) => {
    setRawText(nextText);
    setManualOverrides({});
    const parsed = parsePastedWorkReport(nextText);
    if (!dateManuallyChanged && parsed.detectedDate) {
      setReportDate(parsed.detectedDate);
    } else if (!dateManuallyChanged && !editingReportId) {
      setReportDate(selectedDate);
    }
  };

  const resetComposer = () => {
    setRawText('');
    setEditingReportId(null);
    setManualOverrides({});
    setDateManuallyChanged(false);
    setReportDate(selectedDate);
  };

  const handleSaveReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rawText.trim()) {
      onNotify('Please paste your report text first.', 'error');
      return;
    }
    setSaving(true);
    try {
      const payloadBody = {
        rawText,
        date: reportDate,
        onlineApply: activeCounts.onlineApply,
        submitted: activeCounts.submitted,
        offlineForm: activeCounts.offlineForm,
        resubmitted: activeCounts.resubmitted,
        totalFile: activeCounts.totalFile,
      };

      if (editingReportId) {
        await apiFetch(`/api/portfolio-work/reports/${encodeURIComponent(editingReportId)}`, {
          method: 'PATCH',
          body: JSON.stringify(payloadBody),
        });
        onNotify('Report updated and totals recalculated.', 'success');
      } else {
        await apiFetch('/api/portfolio-work/reports', {
          method: 'POST',
          body: JSON.stringify(payloadBody),
        });
        onNotify('Report saved and added to Apply / Submit totals.', 'success');
      }

      const savedDate = reportDate;
      resetComposer();
      if (period === 'daily' && savedDate !== selectedDate) {
        setSelectedDate(savedDate);
      } else {
        await fetchReports();
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save report.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleEditReport = (rep: PastedWorkReport) => {
    setEditingReportId(rep.id);
    setRawText(rep.rawText);
    setReportDate(rep.date);
    setDateManuallyChanged(true);
    setManualOverrides({
      onlineApply: rep.onlineApply,
      submitted: rep.submitted,
      offlineForm: rep.offlineForm,
      resubmitted: rep.resubmitted,
    });
  };

  const handleDeleteReport = async (id: string) => {
    setDeletingId(id);
    try {
      await apiFetch(`/api/portfolio-work/reports/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      if (editingReportId === id) resetComposer();
      onNotify('Report deleted.', 'info');
      await fetchReports();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete report.', 'error');
    } finally {
      setDeletingId(null);
    }
  };

  const handleCopyReport = async (rep: PastedWorkReport) => {
    try {
      await navigator.clipboard.writeText(rep.rawText);
      setCopiedId(rep.id);
      onNotify('Report text copied.', 'success');
      window.setTimeout(() => setCopiedId((prev) => (prev === rep.id ? null : prev)), 1500);
    } catch {
      onNotify('Clipboard unavailable.', 'error');
    }
  };

  const filteredReports = useMemo(() => {
    if (!data?.reports) return [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return data.reports;
    return data.reports.filter(
      (r) => r.rawText.toLowerCase().includes(q) || r.date.toLowerCase().includes(q)
    );
  }, [data?.reports, searchQuery]);

  const kpiCards = [
    {
      id: 'onlineApply',
      label: 'Online Apply',
      count: data?.counts.onlineApply ?? 0,
      topBar: 'bg-emerald-500',
      numColor: 'text-emerald-700 dark:text-emerald-300',
    },
    {
      id: 'submitted',
      label: 'Submitted',
      count: data?.counts.submitted ?? 0,
      topBar: 'bg-amber-500',
      numColor: 'text-amber-700 dark:text-amber-300',
    },
    {
      id: 'offlineForm',
      label: 'Offline Form',
      count: data?.counts.offlineForm ?? 0,
      topBar: 'bg-blue-600',
      numColor: 'text-blue-700 dark:text-blue-300',
    },
    {
      id: 'resubmitted',
      label: 'Resubmitted',
      count: data?.counts.resubmitted ?? 0,
      topBar: 'bg-purple-600',
      numColor: 'text-purple-700 dark:text-purple-300',
    },
    {
      id: 'totalFile',
      label: 'Total File',
      count: data?.counts.totalFile ?? 0,
      topBar: 'bg-[#991B1B]',
      numColor: 'text-[#7F1D1D] dark:text-[#FDA4AF]',
    },
  ];

  return (
    <div className="space-y-6 pb-12">
      {/* Clean Top Header + Timeframe & Date Picker */}
      <div className="flex flex-col gap-4 border-b border-slate-200/80 pb-5 sm:flex-row sm:items-end sm:justify-between dark:border-[#FF8EB4]/20">
        <div>
          <h1 className="font-serif-display text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl dark:text-[#FFF0F6]">
            Portfolio
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-[#E3AFC6]">
            {data?.rangeLabel || selectedDate} · {data?.counts.reportCount ?? 0} saved reports
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div
            role="tablist"
            aria-label="Portfolio Timeframe"
            className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-100/90 p-1 dark:border-[#FF8EB4]/25 dark:bg-[#24111C]"
          >
            {TIMEFRAME_OPTIONS.map((opt) => {
              const activePeriod = period === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="tab"
                  aria-selected={activePeriod}
                  onClick={() => setPeriod(opt.id)}
                  className={`cursor-pointer rounded-lg px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                    activePeriod
                      ? 'bg-[#991B1B] text-white shadow-xs dark:bg-[#BE123C]'
                      : 'text-slate-600 hover:text-slate-900 dark:text-[#E3AFC6] dark:hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 dark:border-[#FF8EB4]/25 dark:bg-[#24111C] dark:text-[#FFF0F6]">
            <Calendar className="h-3.5 w-3.5 shrink-0 text-[#991B1B] dark:text-[#FDA4AF]" />
            <select
              aria-label="Select Month"
              value={selectedMonthNum}
              onChange={(e) => handleMonthYearChange(selectedYearNum, Number(e.target.value))}
              className="cursor-pointer bg-transparent text-xs font-semibold text-slate-900 focus:outline-none dark:bg-[#24111C] dark:text-white"
            >
              {MONTH_OPTIONS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>

            {(period === 'daily' || period === 'weekly') && (
              <select
                aria-label="Select Day"
                value={selectedDayNum}
                onChange={(e) =>
                  handleMonthYearChange(selectedYearNum, selectedMonthNum, Number(e.target.value))
                }
                className="font-mono-tabular cursor-pointer border-l border-slate-200 bg-transparent pl-2 text-xs font-semibold text-slate-900 focus:outline-none dark:border-white/15 dark:bg-[#24111C] dark:text-white"
              >
                {dayOptions.map((d) => (
                  <option key={d} value={d}>
                    Day {padTwo(d)}
                  </option>
                ))}
              </select>
            )}

            <select
              aria-label="Select Year"
              value={selectedYearNum}
              onChange={(e) => handleMonthYearChange(Number(e.target.value), selectedMonthNum)}
              className="font-mono-tabular cursor-pointer border-l border-slate-200 bg-transparent pl-2 text-xs font-semibold text-slate-900 focus:outline-none dark:border-white/15 dark:bg-[#24111C] dark:text-white"
            >
              {yearOptions.map((yr) => (
                <option key={yr} value={yr}>
                  {yr}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* 5 Clean Summary Counters */}
      <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-5">
        {kpiCards.map((card) => (
          <div
            key={card.id}
            className="flex flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs dark:border-[#FF8EB4]/20 dark:bg-[#24111C]"
          >
            <div className={`h-1.5 w-full ${card.topBar}`} />
            <div className="p-4">
              <p className="font-serif-display text-base font-bold text-slate-900 dark:text-[#FFF0F6]">
                {card.label}
              </p>
              <p
                className={`font-mono-tabular mt-2 text-3xl font-semibold tracking-tight ${card.numColor}`}
              >
                {loading && !data ? '—' : padTwo(card.count)}
              </p>
            </div>
          </div>
        ))}
      </div>

      {/* Clean 2-Column Workspace: Paste Report + Saved Reports */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        {/* Left: Paste Report Box */}
        <form
          onSubmit={handleSaveReport}
          className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs lg:col-span-5 dark:border-[#FF8EB4]/20 dark:bg-[#24111C]"
        >
          <div className="flex items-center justify-between gap-2 pb-3">
            <div>
              <h2 className="font-serif-display text-lg font-bold text-slate-900 dark:text-[#FFF0F6]">
                {editingReportId ? 'Edit Saved Report' : 'Paste Daily Report'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-[#E3AFC6]">
                Paste your report text below — counts add automatically
              </p>
            </div>

            {editingReportId && (
              <button
                type="button"
                onClick={resetComposer}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-slate-500 hover:bg-slate-100 dark:text-[#E3AFC6] dark:hover:bg-white/10"
              >
                <X className="h-3.5 w-3.5" />
                <span>Cancel</span>
              </button>
            )}
          </div>

          <div className="mb-3 flex items-center justify-between gap-2">
            <label
              htmlFor="report-date-input"
              className="text-xs font-semibold text-slate-600 dark:text-[#E3AFC6]"
            >
              Report Date
            </label>
            <input
              id="report-date-input"
              type="date"
              value={reportDate}
              onChange={(e) => {
                if (e.target.value) {
                  setReportDate(e.target.value);
                  setDateManuallyChanged(true);
                }
              }}
              className="font-mono-tabular rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-1.5 text-xs font-semibold text-slate-900 focus:border-[#991B1B] focus:bg-white focus:outline-none dark:border-white/15 dark:bg-[#170B12] dark:text-white"
            />
          </div>

          <textarea
            value={rawText}
            onChange={(e) => handleTextChange(e.target.value)}
            rows={10}
            placeholder={`Tuhin\n2026-Dec-17\n8:40 am - 4:15 pm\n-----------------------\n1. Online Apply - 01\n2. Offline Form - 01\n3. Submitted - 01\n4. Follow up applied files`}
            className="font-mono-tabular w-full rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 text-xs leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-[#991B1B] focus:bg-white focus:outline-none dark:border-white/15 dark:bg-[#170B12] dark:text-[#FFF0F6] dark:placeholder:text-[#E3AFC6]/40 dark:focus:border-[#FB7185]"
          />

          {/* Compact Detected Counts Row (editable if needed) */}
          <div className="mt-3 grid grid-cols-4 gap-2">
            {[
              {
                key: 'onlineApply' as const,
                label: 'Online Apply',
                value: activeCounts.onlineApply,
              },
              {
                key: 'submitted' as const,
                label: 'Submitted',
                value: activeCounts.submitted,
              },
              {
                key: 'offlineForm' as const,
                label: 'Offline Form',
                value: activeCounts.offlineForm,
              },
              {
                key: 'resubmitted' as const,
                label: 'Resubmitted',
                value: activeCounts.resubmitted,
              },
            ].map((field) => (
              <label
                key={field.key}
                className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-2.5 py-2 dark:border-white/10 dark:bg-[#170B12]"
              >
                <span className="block truncate text-[10px] font-semibold text-slate-500 dark:text-[#E3AFC6]">
                  {field.label}
                </span>
                <input
                  type="number"
                  min={0}
                  value={field.value}
                  onChange={(e) => {
                    const n = Math.max(0, Math.floor(Number(e.target.value) || 0));
                    setManualOverrides((prev) => ({ ...prev, [field.key]: n }));
                  }}
                  className="font-mono-tabular mt-0.5 w-full bg-transparent text-sm font-semibold text-slate-900 focus:outline-none dark:text-white"
                />
              </label>
            ))}
          </div>

          <button
            type="submit"
            disabled={saving || !rawText.trim()}
            className="mt-4 inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#991B1B] px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#7F1D1D] disabled:cursor-not-allowed disabled:opacity-55 dark:bg-[#BE123C] dark:hover:bg-[#9F1239]"
          >
            {saving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Save className="h-3.5 w-3.5" />
            )}
            <span>{editingReportId ? 'Update Saved Report' : 'Save Report'}</span>
          </button>
        </form>

        {/* Right: Saved Reports History (Show/Hide persisted in localStorage) */}
        <section
          aria-label="Saved Reports"
          className="rounded-2xl border border-slate-200/90 bg-white shadow-xs lg:col-span-7 dark:border-[#FF8EB4]/20 dark:bg-[#24111C]"
        >
          <div
            className={`flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between ${
              reportsVisible ? 'border-b border-slate-200/80 dark:border-white/10' : ''
            }`}
          >
            <div>
              <h2 className="font-serif-display text-lg font-bold text-slate-900 dark:text-[#FFF0F6]">
                Saved Reports ({filteredReports.length})
              </h2>
              <p className="text-xs text-slate-500 dark:text-[#E3AFC6]">
                {reportsVisible
                  ? 'Saved exactly as you pasted them'
                  : 'List is hidden — click Show to view saved reports'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {reportsVisible && (
                <div className="relative w-full sm:w-52">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search report or date..."
                    className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-1.5 pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#991B1B] focus:bg-white focus:outline-none dark:border-white/15 dark:bg-[#170B12] dark:text-white dark:focus:border-[#FB7185]"
                  />
                </div>
              )}

              <button
                type="button"
                onClick={handleToggleReportsVisible}
                aria-expanded={reportsVisible}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold whitespace-nowrap text-slate-700 transition-colors hover:bg-slate-100 dark:border-white/15 dark:bg-[#170B12] dark:text-[#FFF0F6] dark:hover:bg-white/10"
              >
                {reportsVisible ? (
                  <>
                    <EyeOff className="h-3.5 w-3.5" />
                    <span>Hide</span>
                  </>
                ) : (
                  <>
                    <Eye className="h-3.5 w-3.5" />
                    <span>Show</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {reportsVisible && (
            <>
              {loading && !data ? (
                <div className="space-y-3 p-5">
                  {[1, 2].map((n) => (
                    <div
                      key={n}
                      className="h-28 w-full animate-pulse rounded-xl bg-slate-100 dark:bg-white/5"
                    />
                  ))}
                </div>
              ) : filteredReports.length === 0 ? (
                <div className="px-6 py-16 text-center">
                  <p className="font-serif-display text-base font-bold text-slate-800 dark:text-[#FFF0F6]">
                    No saved reports for {data?.rangeLabel || selectedDate}
                  </p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-[#E3AFC6]">
                    Paste your daily report on the left and click Save Report to store it and update your counts.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-white/10">
                  {filteredReports.map((rep) => (
                    <article key={rep.id} className="p-5">
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5">
                        <div className="font-mono-tabular flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-[#E3AFC6]">
                          <span className="font-semibold text-slate-900 dark:text-white">
                            {rep.date}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="text-emerald-700 dark:text-emerald-300">
                            Apply {padTwo(rep.onlineApply)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="text-amber-700 dark:text-amber-300">
                            Submitted {padTwo(rep.submitted)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="text-blue-700 dark:text-blue-300">
                            Offline {padTwo(rep.offlineForm)}
                          </span>
                          {rep.resubmitted > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-purple-700 dark:text-purple-300">
                                Resubmitted {padTwo(rep.resubmitted)}
                              </span>
                            </>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleCopyReport(rep)}
                            title="Copy exact text"
                            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/15 dark:text-[#FFF0F6] dark:hover:bg-white/10"
                          >
                            {copiedId === rep.id ? (
                              <Check className="h-3 w-3 text-emerald-600" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                            <span>{copiedId === rep.id ? 'Copied' : 'Copy'}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleEditReport(rep)}
                            title="Edit report"
                            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/15 dark:text-[#FFF0F6] dark:hover:bg-white/10"
                          >
                            <Edit3 className="h-3 w-3" />
                            <span>Edit</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => void handleDeleteReport(rep.id)}
                            disabled={deletingId === rep.id}
                            title="Delete report"
                            className="inline-flex cursor-pointer items-center rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 dark:border-white/15 dark:text-[#E3AFC6] dark:hover:bg-rose-950/40 dark:hover:text-rose-300"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>

                      <pre className="font-mono-tabular whitespace-pre-wrap break-words rounded-xl border border-slate-200/70 bg-slate-50/70 p-3.5 text-xs leading-relaxed text-slate-800 dark:border-white/10 dark:bg-[#170B12] dark:text-[#FFF0F6]">
                        {rep.rawText}
                      </pre>
                    </article>
                  ))}
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
