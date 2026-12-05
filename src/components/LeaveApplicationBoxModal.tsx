import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  CalendarClock,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Download,
  Eye,
  FileCheck2,
  FolderOpen,
  Globe,
  Loader2,
  RefreshCw,
  Search,
  UserCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../lib/authContext';
import type { StudentCardItem, StudentPortfolioDetail } from '../types/crm';
import {
  LEAVE_TYPE_OPTIONS,
  calculateInclusiveLeaveDays,
  computeLeaveCoverage,
  createInitialLeaveData,
  generateLeaveApplicationDocx,
  generateLeaveApplicationPdf,
  mapStudentToLeaveData,
  parseRawTextIntoLeaveData,
  type LeaveApplicationData,
} from '../utils/leaveApplicationDoc';

interface LeaveApplicationBoxModalProps {
  open: boolean;
  students: StudentCardItem[];
  refreshingStudents: boolean;
  onRefreshStudents: () => void;
  onClose: () => void;
  onNotify: (text: string, tone?: 'success' | 'error' | 'info') => void;
}

type StudentSourceTab = 'existing_file' | 'portal_file';

export function LeaveApplicationBoxModal({
  open,
  students,
  refreshingStudents,
  onRefreshStudents,
  onClose,
  onNotify,
}: LeaveApplicationBoxModalProps) {
  const { apiFetch } = useAuth();

  const [sourceTab, setSourceTab] = useState<StudentSourceTab>('existing_file');
  const [studentQuery, setStudentQuery] = useState('');
  const [selectedStudent, setSelectedStudent] = useState<StudentCardItem | null>(null);
  const [loadingStudentDetail, setLoadingStudentDetail] = useState(false);

  const [rawText, setRawText] = useState('');
  const [parsingText, setParsingText] = useState(false);

  const [leaveData, setLeaveData] = useState<LeaveApplicationData>(() => createInitialLeaveData());
  const [downloadFormat, setDownloadFormat] = useState<'docx' | 'pdf'>('docx');
  const [downloading, setDownloading] = useState(false);
  const [showPreview, setShowPreview] = useState(false);

  const existingStudents = useMemo(
    () => students.filter((s) => s.portfolioSource !== 'portal_extension'),
    [students]
  );

  const portalStudents = useMemo(
    () => students.filter((s) => s.hasPortalScan || s.portfolioSource === 'portal_extension'),
    [students]
  );

  const displayedStudents = useMemo(() => {
    const list = sourceTab === 'portal_file' ? portalStudents : existingStudents;
    const q = studentQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (s) =>
        s.fullName.toLowerCase().includes(q) ||
        s.passportNumber.toLowerCase().includes(q) ||
        (s.primaryApplication?.universityName || '').toLowerCase().includes(q) ||
        (s.primaryApplication?.majorName || '').toLowerCase().includes(q)
    );
  }, [sourceTab, portalStudents, existingStudents, studentQuery]);

  const coverage = useMemo(() => computeLeaveCoverage(leaveData), [leaveData]);

  if (!open) return null;

  const updateField = <K extends keyof LeaveApplicationData>(
    key: K,
    value: LeaveApplicationData[K]
  ) => {
    setLeaveData((prev) => {
      const next = { ...prev, [key]: value };
      if (key === 'startDate' || key === 'endDate') {
        const autoDays = calculateInclusiveLeaveDays(
          key === 'startDate' ? String(value) : next.startDate,
          key === 'endDate' ? String(value) : next.endDate
        );
        if (autoDays) {
          next.totalDays = autoDays;
        }
      }
      return next;
    });
  };

  const handleSelectStudent = async (card: StudentCardItem) => {
    setSelectedStudent(card);
    setLoadingStudentDetail(true);
    try {
      const resp = await apiFetch<{ student: StudentPortfolioDetail }>(`/api/students/${card.id}`);
      setLeaveData((prev) => mapStudentToLeaveData(resp.student, prev));
      onNotify(`Auto-filled student data for ${resp.student.fullName}.`, 'success');
    } catch (err) {
      // Fallback to card fields if full detail fails
      setLeaveData((prev) => ({
        ...prev,
        fullName: card.fullName || prev.fullName,
        passportNumber: card.passportNumber || prev.passportNumber,
        nationality: card.nationality || prev.nationality,
        phone: card.phone || prev.phone,
        email: card.email || prev.email,
        targetUniversity: card.primaryApplication?.universityName || prev.targetUniversity,
        targetMajor: card.primaryApplication?.majorName || prev.targetMajor,
      }));
      onNotify(
        err instanceof Error ? err.message : 'Loaded basic student card details.',
        'info'
      );
    } finally {
      setLoadingStudentDetail(false);
    }
  };

  const handleAutoMatchRawText = async () => {
    const cleaned = rawText.trim();
    if (!cleaned) {
      onNotify('Paste leave details or student text first.', 'error');
      return;
    }

    setParsingText(true);
    let aiFields: Record<string, string> | undefined;
    try {
      const res = await apiFetch<{ fields: Record<string, string> }>(
        '/api/offline-forms/parse-text',
        {
          method: 'POST',
          body: JSON.stringify({
            rawText: cleaned,
            targetKeys: [
              'fullName',
              'passportNumber',
              'nationality',
              'targetUniversity',
              'targetMajor',
              'phone',
              'email',
              'fatherName',
              'fatherPhone',
            ],
          }),
        }
      );
      aiFields = res.fields;
    } catch {
      // Deterministic extraction still runs cleanly even if AI parse endpoint is unavailable
    } finally {
      setParsingText(false);
    }

    const { nextData, matchedKeys } = parseRawTextIntoLeaveData(cleaned, leaveData, aiFields);
    setLeaveData(nextData);
    onNotify(
      matchedKeys.length > 0
        ? `Auto-matched ${matchedKeys.length} field(s) from pasted text.`
        : 'Scanned text — update any remaining leave fields below.',
      matchedKeys.length > 0 ? 'success' : 'info'
    );
  };

  const handleDownload = async () => {
    setDownloading(true);
    try {
      const blob =
        downloadFormat === 'docx'
          ? await generateLeaveApplicationDocx(leaveData)
          : await generateLeaveApplicationPdf(leaveData);

      const safeName =
        (leaveData.fullName || 'Student')
          .replace(/[^a-zA-Z0-9_-]+/g, '_')
          .replace(/^_+|_+$/g, '')
          .slice(0, 32) || 'Student';
      const fileName = `LEAVE_APPLICATION_${safeName}.${downloadFormat}`;

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onNotify(`Downloaded ${fileName}`, 'success');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Failed to generate leave application.',
        'error'
      );
    } finally {
      setDownloading(false);
    }
  };

  const handleReset = () => {
    setSelectedStudent(null);
    setRawText('');
    setLeaveData(createInitialLeaveData());
    setShowPreview(false);
  };

  const missingKeySet = new Set(coverage.missingFields.map((f) => f.key));
  const fieldInputCls = (key: keyof LeaveApplicationData) =>
    `w-full rounded-lg border px-2.5 py-1.5 text-xs font-semibold outline-none transition ${
      missingKeySet.has(key)
        ? 'border-amber-400 bg-amber-50/50 text-[#0B1F3A] focus:border-[#0B1F3A] dark:border-amber-500/50 dark:bg-amber-950/20 dark:text-[#FAF7F0]'
        : 'border-[#0B1F3A]/15 bg-[#FAF7F0]/50 text-[#0B1F3A] focus:border-[#C9A24B] dark:border-white/15 dark:bg-[#071324] dark:text-[#FAF7F0]'
    }`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-3 sm:p-5 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-[#C9A24B]/35 bg-white shadow-2xl dark:border-white/15 dark:bg-[#0E223D]"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[#0B1F3A]/10 bg-[#FAF7F0] px-6 py-4 dark:border-white/10 dark:bg-[#071324]">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0B1F3A] text-[#C9A24B] dark:bg-[#C9A24B] dark:text-[#0B1F3A]">
              <CalendarClock className="h-5 w-5" />
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#C9A24B]">
                Offline Document Generator
              </p>
              <h2 className="font-serif-display text-xl font-bold text-[#0B1F3A] dark:text-[#FAF7F0]">
                Leave Application Box
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleReset}
              className="rounded-lg border border-[#0B1F3A]/15 bg-white px-2.5 py-1.5 text-xs font-semibold text-[#526075] hover:border-[#C9A24B] hover:text-[#0B1F3A] dark:border-white/15 dark:bg-[#0E223D] dark:text-[#9CB0C9]"
            >
              Reset
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Leave Application modal"
              className="rounded-lg p-1.5 text-[#526075] transition hover:bg-[#0B1F3A]/10 hover:text-[#0B1F3A] dark:text-[#9CB0C9] dark:hover:bg-white/10"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {/* Step 1: Student Auto-Match + Raw Text Auto-Match */}
          <div className="grid gap-4 lg:grid-cols-12">
            {/* Student Picker (Existing / Portal File) */}
            <div className="space-y-3 rounded-2xl border border-[#0B1F3A]/10 bg-[#FAF7F0]/60 p-4 lg:col-span-7 dark:border-white/10 dark:bg-[#071324]/50">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-bold uppercase tracking-wider text-[#0B1F3A] dark:text-[#FAF7F0]">
                  1. Auto-Fill From CRM Student
                </p>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSourceTab('existing_file')}
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
                      sourceTab === 'existing_file'
                        ? 'bg-[#0B1F3A] text-[#FAF7F0] dark:bg-[#C9A24B] dark:text-[#0B1F3A]'
                        : 'bg-white text-[#526075] dark:bg-[#0E223D] dark:text-[#9CB0C9]'
                    }`}
                  >
                    <FolderOpen className="h-3 w-3" />
                    Existing ({existingStudents.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setSourceTab('portal_file')}
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
                      sourceTab === 'portal_file'
                        ? 'bg-[#0B1F3A] text-[#FAF7F0] dark:bg-[#C9A24B] dark:text-[#0B1F3A]'
                        : 'bg-white text-[#526075] dark:bg-[#0E223D] dark:text-[#9CB0C9]'
                    }`}
                  >
                    <Globe className="h-3 w-3" />
                    Portal ({portalStudents.length})
                  </button>
                  <button
                    type="button"
                    onClick={onRefreshStudents}
                    disabled={refreshingStudents}
                    title="Refresh student list"
                    className="rounded-lg border border-[#0B1F3A]/15 bg-white p-1.5 text-[#0B1F3A] hover:border-[#C9A24B] dark:border-white/15 dark:bg-[#0E223D] dark:text-[#FAF7F0]"
                  >
                    <RefreshCw
                      className={`h-3 w-3 ${refreshingStudents ? 'animate-spin' : ''}`}
                    />
                  </button>
                </div>
              </div>

              {selectedStudent ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-400/50 bg-emerald-50/70 px-3.5 py-2.5 dark:border-emerald-500/40 dark:bg-emerald-950/25">
                  <div className="flex items-center gap-2.5">
                    {loadingStudentDetail ? (
                      <Loader2 className="h-4 w-4 animate-spin text-[#C9A24B]" />
                    ) : (
                      <UserCheck className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />
                    )}
                    <div>
                      <p className="text-xs font-bold text-[#0B1F3A] dark:text-[#FAF7F0]">
                        {selectedStudent.fullName}
                      </p>
                      <p className="text-[11px] text-[#526075] dark:text-[#9CB0C9]">
                        {selectedStudent.passportNumber || 'No Passport'}
                        {selectedStudent.primaryApplication?.universityName
                          ? ` • ${selectedStudent.primaryApplication.universityName}`
                          : ''}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedStudent(null)}
                    className="rounded-lg border border-[#0B1F3A]/15 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#0B1F3A] hover:border-[#C9A24B] dark:border-white/15 dark:bg-[#0E223D] dark:text-[#FAF7F0]"
                  >
                    Switch Student
                  </button>
                </div>
              ) : (
                <>
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#526075]" />
                    <input
                      type="text"
                      value={studentQuery}
                      onChange={(e) => setStudentQuery(e.target.value)}
                      placeholder="Search student by name, passport, or university..."
                      className="w-full rounded-lg border border-[#0B1F3A]/15 bg-white py-1.5 pl-8 pr-3 text-xs text-[#0B1F3A] outline-none focus:border-[#C9A24B] dark:border-white/15 dark:bg-[#0E223D] dark:text-[#FAF7F0]"
                    />
                  </div>
                  <div className="max-h-36 space-y-1.5 overflow-y-auto pr-1">
                    {displayedStudents.length === 0 ? (
                      <p className="py-4 text-center text-xs text-[#526075] dark:text-[#9CB0C9]">
                        No matching students found. You can still paste text on the right or type manually.
                      </p>
                    ) : (
                      displayedStudents.slice(0, 25).map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => void handleSelectStudent(s)}
                          className="flex w-full items-center justify-between gap-2 rounded-lg border border-[#0B1F3A]/10 bg-white px-3 py-2 text-left transition hover:border-[#C9A24B] dark:border-white/10 dark:bg-[#0E223D]"
                        >
                          <div className="min-w-0">
                            <p className="truncate text-xs font-bold text-[#0B1F3A] dark:text-[#FAF7F0]">
                              {s.fullName}
                            </p>
                            <p className="truncate text-[10px] text-[#526075] dark:text-[#9CB0C9]">
                              {s.passportNumber || 'No Passport'} •{' '}
                              {s.primaryApplication?.universityName || 'Unassigned University'}
                            </p>
                          </div>
                          <span className="shrink-0 rounded bg-[#0B1F3A] px-2 py-0.5 text-[10px] font-bold text-[#FAF7F0] dark:bg-[#C9A24B] dark:text-[#0B1F3A]">
                            Select
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                </>
              )}
            </div>

            {/* Raw Pasted Text Auto-Match */}
            <div className="flex flex-col justify-between space-y-2.5 rounded-2xl border border-[#0B1F3A]/10 bg-[#FAF7F0]/60 p-4 lg:col-span-5 dark:border-white/10 dark:bg-[#071324]/50">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-[#0B1F3A] dark:text-[#FAF7F0]">
                  2. Paste Raw Text (Optional Auto-Match)
                </p>
                <p className="mt-0.5 text-[11px] text-[#526075] dark:text-[#9CB0C9]">
                  Paste WhatsApp/email leave message or student notes to auto-fill dates, leave type, and reason.
                </p>
              </div>
              <textarea
                rows={4}
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                placeholder="e.g. From: 2026-12-01 to 2026-12-05, Sick Leave due to high fever and medical checkup. To: Academic Dean..."
                className="w-full rounded-lg border border-[#0B1F3A]/15 bg-white p-2.5 text-xs text-[#0B1F3A] outline-none focus:border-[#C9A24B] dark:border-white/15 dark:bg-[#0E223D] dark:text-[#FAF7F0]"
              />
              <button
                type="button"
                onClick={() => void handleAutoMatchRawText()}
                disabled={parsingText || !rawText.trim()}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#C9A24B] px-3 py-2 text-xs font-bold text-[#0B1F3A] transition hover:bg-[#d8b45f] disabled:opacity-50"
              >
                {parsingText ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ClipboardPaste className="h-3.5 w-3.5" />
                )}
                <span>{parsingText ? 'Matching Text...' : 'Auto-Match Text to Leave Form'}</span>
              </button>
            </div>
          </div>

          {/* Coverage Summary Bar (Rule 4: Filled vs Missing Summary + Mapped Count) */}
          <div className="space-y-2.5 rounded-2xl border border-[#0B1F3A]/12 bg-[#FAF7F0] p-4 dark:border-white/10 dark:bg-[#071324]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="h-4 w-4" />
                <span>
                  {coverage.filledCount} / {coverage.totalCount} mapped fields filled
                </span>
              </div>
              {coverage.missingFields.length > 0 ? (
                <span className="inline-flex items-center gap-1.5 rounded-lg bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-900 ring-1 ring-amber-400 dark:bg-amber-950/60 dark:text-amber-200 dark:ring-amber-500/40">
                  <AlertCircle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                  {coverage.missingFields.length} Missing Field
                  {coverage.missingFields.length === 1 ? '' : 's'}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-100 px-2.5 py-1 text-xs font-bold text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300">
                  <FileCheck2 className="h-3.5 w-3.5" />
                  100% Complete — Ready to Export
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="font-semibold text-emerald-800 dark:text-emerald-300">Filled:</span>
              {coverage.filledFields.map((f) => (
                <span
                  key={f.key}
                  className="rounded-md bg-emerald-100/90 px-2 py-0.5 font-medium text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200"
                >
                  {f.label}
                </span>
              ))}
              {coverage.missingFields.length > 0 && (
                <>
                  <span className="ml-2 font-semibold text-amber-800 dark:text-amber-300">
                    Missing:
                  </span>
                  {coverage.missingFields.map((f) => (
                    <span
                      key={f.key}
                      className="rounded-md bg-amber-100 px-2 py-0.5 font-semibold text-amber-950 ring-1 ring-amber-300 dark:bg-amber-950/50 dark:text-amber-200 dark:ring-amber-500/40"
                    >
                      {f.label}
                    </span>
                  ))}
                </>
              )}
            </div>
          </div>

          {/* Leave Type Checkboxes */}
          <div className="rounded-2xl border border-[#0B1F3A]/10 bg-white p-4 dark:border-white/10 dark:bg-[#071324]/40">
            <p className="mb-2.5 text-xs font-bold uppercase tracking-wider text-[#526075] dark:text-[#9CB0C9]">
              Leave Category (Checkbox Selection)
            </p>
            <div className="flex flex-wrap gap-2">
              {LEAVE_TYPE_OPTIONS.map((opt) => {
                const checked = leaveData.leaveType === opt;
                return (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => updateField('leaveType', opt)}
                    className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                      checked
                        ? 'border-[#0B1F3A] bg-[#0B1F3A] text-[#FAF7F0] dark:border-[#C9A24B] dark:bg-[#C9A24B] dark:text-[#0B1F3A]'
                        : 'border-[#0B1F3A]/15 bg-[#FAF7F0] text-[#0B1F3A] hover:border-[#C9A24B] dark:border-white/15 dark:bg-[#0E223D] dark:text-[#FAF7F0]'
                    }`}
                  >
                    <span
                      className={`flex h-4 w-4 items-center justify-center rounded border ${
                        checked
                          ? 'border-white/50 bg-white/20'
                          : 'border-[#0B1F3A]/25 dark:border-white/25'
                      }`}
                    >
                      {checked && <Check className="h-3 w-3" />}
                    </span>
                    <span>{opt}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Structured Editable Fields */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-[#526075] dark:text-[#9CB0C9]">
                Applicant Full Name
              </label>
              <input
                type="text"
                value={leaveData.fullName}
                onChange={(e) => updateField('fullName', e.target.value)}
                placeholder="Full name as in passport"
                className={fieldInputCls('fullName')}
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-[#526075] dark:text-[#9CB0C9]">
                Passport / Student ID
              </label>
              <input
                type="text"
                value={leaveData.passportNumber}
                onChange={(e) => updateField('passportNumber', e.target.value)}
                placeholder="e.g. A12345678"
                className={fieldInputCls('passportNumber')}
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-[#526075] dark:text-[#9CB0C9]">
                Nationality
              </label>
              <input
                type="text"
                value={leaveData.nationality}
                onChange={(e) => updateField('nationality', e.target.value)}
                placeholder="e.g. BANGLADESHI"
                className={fieldInputCls('nationality')}
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-[#526075] dark:text-[#9CB0C9]">
                University / Institution
              </label>
              <input
                type="text"
                value={leaveData.targetUniversity}
                onChange={(e) => updateField('targetUniversity', e.target.value)}
                placeholder="University or organization name"
                className={fieldInputCls('targetUniversity')}
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-[#526075] dark:text-[#9CB0C9]">
                Major / Department
              </label>
              <input
                type="text"
                value={leaveData.targetMajor}
                onChange={(e) => updateField('targetMajor', e.target.value)}
                placeholder="e.g. Computer Science"
                className={fieldInputCls('targetMajor')}
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-[#526075] dark:text-[#9CB0C9]">
                Addressed To (Recipient)
              </label>
              <input
                type="text"
                value={leaveData.recipientTitle}
                onChange={(e) => updateField('recipientTitle', e.target.value)}
                placeholder="e.g. The Dean / Academic Office"
                className={fieldInputCls('recipientTitle')}
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-[#526075] dark:text-[#9CB0C9]">
                Phone Number
              </label>
              <input
                type="text"
                value={leaveData.phone}
                onChange={(e) => updateField('phone', e.target.value)}
                placeholder="+880..."
                className={fieldInputCls('phone')}
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-[#526075] dark:text-[#9CB0C9]">
                Email Address
              </label>
              <input
                type="email"
                value={leaveData.email}
                onChange={(e) => updateField('email', e.target.value)}
                placeholder="student@email.com"
                className={fieldInputCls('email')}
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-[#526075] dark:text-[#9CB0C9]">
                Emergency Contact / Guardian
              </label>
              <input
                type="text"
                value={leaveData.emergencyContact}
                onChange={(e) => updateField('emergencyContact', e.target.value)}
                placeholder="Guardian name & phone"
                className={fieldInputCls('emergencyContact')}
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-[#526075] dark:text-[#9CB0C9]">
                Leave Start Date
              </label>
              <input
                type="date"
                value={leaveData.startDate}
                onChange={(e) => updateField('startDate', e.target.value)}
                className={fieldInputCls('startDate')}
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-[#526075] dark:text-[#9CB0C9]">
                Leave End Date
              </label>
              <input
                type="date"
                value={leaveData.endDate}
                onChange={(e) => updateField('endDate', e.target.value)}
                className={fieldInputCls('endDate')}
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-[#526075] dark:text-[#9CB0C9]">
                  Total Days
                </label>
                <input
                  type="text"
                  value={leaveData.totalDays}
                  onChange={(e) => updateField('totalDays', e.target.value)}
                  placeholder="e.g. 5 Days"
                  className={fieldInputCls('totalDays')}
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-[#526075] dark:text-[#9CB0C9]">
                  Application Date
                </label>
                <input
                  type="date"
                  value={leaveData.applicationDate}
                  onChange={(e) => updateField('applicationDate', e.target.value)}
                  className={fieldInputCls('applicationDate')}
                />
              </div>
            </div>

            <div className="sm:col-span-2 lg:col-span-3">
              <label className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-[#526075] dark:text-[#9CB0C9]">
                Reason for Leave
              </label>
              <textarea
                rows={2}
                value={leaveData.reason}
                onChange={(e) => updateField('reason', e.target.value)}
                placeholder="State the clear reason for leave (e.g. medical recovery, urgent family matter, visa renewal appointment)..."
                className={fieldInputCls('reason')}
              />
            </div>
          </div>

          {/* Toggleable Formatted Document Preview */}
          {showPreview && (
            <div className="rounded-2xl border border-[#0B1F3A]/15 bg-white p-6 text-[#0B1F3A] shadow-sm dark:border-white/15 dark:bg-[#071324] dark:text-[#FAF7F0]">
              <div className="border-b-2 border-[#C9A24B] pb-3 text-center">
                <h3 className="font-serif-display text-lg font-bold tracking-wide">
                  LEAVE APPLICATION FORM
                </h3>
                <p className="text-xs text-[#526075] dark:text-[#9CB0C9]">
                  {leaveData.targetUniversity || 'Official Academic / Administrative Leave Request'}
                </p>
              </div>

              <div className="mt-4 space-y-1 text-xs">
                <p>
                  <strong>Date:</strong> {leaveData.applicationDate || '—'}
                </p>
                <p>
                  <strong>To:</strong> {leaveData.recipientTitle || '—'}
                  {leaveData.targetUniversity ? `, ${leaveData.targetUniversity}` : ''}
                </p>
              </div>

              <div className="mt-4 overflow-x-auto rounded-lg border border-slate-300 dark:border-white/15">
                <table className="w-full text-left text-xs">
                  <tbody className="divide-y divide-slate-200 dark:divide-white/10">
                    <tr>
                      <td className="bg-slate-50 px-3 py-1.5 font-bold dark:bg-white/5">
                        Applicant Name
                      </td>
                      <td className="px-3 py-1.5">{leaveData.fullName || '—'}</td>
                      <td className="bg-slate-50 px-3 py-1.5 font-bold dark:bg-white/5">
                        Passport / ID
                      </td>
                      <td className="px-3 py-1.5">{leaveData.passportNumber || '—'}</td>
                    </tr>
                    <tr>
                      <td className="bg-slate-50 px-3 py-1.5 font-bold dark:bg-white/5">
                        Leave Period
                      </td>
                      <td className="px-3 py-1.5">
                        {leaveData.startDate || '—'} to {leaveData.endDate || '—'}
                      </td>
                      <td className="bg-slate-50 px-3 py-1.5 font-bold dark:bg-white/5">
                        Total Duration
                      </td>
                      <td className="px-3 py-1.5">{leaveData.totalDays || '—'}</td>
                    </tr>
                    <tr>
                      <td className="bg-slate-50 px-3 py-1.5 font-bold dark:bg-white/5">
                        Leave Type
                      </td>
                      <td colSpan={3} className="px-3 py-1.5">
                        {LEAVE_TYPE_OPTIONS.map(
                          (o) => `${leaveData.leaveType === o ? '☑' : '☐'} ${o}`
                        ).join('   ')}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <p className="mt-4 text-xs font-bold underline">
                Subject: Application for {leaveData.leaveType}
                {leaveData.totalDays ? ` (${leaveData.totalDays})` : ''}
              </p>
              <p className="mt-2 text-xs leading-relaxed">
                Respected Sir / Madam, I am writing to formally request {leaveData.leaveType} from{' '}
                {leaveData.startDate || '[Start Date]'} to {leaveData.endDate || '[End Date]'}
                {leaveData.totalDays ? ` (${leaveData.totalDays})` : ''}. The reason for this leave
                request is:{' '}
                {leaveData.reason ||
                  'urgent personal / academic commitments that require my presence'}
                .
              </p>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#0B1F3A]/10 bg-[#FAF7F0] px-6 py-4 dark:border-white/10 dark:bg-[#071324]">
          <button
            type="button"
            onClick={() => setShowPreview((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#0B1F3A]/15 bg-white px-3.5 py-2 text-xs font-semibold text-[#0B1F3A] transition hover:border-[#C9A24B] dark:border-white/15 dark:bg-[#0E223D] dark:text-[#FAF7F0]"
          >
            <Eye className="h-3.5 w-3.5 text-[#C9A24B]" />
            <span>{showPreview ? 'Hide Document Preview' : 'Preview Leave Layout'}</span>
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center rounded-xl border border-[#0B1F3A]/15 bg-white p-1 dark:border-white/15 dark:bg-[#0E223D]">
              <button
                type="button"
                onClick={() => setDownloadFormat('docx')}
                className={`rounded-lg px-2.5 py-1.5 text-[11px] font-bold transition ${
                  downloadFormat === 'docx'
                    ? 'bg-[#0B1F3A] text-[#FAF7F0] dark:bg-[#C9A24B] dark:text-[#0B1F3A]'
                    : 'text-[#526075] hover:text-[#0B1F3A] dark:text-[#9CB0C9]'
                }`}
              >
                Word (.docx)
              </button>
              <button
                type="button"
                onClick={() => setDownloadFormat('pdf')}
                className={`rounded-lg px-2.5 py-1.5 text-[11px] font-bold transition ${
                  downloadFormat === 'pdf'
                    ? 'bg-[#0B1F3A] text-[#FAF7F0] dark:bg-[#C9A24B] dark:text-[#0B1F3A]'
                    : 'text-[#526075] hover:text-[#0B1F3A] dark:text-[#9CB0C9]'
                }`}
              >
                PDF
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-[#0B1F3A]/15 bg-white px-4 py-2.5 text-xs font-semibold text-[#526075] hover:bg-slate-50 dark:border-white/15 dark:bg-[#0E223D] dark:text-[#9CB0C9]"
            >
              Close
            </button>

            <button
              type="button"
              disabled={downloading}
              onClick={() => void handleDownload()}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#0B1F3A] px-5 py-2.5 text-xs font-bold text-[#FAF7F0] shadow-sm transition hover:bg-[#16345d] disabled:opacity-50 dark:bg-[#C9A24B] dark:text-[#0B1F3A] dark:hover:bg-[#d8b45f]"
            >
              {downloading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4 text-[#C9A24B] dark:text-[#0B1F3A]" />
              )}
              <span>
                {downloading
                  ? 'Generating...'
                  : `Download Leave ${downloadFormat === 'docx' ? 'Word (.docx)' : 'PDF'}`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
