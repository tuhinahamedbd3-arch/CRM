import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  Check,
  ClipboardCheck,
  Copy,
  Download,
  ExternalLink,
  Eye,
  Filter,
  Globe,
  Grid2x2,
  KeyRound,
  List,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../lib/authContext';
import { CrossCheckModal } from './CrossCheckModal';
import {
  buildPortalAutofillUrl,
  downloadApplicationOfflineForm,
  downloadCrmExtensionZip,
  syncPortalAutofillToExtension,
} from '../utils/portalUrl';
import type {
  ApplicationStatus,
  MajorItem,
  StudentCardItem,
  UniversityItem,
} from '../types/crm';

interface StudentsPageProps {
  onSelectStudent: (studentId: number) => void;
  onStartScan: () => void;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

interface AutofillProfilePayload {
  studentId: number;
  passport: Record<string, string>;
  contact: Record<string, string>;
  parents: {
    father: Record<string, string>;
    mother: Record<string, string>;
  };
  education: Record<string, string>;
}

interface RevealedCredentials {
  applicationId: number;
  studentId: number;
  universityName: string;
  majorName: string;
  portalUrl: string;
  portalLaunchUrl: string;
  portalUsername: string;
  portalPassword: string;
  universityNotes?: string;
  extraMeta?: Record<string, string>;
  additionalAccounts?: Array<{
    label: string;
    portalUrl: string;
    username: string;
    password: string;
    notes: string;
  }>;
  autofill?: AutofillProfilePayload;
  hasOfflineForms?: boolean;
  extensionActive?: boolean;
  extensionVersion?: string;
}

const STATUS_BADGE: Record<ApplicationStatus, string> = {
  Draft: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  Applied: 'bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-200',
  Offer: 'bg-[#EFE94E] text-[#141414] border border-[#141414]/40 dark:bg-[#EFE94E]/20 dark:text-[#F5EE9D]',
  Rejected: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200',
};

function StudentPhotoThumb({
  src,
  name,
  size = 'card',
}: {
  src?: string;
  name: string;
  size?: 'card' | 'row';
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  const initials =
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((p) => p[0] || '')
      .join('')
      .toUpperCase() || 'ST';

  const dimCls =
    size === 'row'
      ? 'h-8 w-7 rounded text-[10px]'
      : 'h-12 w-10 rounded-lg text-xs';

  if (!src || failed) {
    return (
      <span
        aria-hidden="true"
        className={`flex ${dimCls} shrink-0 items-center justify-center border border-[#141414]/40 bg-[#F5EE9D] font-serif-display font-bold text-[#141414] dark:bg-[#190C14] dark:text-[#EFE94E]`}
      >
        {initials}
      </span>
    );
  }

  return (
    <img
      src={src}
      alt={name}
      onError={() => setFailed(true)}
      className={`${dimCls} shrink-0 border border-[#141414]/45 object-cover`}
    />
  );
}

export function StudentsPage({
  onSelectStudent,
  onStartScan,
  onNotify,
}: StudentsPageProps) {
  const { apiFetch, getFreshToken, idToken } = useAuth();
  const [students, setStudents] = useState<StudentCardItem[]>([]);
  const [universities, setUniversities] = useState<UniversityItem[]>([]);
  const [majors, setMajors] = useState<MajorItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [studentTab, setStudentTab] = useState<'existing' | 'portal'>('existing');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [search, setSearch] = useState('');
  const [filterUni, setFilterUni] = useState('');
  const [filterMajor, setFilterMajor] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [applyingId, setApplyingId] = useState<number | null>(null);
  const [revealed, setRevealed] = useState<RevealedCredentials | null>(null);
  const [editMode, setEditMode] = useState(false);
  const [selectedStudentIds, setSelectedStudentIds] = useState<number[]>([]);
  const [confirmDeleteStudentId, setConfirmDeleteStudentId] = useState<number | null>(null);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [deletingStudentId, setDeletingStudentId] = useState<number | null>(null);
  const [deletingBulk, setDeletingBulk] = useState(false);
  const [crossCheckStudentId, setCrossCheckStudentId] = useState<number | null>(null);

  const loadDirectory = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      else setRefreshing(true);
      try {
        const [sRes, uRes, mRes] = await Promise.all([
          apiFetch<{ students: StudentCardItem[] }>('/api/students'),
          apiFetch<{ universities: UniversityItem[] }>('/api/universities'),
          apiFetch<{ majors: MajorItem[] }>('/api/majors'),
        ]);
        setStudents(sRes.students);
        setUniversities(uRes.universities);
        setMajors(mRes.majors);
      } catch (err) {
        onNotify(
          err instanceof Error ? err.message : 'Failed to load student directory.',
          'error'
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [apiFetch, onNotify]
  );

  useEffect(() => {
    void loadDirectory(false);
  }, [loadDirectory]);

  useEffect(() => {
    const onFocusRefresh = () => {
      if (studentTab === 'portal') {
        void loadDirectory(true);
      }
    };
    window.addEventListener('focus', onFocusRefresh);
    return () => window.removeEventListener('focus', onFocusRefresh);
  }, [studentTab, loadDirectory]);

  useEffect(() => {
    if (!revealed || (revealed.extensionActive && revealed.extensionVersion === '1.4.0')) {
      return;
    }
    const recheck = async () => {
      const syncRes = await syncPortalAutofillToExtension({
        portalUrl: revealed.portalUrl,
        applicationId: revealed.applicationId,
        studentId: revealed.studentId,
        universityName: revealed.universityName,
        majorName: revealed.majorName,
        username: revealed.portalUsername,
        password: revealed.portalPassword,
        profileData: revealed.autofill || null,
      });
      if (syncRes.extensionActive) {
        setRevealed((prev) =>
          prev
            ? {
                ...prev,
                extensionActive: true,
                extensionVersion: syncRes.extensionVersion,
              }
            : null
        );
        onNotify(
          `Auto-Login Extension (v${syncRes.extensionVersion}) connected! Click "Open Portal" to log in automatically.`,
          'success'
        );
      }
    };
    window.addEventListener('focus', recheck);
    return () => window.removeEventListener('focus', recheck);
  }, [revealed, onNotify]);

  const existingStudents = useMemo(
    () => students.filter((s) => s.portfolioSource !== 'portal_extension'),
    [students]
  );

  const portalStudents = useMemo(
    () =>
      students.filter(
        (s) => Boolean(s.hasPortalScan) || s.portfolioSource === 'portal_extension'
      ),
    [students]
  );

  const filteredStudents = useMemo(() => {
    const baseList = studentTab === 'portal' ? portalStudents : existingStudents;
    const q = search.trim().toLowerCase();
    return baseList.filter((s) => {
      const uni = s.primaryApplication?.universityName || '';
      const maj = s.primaryApplication?.majorName || '';
      const st = s.primaryApplication?.status || 'Draft';

      if (filterUni && uni !== filterUni) return false;
      if (filterMajor && maj !== filterMajor) return false;
      if (filterStatus && st !== filterStatus) return false;

      if (!q) return true;
      return (
        s.fullName.toLowerCase().includes(q) ||
        s.passportNumber.toLowerCase().includes(q) ||
        uni.toLowerCase().includes(q) ||
        maj.toLowerCase().includes(q) ||
        (s.portalDomain || '').toLowerCase().includes(q)
      );
    });
  }, [
    studentTab,
    portalStudents,
    existingStudents,
    search,
    filterUni,
    filterMajor,
    filterStatus,
  ]);

  async function handleApplyClick(student: StudentCardItem) {
    const app = student.primaryApplication;
    if (!app) {
      onSelectStudent(student.id);
      return;
    }

    const isOfflineOnly = !app.portalUrl && !app.hasCredentials;
    setApplyingId(app.id);

    if (isOfflineOnly) {
      try {
        const { fileName } = await downloadApplicationOfflineForm(app.id, getFreshToken);
        onNotify(`Auto-filled & downloaded ${fileName}`, 'success');
      } catch (err) {
        onNotify(
          err instanceof Error ? err.message : 'Failed to auto-fill offline form.',
          'error'
        );
      } finally {
        setApplyingId(null);
      }
      return;
    }

    try {
      const [creds, profile, extTokenRes] = await Promise.all([
        apiFetch<RevealedCredentials>(
          `/api/applications/${app.id}/reveal-credentials`,
          { method: 'POST' }
        ),
        apiFetch<AutofillProfilePayload>(
          `/api/students/${student.id}/autofill-profile`
        ),
        apiFetch<{ token: string }>('/api/auth/extension-token', {
          method: 'POST',
        }),
      ]);

      const syncRes = await syncPortalAutofillToExtension({
        portalUrl: creds.portalUrl,
        applicationId: app.id,
        studentId: student.id,
        universityName: creds.universityName,
        majorName: creds.majorName,
        username: creds.portalUsername,
        password: creds.portalPassword,
        profileData: profile,
      });

      const portalLaunchUrl = creds.portalUrl
        ? buildPortalAutofillUrl(creds.portalUrl, {
            token: extTokenRes.token,
            applicationId: app.id,
            studentId: student.id,
            apiOrigin: window.location.origin,
          })
        : '';

      setRevealed({
        ...creds,
        studentId: student.id,
        portalLaunchUrl,
        autofill: profile,
        hasOfflineForms: app.hasOfflineForms,
        extensionActive: syncRes.extensionActive,
        extensionVersion: syncRes.extensionVersion,
      });

      if (!creds.portalUrl) {
        onNotify(
          `No online login portal set for ${creds.universityName} (Offline Form Only). Open Details to add/update portal credentials anytime.`,
          'info'
        );
      } else if (syncRes.extensionActive) {
        onNotify(
          'Opening portal with automatic User ID & Password login...',
          'success'
        );
        const anchor = document.createElement('a');
        anchor.href = portalLaunchUrl;
        anchor.target = '_blank';
        anchor.rel = 'noopener noreferrer';
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
      } else {
        onNotify(
          'Install/enable the Auto-Fill Extension (.zip) once in Chrome to auto-fill User ID & Password.',
          'info'
        );
      }
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Unable to prepare portal credentials.',
        'error'
      );
    } finally {
      setApplyingId(null);
    }
  }

  async function handleDownloadOfflineForApp(applicationId: number) {
    setApplyingId(applicationId);
    try {
      const { fileName } = await downloadApplicationOfflineForm(applicationId, getFreshToken);
      onNotify(`Auto-filled & downloaded ${fileName}`, 'success');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Failed to auto-fill offline form.',
        'error'
      );
    } finally {
      setApplyingId(null);
    }
  }

  async function handleMarkApplied(applicationId: number) {
    try {
      await apiFetch(`/api/applications/${applicationId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'Applied' }),
      });
      setStudents((prev) =>
        prev.map((s) =>
          s.primaryApplication?.id === applicationId
            ? {
                ...s,
                primaryApplication: { ...s.primaryApplication, status: 'Applied' },
              }
            : s
        )
      );
      onNotify('Application marked as Applied', 'success');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Unable to update application status.',
        'error'
      );
    }
  }

  function copyText(label: string, val: string) {
    if (!val) return;
    void navigator.clipboard?.writeText(val);
    onNotify(`${label} copied to clipboard`, 'info');
  }

  async function handleDownloadExtension() {
    try {
      await downloadCrmExtensionZip(getFreshToken);
      onNotify('Portal Scanner & Auto-Fill Extension (.zip) downloaded!', 'success');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Unable to download extension ZIP.',
        'error'
      );
    }
  }

  function toggleEditMode() {
    setEditMode((prev) => {
      const next = !prev;
      if (!next) {
        setSelectedStudentIds([]);
        setConfirmDeleteStudentId(null);
        setConfirmBulkDelete(false);
      }
      return next;
    });
  }

  function toggleStudentSelection(studentId: number) {
    setSelectedStudentIds((prev) =>
      prev.includes(studentId) ? prev.filter((id) => id !== studentId) : [...prev, studentId]
    );
  }

  function toggleSelectAllFiltered() {
    const visibleIds = filteredStudents.map((s) => s.id);
    const allSelected =
      visibleIds.length > 0 && visibleIds.every((id) => selectedStudentIds.includes(id));
    if (allSelected) {
      setSelectedStudentIds((prev) => prev.filter((id) => !visibleIds.includes(id)));
    } else {
      setSelectedStudentIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
    }
  }

  async function handleDeleteSingleStudent(student: StudentCardItem) {
    setDeletingStudentId(student.id);
    try {
      await apiFetch(`/api/students/${student.id}`, { method: 'DELETE' });
      setStudents((prev) => prev.filter((s) => s.id !== student.id));
      setSelectedStudentIds((prev) => prev.filter((id) => id !== student.id));
      setConfirmDeleteStudentId(null);
      if (revealed?.studentId === student.id) {
        setRevealed(null);
      }
      onNotify(`Deleted student file: ${student.fullName}.`, 'info');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Failed to delete student file.',
        'error'
      );
    } finally {
      setDeletingStudentId(null);
    }
  }

  async function handleBulkDeleteStudents() {
    if (selectedStudentIds.length === 0) return;
    setDeletingBulk(true);
    try {
      const resp = await apiFetch<{ ok: boolean; deletedIds: number[] }>(
        '/api/students/delete-bundle',
        {
          method: 'POST',
          body: JSON.stringify({ studentIds: selectedStudentIds }),
        }
      );
      const deletedSet = new Set(resp.deletedIds || selectedStudentIds);
      setStudents((prev) => prev.filter((s) => !deletedSet.has(s.id)));
      setSelectedStudentIds([]);
      setConfirmBulkDelete(false);
      setConfirmDeleteStudentId(null);
      if (revealed && deletedSet.has(revealed.studentId)) {
        setRevealed(null);
      }
      onNotify(
        `Deleted ${deletedSet.size} student file${deletedSet.size === 1 ? '' : 's'}.`,
        'info'
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Failed to delete selected student files.',
        'error'
      );
    } finally {
      setDeletingBulk(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header + Controls */}
      <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
        <div>
          <h1 className="font-serif-display text-2xl font-bold text-[#141414] dark:text-[#FFF0F6]">
            {studentTab === 'portal' ? 'Portal File Portfolios' : 'Student Portfolios'}
          </h1>
          <p className="text-sm text-[#2E1320] dark:text-[#E3AFC6]">
            {studentTab === 'portal'
              ? 'Student portfolios automatically collected and sent from university portals via the Chrome extension.'
              : 'Search, filter, inspect full 16-field portfolios, and launch university portals with on-demand credential decryption.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 self-start md:self-auto">
          <button
            type="button"
            onClick={toggleEditMode}
            className={`inline-flex items-center gap-2 rounded-lg border px-4 py-2.5 text-sm font-semibold shadow-xs transition ${
              editMode
                ? 'border-red-600 bg-red-600 text-white hover:bg-red-700'
                : 'border-[#141414]/35 bg-white text-[#141414] hover:border-[#141414] hover:bg-[#F5EE9D] dark:border-white/20 dark:bg-[#2A1421] dark:text-[#FFF0F6] dark:hover:border-[#EFE94E]'
            }`}
          >
            {editMode ? <Check className="h-4 w-4" /> : <Pencil className="h-4 w-4" />}
            <span>{editMode ? 'Done' : 'Edit'}</span>
          </button>
          <button
            type="button"
            onClick={() =>
              setStudentTab((prev) => (prev === 'portal' ? 'existing' : 'portal'))
            }
            className={`inline-flex items-center gap-2 rounded-lg border px-4 py-2.5 text-sm font-semibold shadow-xs transition ${
              studentTab === 'portal'
                ? 'border-[#141414] bg-[#EFE94E] text-[#141414] shadow'
                : 'border-[#141414]/35 bg-white text-[#141414] hover:border-[#141414] hover:bg-[#F5EE9D] dark:border-white/20 dark:bg-[#2A1421] dark:text-[#FFF0F6] dark:hover:border-[#EFE94E]'
            }`}
          >
            <Globe className="h-4 w-4" />
            <span>Portal File</span>
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                studentTab === 'portal'
                  ? 'border border-[#141414] bg-white text-[#141414]'
                  : 'bg-[#0B1F3A]/10 text-[#141414] dark:bg-white/10 dark:text-[#F5EE9D]'
              }`}
            >
              {portalStudents.length}
            </span>
          </button>
          <button
            type="button"
            onClick={onStartScan}
            className="inline-flex items-center gap-2 rounded-lg border-2 border-[#141414] bg-white px-4 py-2.5 text-sm font-semibold text-[#141414] shadow-[2px_2px_0_#141414] transition hover:bg-[#FEF9D7] dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414]"
          >
            <Plus className="h-4 w-4" />
            Scan New Student
          </button>
        </div>
      </div>

      {editMode && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50/85 px-4 py-3 text-xs dark:border-red-500/30 dark:bg-red-950/30">
          <div className="flex flex-wrap items-center gap-2.5 text-red-900 dark:text-red-100">
            <Trash2 className="h-4 w-4 text-red-600 dark:text-red-400" />
            <span className="font-semibold">
              Edit Mode Active — Select student files to delete individually or in bulk.
            </span>
            <span className="font-mono-tabular text-[11px] text-red-700 dark:text-red-300">
              {selectedStudentIds.length} selected
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {filteredStudents.length > 0 && (
              <button
                type="button"
                onClick={toggleSelectAllFiltered}
                className="rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-800 hover:bg-red-50 dark:border-red-500/40 dark:bg-[#2A1421] dark:text-red-200"
              >
                {filteredStudents.every((s) => selectedStudentIds.includes(s.id))
                  ? 'Clear Selection'
                  : `Select All (${filteredStudents.length})`}
              </button>
            )}

            {selectedStudentIds.length > 0 &&
              (confirmBulkDelete ? (
                <div className="inline-flex items-center gap-1.5 rounded-lg bg-white px-2.5 py-1 ring-1 ring-red-300 dark:bg-[#2A1421] dark:ring-red-500/40">
                  <span className="font-bold text-red-700 dark:text-red-300">
                    Delete {selectedStudentIds.length} student file
                    {selectedStudentIds.length === 1 ? '' : 's'}?
                  </span>
                  <button
                    type="button"
                    disabled={deletingBulk}
                    onClick={() => void handleBulkDeleteStudents()}
                    className="inline-flex items-center gap-1 rounded-md bg-red-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-red-700 disabled:opacity-50"
                  >
                    {deletingBulk && <Loader2 className="h-3 w-3 animate-spin" />}
                    <span>Confirm Delete</span>
                  </button>
                  <button
                    type="button"
                    disabled={deletingBulk}
                    onClick={() => setConfirmBulkDelete(false)}
                    className="rounded-md px-2 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/10"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmBulkDelete(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-bold text-white transition hover:bg-red-700"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Delete Selected ({selectedStudentIds.length})</span>
                </button>
              ))}

            <button
              type="button"
              onClick={toggleEditMode}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/15 dark:bg-[#2A1421] dark:text-slate-200"
            >
              <X className="h-3.5 w-3.5" />
              <span>Done</span>
            </button>
          </div>
        </div>
      )}

      {studentTab === 'portal' && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#141414]/50 bg-[#F5EE9D]/80 px-4 py-3 text-xs dark:bg-[#EFE94E]/15">
          <div className="flex items-center gap-2.5 text-[#141414] dark:text-[#FFF0F6]">
            <Globe className="h-4 w-4 text-[#141414]" />
            <span className="font-semibold">
              Portal File Mode — Showing students saved via Chrome Extension &ldquo;Save &amp; Send&rdquo;
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadDirectory(true)}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#141414]/35 bg-white px-3 py-1.5 text-xs font-semibold text-[#141414] hover:border-[#141414] disabled:opacity-50 dark:border-white/20 dark:bg-[#2A1421] dark:text-[#FFF0F6]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => void handleDownloadExtension()}
              className="inline-flex items-center gap-1.5 rounded-lg border-2 border-[#141414] bg-white px-3 py-1.5 text-xs font-semibold text-[#141414] shadow-[2px_2px_0_#141414] hover:bg-[#FEF9D7] dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414]"
            >
              <Download className="h-3.5 w-3.5" />
              Download Extension (.zip)
            </button>
            <button
              type="button"
              onClick={() => setStudentTab('existing')}
              className="rounded-lg border border-[#141414]/35 bg-white px-3 py-1.5 text-xs font-semibold text-[#2E1320] hover:text-[#141414] dark:border-white/20 dark:bg-[#2A1421] dark:text-[#E3AFC6]"
            >
              Back to Existing Students
            </button>
          </div>
        </div>
      )}

      {/* Filter Toolbar */}
      <div className="grid grid-cols-1 gap-3 rounded-xl border-2 border-[#141414] shadow-[3px_3px_0_#141414] bg-white p-4 md:grid-cols-12 dark:border-white/10 dark:bg-[#2A1421]">
        <div className="relative md:col-span-4">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#2E1320]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, passport no., or university..."
            className="w-full rounded-lg border border-[#141414]/30 bg-white py-2 pl-9 pr-3 text-sm text-[#141414] dark:border-white/15 dark:bg-[#190C14] dark:text-white"
          />
        </div>

        <div className="md:col-span-3">
          <select
            value={filterUni}
            onChange={(e) => setFilterUni(e.target.value)}
            aria-label="Filter by university"
            className="w-full rounded-lg border border-[#141414]/30 bg-white px-3 py-2 text-sm text-[#141414] dark:border-white/15 dark:bg-[#190C14] dark:text-white"
          >
            <option value="">All Universities</option>
            {universities.map((u) => (
              <option key={u.id} value={u.name}>
                {u.name}
              </option>
            ))}
          </select>
        </div>

        <div className="md:col-span-2">
          <select
            value={filterMajor}
            onChange={(e) => setFilterMajor(e.target.value)}
            aria-label="Filter by major"
            className="w-full rounded-lg border border-[#141414]/30 bg-white px-3 py-2 text-sm text-[#141414] dark:border-white/15 dark:bg-[#190C14] dark:text-white"
          >
            <option value="">All Majors</option>
            {majors.map((m) => (
              <option key={m.id} value={m.name}>
                {m.name}
              </option>
            ))}
          </select>
        </div>

        <div className="md:col-span-2">
          <div className="relative flex items-center">
            <Filter className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-[#2E1320]" />
            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              aria-label="Filter by status"
              className="w-full rounded-lg border border-[#141414]/30 bg-white py-2 pl-8 pr-2 text-sm text-[#141414] dark:border-white/15 dark:bg-[#190C14] dark:text-white"
            >
              <option value="">All Statuses</option>
              <option value="Draft">Draft</option>
              <option value="Applied">Applied</option>
              <option value="Offer">Offer</option>
              <option value="Rejected">Rejected</option>
            </select>
          </div>
        </div>

        <div className="flex items-center justify-end gap-1 md:col-span-1">
          <button
            type="button"
            onClick={() => setViewMode('grid')}
            aria-label="Grid view"
            className={`rounded-lg border p-2 ${
              viewMode === 'grid'
                ? 'border-[#141414] bg-white text-[#141414] shadow-[2px_2px_0_#141414] dark:bg-[#EFE94E] dark:text-[#141414]'
                : 'border-[#141414]/35 bg-[#FEF9D7]/75 text-[#141414] hover:bg-white dark:border-white/20 dark:bg-[#2A1421] dark:text-[#E3AFC6]'
            }`}
          >
            <Grid2x2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setViewMode('list')}
            aria-label="List view"
            className={`rounded-lg border p-2 ${
              viewMode === 'list'
                ? 'border-[#141414] bg-white text-[#141414] shadow-[2px_2px_0_#141414] dark:bg-[#EFE94E] dark:text-[#141414]'
                : 'border-[#141414]/35 bg-[#FEF9D7]/75 text-[#141414] hover:bg-white dark:border-white/20 dark:bg-[#2A1421] dark:text-[#E3AFC6]'
            }`}
          >
            <List className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Credentials Ready Drawer / Modal */}
      {revealed && (
        <motion.div
          initial={{ opacity: 0, y: -6 }}
          animate={{ opacity: 1, y: 0 }}
          className="rounded-xl border-2 border-[#141414] bg-white p-4 text-[#141414] shadow-[4px_4px_0_#141414]"
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-2 rounded-md border border-[#141414] bg-[#EFE94E] px-2.5 py-0.5 text-xs font-bold uppercase tracking-wider text-[#141414]">
                <KeyRound className="h-3.5 w-3.5" />
                Credentials Ready — {revealed.universityName} ({revealed.majorName})
              </div>
              <div className="mt-2 flex flex-wrap gap-3 text-sm">
                <div className="flex items-center gap-2 rounded-lg border border-[#141414] bg-white px-3 py-1.5 text-[#141414]">
                  <span className="text-xs font-semibold text-[#2E1320]">Username:</span>
                  <span className="font-mono-tabular font-bold">
                    {revealed.portalUsername || 'Not stored'}
                  </span>
                  {revealed.portalUsername && (
                    <button
                      type="button"
                      onClick={() => copyText('Portal username', revealed.portalUsername)}
                      className="text-[#141414] hover:text-[#141414]"
                      aria-label="Copy username"
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2 rounded-lg border border-[#141414] bg-white px-3 py-1.5 text-[#141414]">
                  <span className="text-xs font-semibold text-[#2E1320]">Password:</span>
                  <span className="font-mono-tabular font-bold">
                    {revealed.portalPassword || 'Not stored'}
                  </span>
                  {revealed.portalPassword && (
                    <button
                      type="button"
                      onClick={() => copyText('Portal password', revealed.portalPassword)}
                      className="text-[#141414] hover:text-[#141414]"
                      aria-label="Copy password"
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleDownloadExtension()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#141414] bg-[#F5EE9D] px-3 py-1.5 text-xs font-semibold text-[#141414] hover:bg-[#EFE94E]"
                title="Download once -> Unzip -> Chrome chrome://extensions -> Load unpacked"
              >
                <Download className="h-3.5 w-3.5" />
                Auto-Fill Extension (.zip)
              </button>
              {revealed.autofill && (
                <button
                  type="button"
                  onClick={() =>
                    copyText(
                      'Autofill JSON',
                      JSON.stringify(revealed.autofill, null, 2)
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#141414] bg-white px-3 py-1.5 text-xs font-semibold text-[#141414] hover:bg-[#FEF9D7]"
                >
                  <Copy className="h-3.5 w-3.5" />
                  Copy Autofill JSON
                </button>
              )}
              <button
                type="button"
                onClick={() => setCrossCheckStudentId(revealed.studentId)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#141414] bg-[#EFE94E] px-3 py-1.5 text-xs font-bold text-[#141414] hover:bg-[#e5df38]"
              >
                <ClipboardCheck className="h-3.5 w-3.5" />
                Cross-Check
              </button>
              <button
                type="button"
                onClick={() => handleMarkApplied(revealed.applicationId)}
                className="rounded-lg border border-[#141414] bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
              >
                Mark as Applied
              </button>
              {revealed.hasOfflineForms && (
                <button
                  type="button"
                  disabled={applyingId === revealed.applicationId}
                  onClick={() => void handleDownloadOfflineForApp(revealed.applicationId)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#141414] bg-white px-3 py-1.5 text-xs font-semibold text-[#141414] hover:bg-[#FEF9D7] disabled:opacity-60"
                >
                  {applyingId === revealed.applicationId ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Download className="h-3.5 w-3.5" />
                  )}
                  {applyingId === revealed.applicationId ? 'Auto-Filling...' : 'Offline Form'}
                </button>
              )}
              {(revealed.portalLaunchUrl || revealed.portalUrl) && (
                <a
                  href={revealed.portalLaunchUrl || revealed.portalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#141414] bg-[#0B1F3A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#16345d]"
                >
                  Open Portal <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}
              <button
                type="button"
                onClick={() => setRevealed(null)}
                className="rounded-lg border border-[#141414] bg-white px-3 py-1.5 text-xs font-semibold text-[#141414] hover:bg-[#FEF9D7]"
              >
                Dismiss
              </button>
            </div>
          </div>

          {revealed.extensionActive ? (
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#141414]/40 bg-emerald-100 px-3 py-1.5 text-[11px] font-semibold text-emerald-950">
              <span>
                ✓ Auto-Login Extension (v{revealed.extensionVersion}) active — User ID &amp; Password fill automatically on the portal tab (only type CAPTCHA if the portal asks for one).
              </span>
              {revealed.extensionVersion !== '1.4.0' && (
                <button
                  type="button"
                  onClick={() => void handleDownloadExtension()}
                  className="rounded border border-[#141414] bg-[#EFE94E] px-2 py-0.5 font-bold text-[#141414] hover:bg-[#e5df38]"
                >
                  Update Extension to v1.4.0 (.zip)
                </button>
              )}
            </div>
          ) : (
            <div className="mt-2.5 rounded-lg border border-[#141414] bg-[#F5EE9D] px-3.5 py-2.5 text-xs text-[#141414]">
              <p className="font-bold text-[#141414]">
                1-Time Chrome Extension Setup Required for Automatic Login:
              </p>
              <p className="mt-1 text-[11px] leading-relaxed">
                1. Click <strong>Auto-Fill Extension (.zip)</strong> above and unzip it &nbsp;→&nbsp; 2. Open{' '}
                <span className="font-mono-tabular rounded bg-white px-1 font-bold text-[#141414]">chrome://extensions</span> &amp; turn ON{' '}
                <strong>Developer mode</strong> &nbsp;→&nbsp; 3. Click <strong>Load unpacked</strong> and select the unzipped folder. Switch back here and click{' '}
                <strong>Open Portal</strong>!
              </p>
            </div>
          )}

          {(revealed.universityNotes ||
            (revealed.extraMeta && Object.keys(revealed.extraMeta).length > 0) ||
            (revealed.additionalAccounts && revealed.additionalAccounts.length > 0)) && (
            <div className="mt-3 space-y-1.5 rounded-lg border border-[#141414] bg-white p-3 text-xs text-[#141414]">
              {revealed.universityNotes && (
                <p>
                  <span className="rounded bg-[#EFE94E] px-1.5 py-0.5 font-bold text-[#141414]">Portal Note:</span>{' '}
                  {revealed.universityNotes}
                </p>
              )}
              {revealed.extraMeta && Object.keys(revealed.extraMeta).length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {Object.entries(revealed.extraMeta).map(([k, v]) => (
                    <span
                      key={k}
                      className="rounded border border-[#141414]/25 bg-white px-2 py-0.5 text-[11px] font-medium text-[#141414]"
                    >
                      {k}: {v}
                    </span>
                  ))}
                </div>
              )}
              {revealed.additionalAccounts && revealed.additionalAccounts.length > 0 && (
                <div className="space-y-1 pt-1 text-[11px] text-[#141414]">
                  <p className="font-bold text-[#141414]">Alternate Portal Logins:</p>
                  {revealed.additionalAccounts.map((acc, i) => (
                    <div key={i} className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold">{acc.label}:</span>
                      <span className="font-mono-tabular">{acc.username}</span> /{' '}
                      <span className="font-mono-tabular">{acc.password}</span>
                      {acc.notes && <span className="text-[#2E1320]">({acc.notes})</span>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {revealed.autofill && (
            <div className="mt-4 grid grid-cols-2 gap-2 border-t-2 border-[#141414]/20 pt-3 text-xs sm:grid-cols-4">
              {[
                ['1. Passport', revealed.autofill.passport.passportNumber],
                ['2. Surname', revealed.autofill.passport.surname],
                ['3. Given Name', revealed.autofill.passport.givenName],
                ['4. Nationality', revealed.autofill.passport.nationality],
                ['5. Birth Place', revealed.autofill.passport.placeOfBirth],
                ['6. DOB', revealed.autofill.passport.dateOfBirth],
                ['7. Issue Date', revealed.autofill.passport.issueDate],
                ['8. Expiry Date', revealed.autofill.passport.expiryDate],
                ['9. Phone', revealed.autofill.contact.phone],
                ['10. Email', revealed.autofill.contact.email],
                ['11. Address', revealed.autofill.contact.address],
                ['12. Father', revealed.autofill.parents.father.name],
                ['13. Mother', revealed.autofill.parents.mother.name],
                ['14. Institution', revealed.autofill.education.institutionName],
                ['15. Major', revealed.autofill.education.subjectMajor],
                ['16. Duration', revealed.autofill.education.duration],
              ].map(([lbl, val]) => (
                <button
                  key={lbl}
                  type="button"
                  onClick={() => copyText(lbl, val || '')}
                  className="flex flex-col items-start rounded-lg border border-[#141414]/35 bg-white px-2.5 py-1.5 text-left transition hover:bg-[#FEF9D7]"
                  title="Click to copy"
                >
                  <span className="text-[10px] font-bold text-[#141414]">{lbl}</span>
                  <span className="font-mono-tabular w-full truncate font-semibold text-[#141414]">
                    {val || '—'}
                  </span>
                </button>
              ))}
            </div>
          )}
        </motion.div>
      )}

      {/* Loading / Empty / Cards */}
      {loading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-52 animate-pulse rounded-xl border-2 border-[#141414] shadow-[3px_3px_0_#141414] bg-white/85 dark:border-white/10 dark:bg-[#2A1421]/80"
            />
          ))}
        </div>
      ) : filteredStudents.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-2 border-[#141414] bg-white shadow-[3px_3px_0_#141414] p-12 text-center dark:border-white/20 dark:bg-[#2A1421]/70">
          {studentTab === 'portal' ? (
            <>
              <Globe className="mx-auto mb-3 h-9 w-9 text-[#141414]" />
              <p className="font-serif-display text-lg font-semibold text-[#141414] dark:text-[#FFF0F6]">
                No Portal Files Saved Yet
              </p>
              <p className="mx-auto mt-1 max-w-md text-sm text-[#2E1320] dark:text-[#E3AFC6]">
                Open your university portal pages in Chrome, click <strong>Scan Now</strong> on each page, then click{' '}
                <strong>Save &amp; Send</strong> — scanned students will appear here automatically.
              </p>
              <button
                type="button"
                onClick={() => void handleDownloadExtension()}
                className="mt-4 inline-flex items-center gap-2 rounded-lg bg-[#0B1F3A] px-4 py-2 text-sm font-semibold text-white dark:bg-[#FF8EB4] dark:text-[#141414]"
              >
                <Download className="h-4 w-4" />
                Download Portal Scanner Extension (.zip)
              </button>
            </>
          ) : (
            <>
              <p className="font-serif-display text-lg font-semibold text-[#141414] dark:text-[#FFF0F6]">
                No matching student portfolios
              </p>
              <p className="mt-1 text-sm text-[#2E1320] dark:text-[#E3AFC6]">
                Upload passport, application form, and transcripts in Scan Documents to create a new student portfolio.
              </p>
              <button
                type="button"
                onClick={onStartScan}
                className="mt-4 inline-flex items-center gap-2 rounded-lg bg-[#EFE94E] px-4 py-2 text-sm font-semibold text-[#141414]"
              >
                <Plus className="h-4 w-4" />
                Scan First Student
              </button>
            </>
          )}
        </div>
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          {filteredStudents.map((s) => {
            const app = s.primaryApplication;
            const status = app?.status || 'Draft';
            const isSelected = selectedStudentIds.includes(s.id);
            const isConfirmingDel = confirmDeleteStudentId === s.id;
            const isDeleting = deletingStudentId === s.id;
            return (
              <motion.div
                key={s.id}
                layout
                whileHover={{ y: -2 }}
                className={`flex flex-col justify-between rounded-xl border p-5 shadow-xs transition ${
                  editMode && isSelected
                    ? 'border-red-500 bg-red-50/30 dark:border-red-400/70 dark:bg-red-950/20'
                    : 'border-2 border-[#141414] shadow-[3px_3px_0_#141414] bg-white hover:border-[#141414]/60 dark:border-white/10 dark:bg-[#2A1421]'
                }`}
              >
                {/* Exact Card Field Order: 1. Passport Number -> 2. Student Name -> 3. University Name -> 4. Major Name -> 5. Apply button */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {editMode && (
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleStudentSelection(s.id)}
                          aria-label={`Select ${s.fullName}`}
                          className="h-4 w-4 cursor-pointer rounded border-[#141414]/30 accent-red-600"
                        />
                      )}
                      <span className="font-mono-tabular rounded bg-[#F5EE9D] px-2.5 py-1 text-xs font-semibold tracking-wide text-[#141414] dark:bg-[#190C14] dark:text-[#EFE94E]">
                        {s.passportNumber || 'NO PASSPORT'}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_BADGE[status]}`}
                      >
                        {status}
                      </span>
                      {editMode && (
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmDeleteStudentId((prev) => (prev === s.id ? null : s.id))
                          }
                          aria-label={`Delete ${s.fullName}`}
                          title={`Delete ${s.fullName}`}
                          className="rounded-lg p-1 text-red-500 transition hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-950/40"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <StudentPhotoThumb
                      src={
                        s.photoUrl
                          ? `${s.photoUrl}${idToken ? `&token=${encodeURIComponent(idToken)}` : ''}`
                          : undefined
                      }
                      name={s.fullName}
                      size="card"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        editMode ? toggleStudentSelection(s.id) : onSelectStudent(s.id)
                      }
                      className="text-left font-serif-display text-lg font-bold text-[#141414] hover:text-[#0B1F3A] hover:underline dark:text-[#FFF0F6]"
                    >
                      {s.fullName}
                    </button>
                  </div>

                  <div className="space-y-1 border-t border-[#141414]/20 pt-3 text-sm dark:border-white/10">
                    <p className="font-medium text-[#141414] dark:text-[#FFF0F6]">
                      {app?.universityName || 'Unassigned University'}
                    </p>
                    <p className="text-xs text-[#2E1320] dark:text-[#E3AFC6]">
                      {app?.majorName || 'Unassigned Major'}
                    </p>
                    {app && !app.portalUrl && !app.hasCredentials && (
                      <p className="text-[11px] font-semibold text-[#141414] dark:text-[#F5EE9D]">
                        Offline Form Only (No Portal)
                      </p>
                    )}
                  </div>
                </div>

                {editMode && isConfirmingDel ? (
                  <div className="mt-5 flex items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 dark:border-red-500/30 dark:bg-red-950/40">
                    <span className="text-xs font-semibold text-red-800 dark:text-red-200">
                      Delete this student file?
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isDeleting}
                        onClick={() => void handleDeleteSingleStudent(s)}
                        className="inline-flex items-center gap-1 rounded-md bg-red-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-red-700 disabled:opacity-50"
                      >
                        {isDeleting && <Loader2 className="h-3 w-3 animate-spin" />}
                        <span>Delete</span>
                      </button>
                      <button
                        type="button"
                        disabled={isDeleting}
                        onClick={() => setConfirmDeleteStudentId(null)}
                        className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 dark:border-white/15 dark:bg-[#2A1421] dark:text-slate-200"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-5 flex items-center gap-2">
                    <button
                      type="button"
                      disabled={applyingId === app?.id}
                      onClick={() => handleApplyClick(s)}
                      className="inline-flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg bg-[#0B1F3A] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#16345d] disabled:opacity-60 dark:bg-[#FF8EB4] dark:text-[#141414] dark:hover:bg-[#ff9ec0]"
                    >
                      {applyingId === app?.id ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : app && !app.portalUrl && !app.hasCredentials ? (
                        <Download className="h-4 w-4" />
                      ) : (
                        <ExternalLink className="h-4 w-4" />
                      )}
                      {applyingId === app?.id
                        ? app && !app.portalUrl && !app.hasCredentials
                          ? 'Auto-Filling...'
                          : 'Decrypting...'
                        : 'Apply'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setCrossCheckStudentId(s.id)}
                      aria-label={`Pre-submission cross-check for ${s.fullName}`}
                      title="Pre-Submission Cross-Check (JPG / PDF)"
                      className="inline-flex items-center justify-center rounded-lg border border-[#141414] bg-white px-3 py-2 text-sm font-medium text-[#103945] transition hover:bg-[#F5EE9D] dark:border-white/15 dark:bg-[#190C14] dark:text-[#EFE94E] dark:hover:bg-white/10"
                    >
                      <ClipboardCheck className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onSelectStudent(s.id)}
                      aria-label="Inspect full portfolio"
                      className="inline-flex items-center justify-center rounded-lg border border-[#141414] bg-white px-3 py-2 text-sm font-medium text-[#141414] transition hover:bg-[#F5EE9D] dark:border-white/15 dark:bg-[#190C14] dark:text-[#FFF0F6] dark:hover:bg-white/10"
                    >
                      <Eye className="h-4 w-4" />
                    </button>
                    {editMode && (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteStudentId(s.id)}
                        aria-label={`Delete ${s.fullName}`}
                        className="inline-flex items-center justify-center gap-1 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 transition hover:bg-red-100 dark:border-red-500/30 dark:bg-red-950/35 dark:text-red-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>Delete</span>
                      </button>
                    )}
                  </div>
                )}
              </motion.div>
            );
          })}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border-2 border-[#141414] shadow-[3px_3px_0_#141414] bg-white dark:border-white/10 dark:bg-[#2A1421]">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-[#141414]/20 bg-[#F5EE9D] text-xs font-semibold uppercase tracking-wider text-[#2E1320] dark:border-white/10 dark:bg-[#190C14] dark:text-[#E3AFC6]">
              <tr>
                {editMode && (
                  <th className="w-10 px-4 py-3">
                    <input
                      type="checkbox"
                      checked={
                        filteredStudents.length > 0 &&
                        filteredStudents.every((s) => selectedStudentIds.includes(s.id))
                      }
                      onChange={toggleSelectAllFiltered}
                      aria-label="Select all students"
                      className="h-4 w-4 cursor-pointer rounded accent-red-600"
                    />
                  </th>
                )}
                <th className="px-4 py-3">Passport Number</th>
                <th className="px-4 py-3">Student Name</th>
                <th className="px-4 py-3">University Name</th>
                <th className="px-4 py-3">Major Name</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#141414]/15 bg-white dark:divide-white/10 dark:bg-[#2A1421]">
              {filteredStudents.map((s) => {
                const app = s.primaryApplication;
                const status = app?.status || 'Draft';
                const isSelected = selectedStudentIds.includes(s.id);
                const isConfirmingDel = confirmDeleteStudentId === s.id;
                const isDeleting = deletingStudentId === s.id;
                return (
                  <tr
                    key={s.id}
                    className={
                      editMode && isSelected
                        ? 'bg-red-50/40 dark:bg-red-950/20'
                        : 'hover:bg-white dark:hover:bg-white/5'
                    }
                  >
                    {editMode && (
                      <td className="px-4 py-3">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleStudentSelection(s.id)}
                          aria-label={`Select ${s.fullName}`}
                          className="h-4 w-4 cursor-pointer rounded accent-red-600"
                        />
                      </td>
                    )}
                    <td className="font-mono-tabular px-4 py-3 font-medium">
                      {s.passportNumber || '—'}
                    </td>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => onSelectStudent(s.id)}
                        className="inline-flex items-center gap-2.5 font-semibold text-[#141414] hover:text-[#0B1F3A] hover:underline dark:text-[#FFF0F6]"
                      >
                        <StudentPhotoThumb
                          src={
                            s.photoUrl
                              ? `${s.photoUrl}${idToken ? `&token=${encodeURIComponent(idToken)}` : ''}`
                              : undefined
                          }
                          name={s.fullName}
                          size="row"
                        />
                        <span>{s.fullName}</span>
                      </button>
                    </td>
                    <td className="px-4 py-3">
                      <span>{app?.universityName || '—'}</span>
                      {app && !app.portalUrl && !app.hasCredentials && (
                        <span className="ml-2 rounded bg-[#F5EE9D] px-1.5 py-0.5 text-[10px] font-semibold text-[#141414] dark:text-[#F5EE9D]">
                          Offline Only
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-[#2E1320] dark:text-[#E3AFC6]">
                      {app?.majorName || '—'}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_BADGE[status]}`}
                      >
                        {status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        {editMode && isConfirmingDel ? (
                          <>
                            <button
                              type="button"
                              disabled={isDeleting}
                              onClick={() => void handleDeleteSingleStudent(s)}
                              className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-red-700 disabled:opacity-50"
                            >
                              {isDeleting && <Loader2 className="h-3 w-3 animate-spin" />}
                              <span>Confirm</span>
                            </button>
                            <button
                              type="button"
                              disabled={isDeleting}
                              onClick={() => setConfirmDeleteStudentId(null)}
                              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-600 dark:border-white/15 dark:text-slate-300"
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              disabled={applyingId === app?.id}
                              onClick={() => handleApplyClick(s)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[#0B1F3A] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-60 dark:bg-[#FF8EB4] dark:text-[#141414]"
                            >
                              {applyingId === app?.id && (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              )}
                              {applyingId === app?.id
                                ? app && !app.portalUrl && !app.hasCredentials
                                  ? 'Auto-Filling...'
                                  : 'Decrypting...'
                                : 'Apply'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setCrossCheckStudentId(s.id)}
                              title="Pre-Submission Cross-Check (JPG / PDF)"
                              className="inline-flex items-center gap-1 rounded-lg border border-[#103945]/25 px-2.5 py-1.5 text-xs font-semibold text-[#103945] hover:bg-[#F5EE9D] dark:border-[#E9AA35]/35 dark:text-[#E9AA35] dark:hover:bg-white/10"
                            >
                              <ClipboardCheck className="h-3.5 w-3.5" />
                              <span>Cross-Check</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => onSelectStudent(s.id)}
                              className="rounded-lg border border-[#141414]/30 px-2.5 py-1.5 text-xs dark:border-white/15"
                            >
                              Details
                            </button>
                            {editMode && (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteStudentId(s.id)}
                                className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100 dark:border-red-500/30 dark:bg-red-950/40 dark:text-red-300"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                <span>Delete</span>
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <CrossCheckModal
        studentId={crossCheckStudentId}
        onClose={() => setCrossCheckStudentId(null)}
        onNotify={onNotify}
      />
    </div>
  );
}
