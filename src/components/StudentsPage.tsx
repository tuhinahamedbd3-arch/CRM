import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  Archive,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Copy,
  Download,
  ExternalLink,
  Eye,
  Filter,
  Grid2x2,
  KeyRound,
  List,
  Loader2,
  Pencil,
  Plus,
  RotateCcw,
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
import {
  APPLICATION_STATUS_OPTIONS,
  type ApplicationStatus,
  type MajorItem,
  type StudentCardItem,
  type TrashStudentItem,
  type UniversityItem,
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

const STATUS_SELECT_CLS: Record<ApplicationStatus, string> = {
  Draft:
    'border-slate-300/80 bg-slate-100/90 text-slate-700 dark:border-white/15 dark:bg-slate-800/85 dark:text-slate-200',
  Applied:
    'border-blue-300/80 bg-blue-100/90 text-blue-800 dark:border-blue-500/40 dark:bg-blue-900/50 dark:text-blue-200',
  Submitted:
    'border-indigo-300/80 bg-indigo-100/90 text-indigo-800 dark:border-indigo-500/40 dark:bg-indigo-900/50 dark:text-indigo-200',
  'Pre admission':
    'border-amber-300/80 bg-amber-100/90 text-amber-900 dark:border-amber-500/40 dark:bg-amber-900/50 dark:text-amber-200',
  'Admission letter':
    'border-emerald-300/80 bg-emerald-100/90 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-900/50 dark:text-emerald-200',
  'Admission+jw':
    'border-teal-300/80 bg-teal-100/90 text-teal-800 dark:border-teal-500/40 dark:bg-teal-900/50 dark:text-teal-200',
  Offer:
    'border-[#141414]/35 bg-[#EFE94E] text-[#141414] dark:border-[#EFE94E]/45 dark:bg-[#EFE94E]/20 dark:text-[#F5EE9D]',
  Rejected:
    'border-red-300/80 bg-red-100/90 text-red-800 dark:border-red-500/40 dark:bg-red-900/45 dark:text-red-200',
};

const PAGE_LIMIT = 24;

function escapeCsvCell(value: string): string {
  const s = String(value ?? '');
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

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
      : 'h-10 w-8 rounded-lg text-[11px]';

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
      loading="lazy"
      decoding="async"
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
  const [serverFilterOptions, setServerFilterOptions] = useState<{
    universities: string[];
    majors: string[];
  }>({ universities: [], majors: [] });
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [filterUni, setFilterUni] = useState('');
  const [filterMajor, setFilterMajor] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [applyBucket, setApplyBucket] = useState<'' | 'need_to_apply' | 'applied'>('');
  const [bucketCounts, setBucketCounts] = useState<{
    all: number;
    needToApply: number;
    applied: number;
  }>({ all: 0, needToApply: 0, applied: 0 });
  const [page, setPage] = useState(1);
  const [totalStudents, setTotalStudents] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [trashCount, setTrashCount] = useState(0);

  const [applyingId, setApplyingId] = useState<number | null>(null);
  const [updatingStatusAppId, setUpdatingStatusAppId] = useState<number | null>(null);
  const [revealed, setRevealed] = useState<RevealedCredentials | null>(null);
  const [editMode, setEditMode] = useState(false);
  const [selectedStudentIds, setSelectedStudentIds] = useState<number[]>([]);
  const [bulkStatus, setBulkStatus] = useState<ApplicationStatus>('Applied');
  const [applyingBulkStatus, setApplyingBulkStatus] = useState(false);
  const [confirmDeleteStudentId, setConfirmDeleteStudentId] = useState<number | null>(null);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [deletingStudentId, setDeletingStudentId] = useState<number | null>(null);
  const [deletingBulk, setDeletingBulk] = useState(false);
  const [crossCheckStudentId, setCrossCheckStudentId] = useState<number | null>(null);

  const [showTrashModal, setShowTrashModal] = useState(false);
  const [trashItems, setTrashItems] = useState<TrashStudentItem[]>([]);
  const [loadingTrash, setLoadingTrash] = useState(false);
  const [restoringId, setRestoringId] = useState<number | null>(null);
  const [confirmPurgeId, setConfirmPurgeId] = useState<number | null>(null);
  const [purgingId, setPurgingId] = useState<number | null>(null);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedSearch(search.trim());
    }, 250);
    return () => window.clearTimeout(t);
  }, [search]);

  useEffect(() => {
    setPage(1);
  }, [debouncedSearch, filterUni, filterMajor, filterStatus, applyBucket]);

  const loadReferenceLists = useCallback(async () => {
    try {
      const [uRes, mRes] = await Promise.all([
        apiFetch<{ universities: UniversityItem[] }>('/api/universities'),
        apiFetch<{ majors: MajorItem[] }>('/api/majors'),
      ]);
      setUniversities(uRes.universities || []);
      setMajors(mRes.majors || []);
    } catch {
      // Non-fatal fallback; server filter options still populate dropdowns
    }
  }, [apiFetch]);

  const loadDirectory = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const params = new URLSearchParams({
          page: String(page),
          limit: String(PAGE_LIMIT),
        });
        if (debouncedSearch) params.set('search', debouncedSearch);
        if (filterUni) params.set('university', filterUni);
        if (filterMajor) params.set('major', filterMajor);
        if (filterStatus) params.set('status', filterStatus);
        if (applyBucket) params.set('applyBucket', applyBucket);

        const sRes = await apiFetch<{
          students: StudentCardItem[];
          total?: number;
          page?: number;
          totalPages?: number;
          trashCount?: number;
          counts?: { all: number; needToApply: number; applied: number };
          filters?: { universities: string[]; majors: string[] };
        }>(`/api/students?${params.toString()}`);

        setStudents(sRes.students || []);
        setTotalStudents(sRes.total ?? (sRes.students?.length || 0));
        setTotalPages(Math.max(1, sRes.totalPages ?? 1));
        if (typeof sRes.page === 'number' && sRes.page !== page) {
          setPage(sRes.page);
        }
        if (typeof sRes.trashCount === 'number') {
          setTrashCount(sRes.trashCount);
        }
        if (sRes.counts) {
          setBucketCounts(sRes.counts);
        }
        if (sRes.filters) {
          setServerFilterOptions(sRes.filters);
        }
      } catch (err) {
        onNotify(
          err instanceof Error ? err.message : 'Failed to load student directory.',
          'error'
        );
      } finally {
        setLoading(false);
      }
    },
    [apiFetch, applyBucket, debouncedSearch, filterMajor, filterStatus, filterUni, onNotify, page]
  );

  useEffect(() => {
    void loadReferenceLists();
  }, [loadReferenceLists]);

  useEffect(() => {
    void loadDirectory(false);
    const onUpdated = () => {
      void loadDirectory(true);
      void loadReferenceLists();
    };
    window.addEventListener('crm-students-updated', onUpdated);
    return () => window.removeEventListener('crm-students-updated', onUpdated);
  }, [loadDirectory, loadReferenceLists]);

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

  const universityFilterOptions = useMemo(() => {
    const names = new Set<string>([
      ...universities.map((u) => u.name),
      ...(serverFilterOptions.universities || []),
    ]);
    return Array.from(names).filter(Boolean).sort();
  }, [universities, serverFilterOptions.universities]);

  const majorFilterOptions = useMemo(() => {
    const names = new Set<string>([
      ...majors.map((m) => m.name),
      ...(serverFilterOptions.majors || []),
    ]);
    return Array.from(names).filter(Boolean).sort();
  }, [majors, serverFilterOptions.majors]);

  const filteredStudents = useMemo(
    () => students.filter((s) => s.portfolioSource !== 'portal_extension'),
    [students]
  );

  async function handleApplyClick(student: StudentCardItem) {
    const app = student.primaryApplication;
    if (!app) {
      onSelectStudent(student.id);
      return;
    }
    if (app.status === 'Applied') {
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
      window.dispatchEvent(new CustomEvent('crm-students-updated'));
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Unable to update application status.',
        'error'
      );
    }
  }

  async function handleQuickStatusChange(
    applicationId: number,
    nextStatus: ApplicationStatus
  ) {
    const prevStudent = students.find((s) => s.primaryApplication?.id === applicationId);
    const prevStatus = prevStudent?.primaryApplication?.status || 'Draft';
    if (prevStatus === nextStatus) return;

    setUpdatingStatusAppId(applicationId);
    setStudents((prev) =>
      prev.map((s) =>
        s.primaryApplication?.id === applicationId
          ? {
              ...s,
              primaryApplication: { ...s.primaryApplication, status: nextStatus },
            }
          : s
      )
    );

    try {
      await apiFetch(`/api/applications/${applicationId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      onNotify(`Status updated to ${nextStatus}`, 'success');
      window.dispatchEvent(new CustomEvent('crm-students-updated'));
    } catch (err) {
      setStudents((prev) =>
        prev.map((s) =>
          s.primaryApplication?.id === applicationId
            ? {
                ...s,
                primaryApplication: { ...s.primaryApplication, status: prevStatus },
              }
            : s
        )
      );
      onNotify(
        err instanceof Error ? err.message : 'Unable to update application status.',
        'error'
      );
    } finally {
      setUpdatingStatusAppId(null);
    }
  }

  async function handleBulkStatusApply() {
    if (selectedStudentIds.length === 0) return;
    setApplyingBulkStatus(true);
    try {
      await apiFetch('/api/applications/bulk-status', {
        method: 'POST',
        body: JSON.stringify({
          studentIds: selectedStudentIds,
          status: bulkStatus,
        }),
      });
      const selectedSet = new Set(selectedStudentIds);
      setStudents((prev) =>
        prev.map((s) =>
          selectedSet.has(s.id) && s.primaryApplication
            ? {
                ...s,
                primaryApplication: { ...s.primaryApplication, status: bulkStatus },
              }
            : s
        )
      );
      onNotify(
        `Updated ${selectedStudentIds.length} student application${selectedStudentIds.length === 1 ? '' : 's'} to ${bulkStatus}.`,
        'success'
      );
      window.dispatchEvent(new CustomEvent('crm-students-updated'));
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Failed to update statuses in bulk.',
        'error'
      );
    } finally {
      setApplyingBulkStatus(false);
    }
  }

  function handleExportSelectedCsv() {
    const selectedSet = new Set(selectedStudentIds);
    const rowsToExport =
      selectedStudentIds.length > 0
        ? filteredStudents.filter((s) => selectedSet.has(s.id))
        : filteredStudents;
    if (rowsToExport.length === 0) {
      onNotify('No student rows selected to export.', 'info');
      return;
    }

    const headers = [
      'Passport Number',
      'Full Name',
      'Nationality',
      'University',
      'Major',
      'Status',
      'Readiness',
      'Email',
      'Phone',
      'Created At',
    ];
    const lines = [
      headers.map(escapeCsvCell).join(','),
      ...rowsToExport.map((s) => {
        const app = s.primaryApplication;
        const readinessTxt = s.readiness
          ? `${s.readiness.readyCount}/${s.readiness.totalCount}${
              s.readiness.missingLabels.length > 0
                ? ` (Missing: ${s.readiness.missingLabels.join('; ')})`
                : ''
            }`
          : '';
        return [
          s.passportNumber || '',
          s.fullName || '',
          s.nationality || '',
          app?.universityName || '',
          app?.majorName || '',
          app?.status || 'Draft',
          readinessTxt,
          s.email || '',
          s.phone || '',
          s.createdAt || '',
        ]
          .map(escapeCsvCell)
          .join(',');
      }),
    ];

    const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `student-portfolios-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    onNotify(`Exported ${rowsToExport.length} student record(s) to CSV.`, 'success');
  }

  async function openTrashModal() {
    setShowTrashModal(true);
    setConfirmPurgeId(null);
    setLoadingTrash(true);
    try {
      const resp = await apiFetch<{ students: TrashStudentItem[] }>('/api/students/trash');
      setTrashItems(resp.students || []);
      setTrashCount((resp.students || []).length);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load Trash.', 'error');
    } finally {
      setLoadingTrash(false);
    }
  }

  async function handleRestoreStudent(item: TrashStudentItem) {
    setRestoringId(item.id);
    try {
      await apiFetch(`/api/students/${item.id}/restore`, { method: 'POST' });
      setTrashItems((prev) => prev.filter((t) => t.id !== item.id));
      setTrashCount((c) => Math.max(0, c - 1));
      onNotify(`Restored ${item.fullName} from Trash.`, 'success');
      void loadDirectory(true);
      window.dispatchEvent(new Event('crm-students-updated'));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to restore student.', 'error');
    } finally {
      setRestoringId(null);
    }
  }

  async function handlePurgeStudentPermanently(item: TrashStudentItem) {
    setPurgingId(item.id);
    try {
      await apiFetch(`/api/students/${item.id}/permanent`, { method: 'DELETE' });
      setTrashItems((prev) => prev.filter((t) => t.id !== item.id));
      setTrashCount((c) => Math.max(0, c - 1));
      setConfirmPurgeId(null);
      onNotify(`Permanently deleted ${item.fullName}.`, 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to purge student.', 'error');
    } finally {
      setPurgingId(null);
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
      setTrashCount((c) => c + 1);
      setTotalStudents((t) => Math.max(0, t - 1));
      if (revealed?.studentId === student.id) {
        setRevealed(null);
      }
      onNotify(`Moved ${student.fullName} to 30-day Trash.`, 'info');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Failed to move student to Trash.',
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
      setTrashCount((c) => c + deletedSet.size);
      setTotalStudents((t) => Math.max(0, t - deletedSet.size));
      if (revealed && deletedSet.has(revealed.studentId)) {
        setRevealed(null);
      }
      onNotify(
        `Moved ${deletedSet.size} student file${deletedSet.size === 1 ? '' : 's'} to 30-day Trash.`,
        'info'
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Failed to move selected files to Trash.',
        'error'
      );
    } finally {
      setDeletingBulk(false);
    }
  }

  const startIdx = totalStudents === 0 ? 0 : (page - 1) * PAGE_LIMIT + 1;
  const endIdx = Math.min(totalStudents, page * PAGE_LIMIT);

  return (
    <div className="space-y-6">
      {/* Header + Controls */}
      <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
        <div>
          <h1 className="font-serif-display text-2xl font-bold text-[#141414] dark:text-[#FFF0F6]">
            Student Portfolios
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 self-start md:self-auto">
          <button
            type="button"
            onClick={() => void openTrashModal()}
            className="neu-pill inline-flex cursor-pointer items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-[#1E293B] hover:text-[#991B1B] dark:text-[#FFF0F6] dark:hover:text-[#FDA4AF]"
          >
            <Archive className="h-4 w-4" />
            <span className="tabular-nums">Trash ({trashCount})</span>
          </button>
          <button
            type="button"
            onClick={toggleEditMode}
            className={`inline-flex cursor-pointer items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition ${
              editMode
                ? 'bg-red-600 text-white shadow-[4px_4px_10px_rgba(145,160,185,0.45)] hover:bg-red-700'
                : 'neu-pill text-[#1E293B] dark:text-[#FFF0F6]'
            }`}
          >
            {editMode ? <Check className="h-4 w-4" /> : <Pencil className="h-4 w-4" />}
            <span>{editMode ? 'Done' : 'Edit'}</span>
          </button>
        </div>
      </div>

      {editMode && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50/85 px-4 py-3 text-xs dark:border-red-500/30 dark:bg-red-950/30">
          <div className="flex flex-wrap items-center gap-2.5 text-red-900 dark:text-red-100">
            <Trash2 className="h-4 w-4 text-red-600 dark:text-red-400" />
            <span className="font-semibold">
              Bulk Actions Active — Update status, export CSV, or move portfolios to 30-day Trash.
            </span>
            <span className="font-mono-tabular text-[11px] font-bold text-red-700 dark:text-red-300">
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
                  : `Select Page (${filteredStudents.length})`}
              </button>
            )}

            {selectedStudentIds.length > 0 && (
              <>
                <div className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white p-1 dark:border-white/15 dark:bg-[#2A1421]">
                  <select
                    value={bulkStatus}
                    onChange={(e) => setBulkStatus(e.target.value as ApplicationStatus)}
                    aria-label="Bulk status target"
                    className="rounded bg-transparent px-2 py-0.5 text-xs font-semibold text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                  >
                    {APPLICATION_STATUS_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={applyingBulkStatus}
                    onClick={() => void handleBulkStatusApply()}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-[#7F1D1D] px-2.5 py-1 text-xs font-bold text-white hover:bg-[#991B1B] disabled:opacity-50"
                  >
                    {applyingBulkStatus && <Loader2 className="h-3 w-3 animate-spin" />}
                    <span>Apply Status</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleExportSelectedCsv}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-[#1E293B] hover:bg-slate-50 dark:border-white/15 dark:bg-[#2A1421] dark:text-[#FFF0F6]"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Export CSV ({selectedStudentIds.length})</span>
                </button>
              </>
            )}

            {selectedStudentIds.length > 0 &&
              (confirmBulkDelete ? (
                <div className="inline-flex items-center gap-1.5 rounded-lg bg-white px-2.5 py-1 ring-1 ring-red-300 dark:bg-[#2A1421] dark:ring-red-500/40">
                  <span className="font-bold text-red-700 dark:text-red-300">
                    Move {selectedStudentIds.length} file
                    {selectedStudentIds.length === 1 ? '' : 's'} to Trash?
                  </span>
                  <button
                    type="button"
                    disabled={deletingBulk}
                    onClick={() => void handleBulkDeleteStudents()}
                    className="inline-flex items-center gap-1 rounded-md bg-red-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-red-700 disabled:opacity-50"
                  >
                    {deletingBulk && <Loader2 className="h-3 w-3 animate-spin" />}
                    <span>Move to Trash</span>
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
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-bold text-white transition hover:bg-red-700"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Trash Selected ({selectedStudentIds.length})</span>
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

      {/* Left Quick-Filter Rail (Need to Apply / Applied) + Main Directory Column */}
      <div className="flex flex-col gap-5 xl:flex-row xl:items-start">
        <aside
          aria-label="Application status quick filters"
          className="w-full shrink-0 xl:sticky xl:top-6 xl:w-[215px]"
        >
          <div className="neu-card rounded-2xl p-3.5 space-y-2.5">
            <button
              type="button"
              onClick={() => {
                setFilterStatus('');
                setApplyBucket((prev) => (prev === 'need_to_apply' ? '' : 'need_to_apply'));
              }}
              aria-pressed={applyBucket === 'need_to_apply'}
              className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl border px-3.5 py-3 text-left transition ${
                applyBucket === 'need_to_apply'
                  ? 'border-[#7F1D1D] bg-gradient-to-r from-[#7F1D1D] to-[#991B1B] text-white shadow-sm dark:border-[#9F1239] dark:from-[#881337] dark:to-[#9F1239]'
                  : 'border-slate-200/90 bg-white text-[#1E293B] hover:border-[#7F1D1D]/45 hover:bg-[#FFF5F5] dark:border-white/12 dark:bg-[#200E18] dark:text-[#FFF0F6] dark:hover:border-[#FDA4AF]/40 dark:hover:bg-[#3A192A]'
              }`}
            >
              <div className="min-w-0">
                <p className="text-sm font-bold leading-tight">Need to Apply</p>
                <p
                  className={`mt-0.5 text-[11px] ${
                    applyBucket === 'need_to_apply'
                      ? 'text-white/80'
                      : 'text-[#64748B] dark:text-[#E3AFC6]'
                  }`}
                >
                  Unapplied files
                </p>
              </div>
              <span
                className={`tabular-nums rounded-lg px-2 py-0.5 text-xs font-bold ${
                  applyBucket === 'need_to_apply'
                    ? 'bg-white/20 text-white'
                    : 'bg-amber-100 text-amber-900 dark:bg-amber-900/45 dark:text-amber-200'
                }`}
              >
                {bucketCounts.needToApply}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setFilterStatus('');
                setApplyBucket((prev) => (prev === 'applied' ? '' : 'applied'));
              }}
              aria-pressed={applyBucket === 'applied'}
              className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl border px-3.5 py-3 text-left transition ${
                applyBucket === 'applied'
                  ? 'border-[#7F1D1D] bg-gradient-to-r from-[#7F1D1D] to-[#991B1B] text-white shadow-sm dark:border-[#9F1239] dark:from-[#881337] dark:to-[#9F1239]'
                  : 'border-slate-200/90 bg-white text-[#1E293B] hover:border-[#7F1D1D]/45 hover:bg-[#FFF5F5] dark:border-white/12 dark:bg-[#200E18] dark:text-[#FFF0F6] dark:hover:border-[#FDA4AF]/40 dark:hover:bg-[#3A192A]'
              }`}
            >
              <div className="min-w-0">
                <p className="text-sm font-bold leading-tight">Applied</p>
                <p
                  className={`mt-0.5 text-[11px] ${
                    applyBucket === 'applied'
                      ? 'text-white/80'
                      : 'text-[#64748B] dark:text-[#E3AFC6]'
                  }`}
                >
                  Applied files
                </p>
              </div>
              <span
                className={`tabular-nums rounded-lg px-2 py-0.5 text-xs font-bold ${
                  applyBucket === 'applied'
                    ? 'bg-white/20 text-white'
                    : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/45 dark:text-emerald-200'
                }`}
              >
                {bucketCounts.applied}
              </span>
            </button>

            {applyBucket !== '' && (
              <button
                type="button"
                onClick={() => setApplyBucket('')}
                className="w-full cursor-pointer rounded-lg border border-slate-200/80 py-1.5 text-center text-xs font-semibold text-[#475569] transition hover:bg-slate-50 dark:border-white/10 dark:text-[#E3AFC6] dark:hover:bg-white/5"
              >
                Show All ({bucketCounts.all})
              </button>
            )}
          </div>
        </aside>

        <div className="min-w-0 flex-1 space-y-6">
          {/* Filter Toolbar */}
          <div className="neu-card grid grid-cols-1 gap-3 rounded-2xl p-4 md:grid-cols-12">
            <div className="relative md:col-span-4">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#475569] dark:text-[#E3AFC6]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, passport no., or university..."
                className="neu-inset w-full rounded-xl py-2 pl-9 pr-3 text-sm text-[#1E293B] dark:text-white"
              />
            </div>

            <div className="md:col-span-3">
              <select
                value={filterUni}
                onChange={(e) => setFilterUni(e.target.value)}
                aria-label="Filter by university"
                className="neu-inset w-full rounded-xl px-3 py-2 text-sm text-[#1E293B] dark:text-white"
              >
                <option value="">All Universities</option>
                {universityFilterOptions.map((uName) => (
                  <option key={uName} value={uName}>
                    {uName}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2">
              <select
                value={filterMajor}
                onChange={(e) => setFilterMajor(e.target.value)}
                aria-label="Filter by major"
                className="neu-inset w-full rounded-xl px-3 py-2 text-sm text-[#1E293B] dark:text-white"
              >
                <option value="">All Majors</option>
                {majorFilterOptions.map((mName) => (
                  <option key={mName} value={mName}>
                    {mName}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2">
              <div className="relative flex items-center">
                <Filter className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-[#475569] dark:text-[#E3AFC6]" />
                <select
                  value={filterStatus}
                  onChange={(e) => {
                    setApplyBucket('');
                    setFilterStatus(e.target.value);
                  }}
                  aria-label="Filter by status"
                  className="neu-inset w-full rounded-xl py-2 pl-8 pr-2 text-sm text-[#1E293B] dark:text-white"
                >
                  <option value="">All Statuses</option>
                  {APPLICATION_STATUS_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex items-center justify-end gap-1.5 md:col-span-1">
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                aria-label="Grid view"
                className={`rounded-xl p-2 ${
                  viewMode === 'grid'
                    ? 'neu-pill text-[#2563EB] dark:text-[#EFE94E]'
                    : 'neu-inset text-[#475569] dark:text-[#E3AFC6]'
                }`}
              >
                <Grid2x2 className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                aria-label="List view"
                className={`rounded-xl p-2 ${
                  viewMode === 'list'
                    ? 'neu-pill text-[#2563EB] dark:text-[#EFE94E]'
                    : 'neu-inset text-[#475569] dark:text-[#E3AFC6]'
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
          className="neu-card rounded-2xl p-4 text-[#1E293B] dark:text-[#FFF2F7]"
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-2 rounded-lg bg-[#EFE94E] px-2.5 py-0.5 text-xs font-bold uppercase tracking-wider text-[#141414]">
                <KeyRound className="h-3.5 w-3.5" />
                Credentials Ready — {revealed.universityName} ({revealed.majorName})
              </div>
              <div className="mt-2 flex flex-wrap gap-3 text-sm">
                <div className="neu-inset flex items-center gap-2 rounded-xl px-3 py-1.5">
                  <span className="text-xs font-semibold text-[#475569] dark:text-[#E3AFC6]">Username:</span>
                  <span className="font-mono-tabular font-bold">
                    {revealed.portalUsername || 'Not stored'}
                  </span>
                  {revealed.portalUsername && (
                    <button
                      type="button"
                      onClick={() => copyText('Portal username', revealed.portalUsername)}
                      className="text-[#2563EB] hover:opacity-80 dark:text-[#EFE94E]"
                      aria-label="Copy username"
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                <div className="neu-inset flex items-center gap-2 rounded-xl px-3 py-1.5">
                  <span className="text-xs font-semibold text-[#475569] dark:text-[#E3AFC6]">Password:</span>
                  <span className="font-mono-tabular font-bold">
                    {revealed.portalPassword || 'Not stored'}
                  </span>
                  {revealed.portalPassword && (
                    <button
                      type="button"
                      onClick={() => copyText('Portal password', revealed.portalPassword)}
                      className="text-[#2563EB] hover:opacity-80 dark:text-[#EFE94E]"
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
                className="neu-pill inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold text-[#1E293B] dark:text-[#EFE94E]"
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
                  className="neu-pill inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold text-[#1E293B] dark:text-[#FFF2F7]"
                >
                  <Copy className="h-3.5 w-3.5" />
                  Copy Autofill JSON
                </button>
              )}
              <button
                type="button"
                onClick={() => setCrossCheckStudentId(revealed.studentId)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/70 bg-[#EFE94E] px-3 py-1.5 text-xs font-bold text-[#141414] shadow-[3px_3px_8px_rgba(145,160,185,0.45)] hover:bg-[#e5df38]"
              >
                <ClipboardCheck className="h-3.5 w-3.5" />
                Cross-Check
              </button>
              <button
                type="button"
                onClick={() => handleMarkApplied(revealed.applicationId)}
                className="rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-[3px_3px_8px_rgba(145,160,185,0.45)] hover:bg-emerald-500"
              >
                Mark as Applied
              </button>
              {revealed.hasOfflineForms && (
                <button
                  type="button"
                  disabled={applyingId === revealed.applicationId}
                  onClick={() => void handleDownloadOfflineForApp(revealed.applicationId)}
                  className="neu-pill inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold text-[#1E293B] disabled:opacity-60 dark:text-[#FFF2F7]"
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
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#0B1F3A] px-3 py-1.5 text-xs font-semibold text-white shadow-[3px_3px_8px_rgba(145,160,185,0.45)] hover:bg-[#16345d]"
                >
                  Open Portal <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}
              <button
                type="button"
                onClick={() => setRevealed(null)}
                className="neu-pill rounded-xl px-3 py-1.5 text-xs font-semibold text-[#475569] dark:text-[#E3AFC6]"
              >
                Dismiss
              </button>
            </div>
          </div>

          {revealed.extensionActive ? (
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-300/60 bg-emerald-100/90 px-3 py-1.5 text-[11px] font-semibold text-emerald-950">
              <span>
                ✓ Auto-Login Extension (v{revealed.extensionVersion}) active — User ID &amp; Password fill automatically on the portal tab (only type CAPTCHA if the portal asks for one).
              </span>
              {revealed.extensionVersion !== '1.4.0' && (
                <button
                  type="button"
                  onClick={() => void handleDownloadExtension()}
                  className="rounded-lg bg-[#EFE94E] px-2 py-0.5 font-bold text-[#141414] hover:bg-[#e5df38]"
                >
                  Update Extension to v1.4.0 (.zip)
                </button>
              )}
            </div>
          ) : (
            <div className="mt-2.5 rounded-xl bg-[#F5EE9D] px-3.5 py-2.5 text-xs text-[#141414] shadow-xs">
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
            <div className="neu-inset mt-3 space-y-1.5 rounded-xl p-3 text-xs">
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
                      className="neu-pill rounded-lg px-2 py-0.5 text-[11px] font-medium"
                    >
                      {k}: {v}
                    </span>
                  ))}
                </div>
              )}
              {revealed.additionalAccounts && revealed.additionalAccounts.length > 0 && (
                <div className="space-y-1 pt-1 text-[11px]">
                  <p className="font-bold">Alternate Portal Logins:</p>
                  {revealed.additionalAccounts.map((acc, i) => (
                    <div key={i} className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold">{acc.label}:</span>
                      <span className="font-mono-tabular">{acc.username}</span> /{' '}
                      <span className="font-mono-tabular">{acc.password}</span>
                      {acc.notes && <span className="text-[#475569] dark:text-[#E3AFC6]">({acc.notes})</span>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {revealed.autofill && (
            <div className="mt-4 grid grid-cols-2 gap-2 border-t border-slate-300/60 pt-3 text-xs sm:grid-cols-4 dark:border-white/10">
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
                  className="neu-pill flex flex-col items-start rounded-xl px-2.5 py-1.5 text-left"
                  title="Click to copy"
                >
                  <span className="text-[10px] font-bold text-[#475569] dark:text-[#E3AFC6]">{lbl}</span>
                  <span className="font-mono-tabular w-full truncate font-semibold">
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
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 min-[1480px]:grid-cols-5">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="neu-card h-32 animate-pulse rounded-xl"
            />
          ))}
        </div>
      ) : filteredStudents.length === 0 ? (
        <div className="neu-card rounded-3xl p-12 text-center">
          <p className="font-serif-display text-lg font-semibold text-[#1E293B] dark:text-[#FFF0F6]">
            No matching student portfolios
          </p>
          <p className="mt-1 text-sm text-[#475569] dark:text-[#E3AFC6]">
            Upload passport, application form, and transcripts in Scan Documents to create a new student portfolio.
          </p>
          <button
            type="button"
            onClick={onStartScan}
            className="mt-4 inline-flex items-center gap-2 rounded-xl bg-[#EFE94E] px-4 py-2 text-sm font-semibold text-[#141414] shadow-[4px_4px_10px_rgba(145,160,185,0.48)]"
          >
            <Plus className="h-4 w-4" />
            Scan First Student
          </button>
        </div>
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 min-[1480px]:grid-cols-5">
          {filteredStudents.map((s) => {
            const app = s.primaryApplication;
            const status = app?.status || 'Draft';
            const isSelected = selectedStudentIds.includes(s.id);
            const isConfirmingDel = confirmDeleteStudentId === s.id;
            const isDeleting = deletingStudentId === s.id;
            const thumbPath = s.photoThumbUrl || s.photoUrl;
            const readiness = s.readiness;
            return (
              <div
                key={s.id}
                className={`flex flex-col justify-between rounded-xl p-2.5 ${
                  editMode && isSelected
                    ? 'crm-hover-card border-2 border-red-500 bg-red-50/45 shadow-md dark:border-red-400/70 dark:bg-red-950/20'
                    : 'neu-card crm-hover-card'
                }`}
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-1">
                    <div className="flex items-center gap-1 min-w-0">
                      {editMode && (
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleStudentSelection(s.id)}
                          aria-label={`Select ${s.fullName}`}
                          className="h-3 w-3 cursor-pointer rounded border-[#141414]/30 accent-red-600"
                        />
                      )}
                      <span className="font-mono-tabular truncate rounded bg-[#F5EE9D] px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-[#141414] dark:bg-[#190C14] dark:text-[#EFE94E]">
                        {s.passportNumber || 'NO PASSPORT'}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {app ? (
                        <select
                          value={status}
                          disabled={updatingStatusAppId === app.id}
                          onChange={(e) =>
                            void handleQuickStatusChange(
                              app.id,
                              e.target.value as ApplicationStatus
                            )
                          }
                          aria-label={`Change application status for ${s.fullName}`}
                          className={`cursor-pointer rounded-md border px-1.5 py-0.5 text-[10px] font-semibold outline-none disabled:opacity-60 ${STATUS_SELECT_CLS[status]}`}
                        >
                          {APPLICATION_STATUS_OPTIONS.map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span
                          className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${STATUS_SELECT_CLS.Draft}`}
                        >
                          Draft
                        </span>
                      )}
                      {editMode && (
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmDeleteStudentId((prev) => (prev === s.id ? null : s.id))
                          }
                          aria-label={`Move ${s.fullName} to Trash`}
                          title={`Move ${s.fullName} to Trash`}
                          className="rounded-md p-0.5 text-red-500 transition hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-950/40"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <StudentPhotoThumb
                      src={
                        thumbPath
                          ? `${thumbPath}${idToken ? `&token=${encodeURIComponent(idToken)}` : ''}`
                          : undefined
                      }
                      name={s.fullName}
                      size="row"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        editMode ? toggleStudentSelection(s.id) : onSelectStudent(s.id)
                      }
                      className="line-clamp-1 text-left font-serif-display text-xs font-bold leading-tight text-[#141414] hover:text-[#7F1D1D] hover:underline dark:text-[#FFF0F6] dark:hover:text-[#FDA4AF]"
                      title={s.fullName}
                    >
                      {s.fullName}
                    </button>
                  </div>

                  <div className="space-y-0.5 border-t border-slate-300/60 pt-1.5 text-[11px] dark:border-white/10">
                    <p
                      className="truncate text-[11px] font-semibold leading-tight text-[#141414] dark:text-[#FFF0F6]"
                      title={app?.universityName || 'Unassigned University'}
                    >
                      {app?.universityName || 'Unassigned University'}
                    </p>
                    <p
                      className="truncate text-[10px] leading-tight text-[#2E1320] dark:text-[#E3AFC6]"
                      title={app?.majorName || 'Unassigned Major'}
                    >
                      {app?.majorName || 'Unassigned Major'}
                    </p>
                    {app && !app.portalUrl && !app.hasCredentials && (
                      <p className="truncate text-[10px] font-semibold leading-tight text-[#141414] dark:text-[#F5EE9D]">
                        Offline Form Only (No Portal)
                      </p>
                    )}
                    {readiness && (
                      <p className="truncate tabular-nums text-[10px] leading-tight">
                        <span
                          className={
                            readiness.readyCount === readiness.totalCount &&
                            !readiness.hasExpiredAlert &&
                            readiness.expiringCount === 0
                              ? 'font-semibold text-emerald-700 dark:text-emerald-300'
                              : 'font-semibold text-slate-600 dark:text-[#E3AFC6]'
                          }
                        >
                          {readiness.readyCount}/{readiness.totalCount} Ready
                        </span>
                        {readiness.hasExpiredAlert && (
                          <span className="font-semibold text-red-600 dark:text-red-400">
                            {' '}
                            · Expired
                          </span>
                        )}
                        {!readiness.hasExpiredAlert && readiness.expiringCount > 0 && (
                          <span className="font-semibold text-amber-700 dark:text-amber-300">
                            {' '}
                            · {readiness.expiringCount} Expiring
                          </span>
                        )}
                        {readiness.missingLabels.length > 0 && (
                          <span className="text-slate-500 dark:text-[#E3AFC6]/80">
                            {' '}
                            · Missing: {readiness.missingLabels.slice(0, 1).join(', ')}
                            {readiness.missingLabels.length > 1
                              ? ` +${readiness.missingLabels.length - 1}`
                              : ''}
                          </span>
                        )}
                      </p>
                    )}
                  </div>
                </div>

                {editMode && isConfirmingDel ? (
                  <div className="mt-2 flex items-center justify-between gap-1.5 rounded-lg border border-red-200 bg-red-50 px-2 py-1.5 dark:border-red-500/30 dark:bg-red-950/40">
                    <span className="text-[10px] font-semibold text-red-800 dark:text-red-200">
                      Move to Trash?
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={isDeleting}
                        onClick={() => void handleDeleteSingleStudent(s)}
                        className="inline-flex items-center gap-1 rounded bg-red-600 px-2 py-0.5 text-[10px] font-bold text-white hover:bg-red-700 disabled:opacity-50"
                      >
                        {isDeleting && <Loader2 className="h-2.5 w-2.5 animate-spin" />}
                        <span>Move</span>
                      </button>
                      <button
                        type="button"
                        disabled={isDeleting}
                        onClick={() => setConfirmDeleteStudentId(null)}
                        className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-700 dark:border-white/15 dark:bg-[#2A1421] dark:text-slate-200"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-2 flex items-center justify-between gap-1.5">
                    {status !== 'Draft' && status !== 'Rejected' ? (
                      <button
                        type="button"
                        disabled
                        aria-disabled="true"
                        className="inline-flex shrink-0 cursor-not-allowed items-center justify-center gap-1 whitespace-nowrap rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 dark:border-emerald-500/35 dark:bg-emerald-950/40 dark:text-emerald-300"
                      >
                        <Check className="h-3 w-3" />
                        <span>{status}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={applyingId === app?.id}
                        onClick={() => handleApplyClick(s)}
                        className="inline-flex shrink-0 cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-md bg-gradient-to-r from-[#F59E0B] via-[#FBBF24] to-[#EAB308] px-2.5 py-1 text-[11px] font-bold text-[#141414] shadow-[0_2px_6px_rgba(245,158,11,0.28)] transition hover:from-[#D97706] hover:via-[#F59E0B] hover:to-[#CA8A04] disabled:opacity-60 dark:from-[#EFE94E] dark:via-[#FACC15] dark:to-[#EAB308] dark:text-[#141414] dark:hover:from-[#fde047] dark:hover:to-[#facc15]"
                      >
                        {applyingId === app?.id ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : app && !app.portalUrl && !app.hasCredentials ? (
                          <Download className="h-3 w-3" />
                        ) : (
                          <ExternalLink className="h-3 w-3" />
                        )}
                        <span>
                          {applyingId === app?.id
                            ? app && !app.portalUrl && !app.hasCredentials
                              ? 'Filling...'
                              : 'Opening...'
                            : 'Apply'}
                        </span>
                      </button>
                    )}
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setCrossCheckStudentId(s.id)}
                        aria-label={`Pre-submission cross-check for ${s.fullName}`}
                        title="Pre-Submission Cross-Check (JPG / PDF)"
                        className="neu-pill inline-flex shrink-0 items-center justify-center rounded-md px-2 py-1 text-[11px] font-medium text-[#103945] dark:text-[#EFE94E]"
                      >
                        <ClipboardCheck className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onSelectStudent(s.id)}
                        aria-label="Inspect full portfolio"
                        className="neu-pill inline-flex shrink-0 items-center justify-center rounded-md px-2 py-1 text-[11px] font-medium text-[#1E293B] dark:text-[#FFF0F6]"
                      >
                        <Eye className="h-3 w-3" />
                      </button>
                      {editMode && (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteStudentId(s.id)}
                          aria-label={`Move ${s.fullName} to Trash`}
                          className="inline-flex shrink-0 items-center justify-center gap-0.5 rounded-md border border-red-200 bg-red-50 px-2 py-1 text-[10px] font-semibold text-red-700 transition hover:bg-red-100 dark:border-red-500/30 dark:bg-red-950/35 dark:text-red-300"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="neu-card overflow-x-auto rounded-2xl">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-300/60 bg-[#F5EE9D]/85 text-xs font-semibold uppercase tracking-wider text-[#1E293B] dark:border-white/10 dark:bg-[#190C14] dark:text-[#E3AFC6]">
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
            <tbody className="divide-y divide-slate-200/70 bg-transparent dark:divide-white/10">
              {filteredStudents.map((s) => {
                const app = s.primaryApplication;
                const status = app?.status || 'Draft';
                const isSelected = selectedStudentIds.includes(s.id);
                const isConfirmingDel = confirmDeleteStudentId === s.id;
                const isDeleting = deletingStudentId === s.id;
                const thumbPath = s.photoThumbUrl || s.photoUrl;
                const readiness = s.readiness;
                return (
                  <tr
                    key={s.id}
                    className={`transition-colors ${
                      editMode && isSelected
                        ? 'bg-red-50/40 dark:bg-red-950/20'
                        : 'hover:bg-[#FFF5F5] dark:hover:bg-[#3A192A]/75'
                    }`}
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
                        className="inline-flex items-center gap-2.5 text-left font-semibold text-[#141414] hover:text-[#7F1D1D] hover:underline dark:text-[#FFF0F6] dark:hover:text-[#FDA4AF]"
                      >
                        <StudentPhotoThumb
                          src={
                            thumbPath
                              ? `${thumbPath}${idToken ? `&token=${encodeURIComponent(idToken)}` : ''}`
                              : undefined
                          }
                          name={s.fullName}
                          size="row"
                        />
                        <span>{s.fullName}</span>
                      </button>
                      {readiness && (
                        <div className="tabular-nums mt-0.5 pl-9 text-[11px] text-slate-500 dark:text-[#E3AFC6]/85">
                          <span
                            className={
                              readiness.readyCount === readiness.totalCount &&
                              !readiness.hasExpiredAlert
                                ? 'font-medium text-emerald-700 dark:text-emerald-300'
                                : 'font-medium'
                            }
                          >
                            {readiness.readyCount}/{readiness.totalCount} Ready
                          </span>
                          {readiness.hasExpiredAlert && (
                            <span className="font-semibold text-red-600 dark:text-red-400">
                              {' '}
                              · Expired
                            </span>
                          )}
                          {readiness.missingLabels.length > 0 && (
                            <span> · Missing {readiness.missingLabels[0]}</span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span>{app?.universityName || '—'}</span>
                      {app && !app.portalUrl && !app.hasCredentials && (
                        <span className="ml-2 rounded bg-[#F5EE9D] px-1.5 py-0.5 text-[10px] font-semibold text-[#141414] dark:bg-[#190C14] dark:text-[#F5EE9D]">
                          Offline Only
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-[#2E1320] dark:text-[#E3AFC6]">
                      {app?.majorName || '—'}
                    </td>
                    <td className="px-4 py-3">
                      {app ? (
                        <select
                          value={status}
                          disabled={updatingStatusAppId === app.id}
                          onChange={(e) =>
                            void handleQuickStatusChange(
                              app.id,
                              e.target.value as ApplicationStatus
                            )
                          }
                          aria-label={`Change status for ${s.fullName}`}
                          className={`cursor-pointer rounded-lg border px-2 py-1 text-xs font-semibold outline-none disabled:opacity-60 ${STATUS_SELECT_CLS[status]}`}
                        >
                          {APPLICATION_STATUS_OPTIONS.map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span
                          className={`rounded-lg border px-2 py-0.5 text-xs font-semibold ${STATUS_SELECT_CLS.Draft}`}
                        >
                          Draft
                        </span>
                      )}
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
                            {status !== 'Draft' && status !== 'Rejected' ? (
                              <button
                                type="button"
                                disabled
                                aria-disabled="true"
                                className="inline-flex cursor-not-allowed items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 dark:border-emerald-500/35 dark:bg-emerald-950/40 dark:text-emerald-300"
                              >
                                <Check className="h-3.5 w-3.5" />
                                {status}
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={applyingId === app?.id}
                                onClick={() => handleApplyClick(s)}
                                className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-gradient-to-r from-[#F59E0B] via-[#FBBF24] to-[#EAB308] px-3 py-1.5 text-xs font-bold text-[#141414] shadow-[0_2px_6px_rgba(245,158,11,0.25)] transition hover:from-[#D97706] hover:via-[#F59E0B] hover:to-[#CA8A04] disabled:opacity-60 dark:from-[#EFE94E] dark:via-[#FACC15] dark:to-[#EAB308] dark:text-[#141414]"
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
                            )}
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
                              className="neu-pill rounded-xl px-2.5 py-1.5 text-xs font-medium text-[#1E293B] dark:text-[#FFF0F6]"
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
                                <span>Trash</span>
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

      {/* Server-Side Pagination Bar */}
      {!loading && totalStudents > 0 && (
        <div className="neu-card flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3 text-xs">
          <div className="tabular-nums font-semibold text-[#475569] dark:text-[#E3AFC6]">
            Showing {startIdx}–{endIdx} of {totalStudents} portfolio{totalStudents === 1 ? '' : 's'}
          </div>
          {totalPages > 1 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="neu-pill inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1.5 font-semibold text-[#1E293B] disabled:cursor-not-allowed disabled:opacity-45 dark:text-[#FFF0F6]"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                <span>Previous</span>
              </button>
              {Array.from({ length: totalPages }, (_, i) => i + 1)
                .filter(
                  (pNum) =>
                    pNum === 1 || pNum === totalPages || Math.abs(pNum - page) <= 1
                )
                .map((pNum, idx, arr) => {
                  const prevNum = arr[idx - 1];
                  const showEllipsis = prevNum && pNum - prevNum > 1;
                  return (
                    <React.Fragment key={pNum}>
                      {showEllipsis && (
                        <span className="px-1 text-slate-400">...</span>
                      )}
                      <button
                        type="button"
                        onClick={() => setPage(pNum)}
                        className={`tabular-nums min-w-[32px] cursor-pointer rounded-lg px-2.5 py-1.5 font-bold transition ${
                          pNum === page
                            ? 'bg-gradient-to-r from-[#7F1D1D] to-[#991B1B] text-white shadow-xs dark:from-[#881337] dark:to-[#9F1239]'
                            : 'neu-pill text-[#1E293B] dark:text-[#FFF0F6]'
                        }`}
                      >
                        {pNum}
                      </button>
                    </React.Fragment>
                  );
                })}
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="neu-pill inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1.5 font-semibold text-[#1E293B] disabled:cursor-not-allowed disabled:opacity-45 dark:text-[#FFF0F6]"
              >
                <span>Next</span>
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      )}
        </div>
      </div>

      {/* 30-Day Student Trash Modal */}
      {showTrashModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-xs"
          onClick={() => setShowTrashModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="neu-card flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-white/10">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#991B1B] dark:text-[#FDA4AF]">
                  30-Day Recycle Bin
                </p>
                <h2 className="font-serif-display text-lg font-bold text-[#141414] dark:text-[#FFF0F6]">
                  Deleted Student Portfolios ({trashItems.length})
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowTrashModal(false)}
                className="neu-pill cursor-pointer rounded-xl p-1.5 text-[#475569] dark:text-[#E3AFC6]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-2.5 overflow-y-auto px-6 py-4">
              {loadingTrash ? (
                <div className="flex items-center justify-center py-12 text-sm text-[#475569] dark:text-[#E3AFC6]">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Loading deleted portfolios...
                </div>
              ) : trashItems.length === 0 ? (
                <div className="py-12 text-center text-sm text-[#475569] dark:text-[#E3AFC6]">
                  Trash is empty. Soft-deleted student portfolios stay recoverable here for 30 days.
                </div>
              ) : (
                trashItems.map((item) => {
                  const isRestoring = restoringId === item.id;
                  const isPurging = purgingId === item.id;
                  const isConfirmingPurge = confirmPurgeId === item.id;
                  return (
                    <div
                      key={item.id}
                      className="neu-inset flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3"
                    >
                      <div className="min-w-0">
                        <p className="font-serif-display text-sm font-bold text-[#141414] dark:text-[#FFF0F6]">
                          {item.fullName}
                        </p>
                        <p className="tabular-nums mt-0.5 text-xs text-[#475569] dark:text-[#E3AFC6]">
                          <span className="font-mono-tabular font-semibold">
                            {item.passportNumber || 'NO PASSPORT'}
                          </span>
                          {item.universityName ? ` · ${item.universityName}` : ''}
                          {item.majorName ? ` (${item.majorName})` : ''}
                        </p>
                        <p className="tabular-nums mt-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                          Deleted {item.deletedAt.slice(0, 10)} · {item.daysLeft}d left before auto-purge
                        </p>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        {isConfirmingPurge ? (
                          <>
                            <button
                              type="button"
                              disabled={isPurging}
                              onClick={() => void handlePurgeStudentPermanently(item)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-red-700 disabled:opacity-50"
                            >
                              {isPurging && <Loader2 className="h-3 w-3 animate-spin" />}
                              <span>Confirm Purge</span>
                            </button>
                            <button
                              type="button"
                              disabled={isPurging}
                              onClick={() => setConfirmPurgeId(null)}
                              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-600 dark:border-white/15 dark:text-slate-300"
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              disabled={isRestoring}
                              onClick={() => void handleRestoreStudent(item)}
                              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                            >
                              {isRestoring ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <RotateCcw className="h-3.5 w-3.5" />
                              )}
                              <span>Restore</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmPurgeId(item.id)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100 dark:border-red-500/35 dark:bg-red-950/40 dark:text-red-300"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              <span>Purge</span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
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
