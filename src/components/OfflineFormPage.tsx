import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Archive,
  ArrowLeft,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Eye,
  FileCheck2,
  FileText,
  FolderOpen,
  Globe,
  Loader2,
  MessageSquareText,
  Pencil,
  PenTool,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import { SignaturePadModal } from './SignaturePadModal';
import { OfflineFormReviewModal } from './OfflineFormReviewModal';
import { useAuth } from '../lib/authContext';
import {
  convertFilledBundleBlobToWord,
  renderPdfBytesToPreviewImages,
} from '../utils/pdfToDocx';
import { downloadCrmExtensionZip } from '../utils/portalUrl';
import { parseDownloadFilenameFromContentDisposition } from '../utils/guetFileRename';
import {
  DEFAULT_CRM_CONTROL_CONFIG,
  type ApplicationStatus,
  type CrmControlConfig,
  type DocxFormBlock,
  type MajorItem,
  type OfflineFormTemplate,
  type OfflineRuleConfigItem,
  type StudentCardItem,
  type TrashOfflineFormItem,
  type UniversityItem,
} from '../types/crm';

interface OfflineFormPageProps {
  onNotify: (text: string, tone?: 'success' | 'error' | 'info') => void;
  mode?: 'viewer' | 'manage';
  refreshKey?: number;
  onLibraryChanged?: () => void;
}

interface BundleFieldDescriptor {
  key: string;
  label: string;
  group: string;
  value: string;
  missingInPortfolio: boolean;
  requiredByForms: string[];
}

interface UniversityBundle {
  groupKey: string;
  universityId: number | null;
  universityName: string;
  forms: OfflineFormTemplate[];
  totalMappedFields: number;
}

type FillSourceTab = 'existing_file' | 'portal_file';

interface QueuedUploadForm {
  id: string;
  file: File;
  formTitle: string;
  status: 'pending' | 'uploading' | 'done' | 'error';
  errorMessage?: string;
  savedSlotsCount?: number;
}

const ACCEPTED_OFFLINE_FORM_EXTS = ['.doc', '.docx', '.pdf', '.jpg', '.jpeg', '.png', '.webp'];

function stripFormFileExtension(fileName: string): string {
  return fileName.replace(/\.(docx?|pdf|jpe?g|png|webp)$/i, '').trim() || fileName;
}

function formatBytesCompact(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getFileFormatLabel(fileName: string): string {
  const ext = fileName.split('.').pop()?.toLowerCase() || '';
  if (ext === 'doc' || ext === 'docx') return ext.toUpperCase();
  if (ext === 'pdf') return 'PDF';
  return 'IMG';
}

const STATUS_BADGE: Record<ApplicationStatus, string> = {
  Draft: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  Applied: 'bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-200',
  Submitted: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/50 dark:text-indigo-200',
  'Pre admission': 'bg-amber-100 text-amber-900 dark:bg-amber-900/45 dark:text-amber-200',
  'Admission letter': 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/45 dark:text-emerald-200',
  'Admission+jw': 'bg-teal-100 text-teal-800 dark:bg-teal-900/45 dark:text-teal-200',
  Offer: 'bg-[#EFE94E] text-[#141414] border border-[#141414]/40 dark:bg-[#EFE94E]/20 dark:text-[#F5EE9D]',
  Rejected: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200',
};

export function OfflineFormPage({
  onNotify,
  mode = 'viewer',
  refreshKey = 0,
  onLibraryChanged,
}: OfflineFormPageProps) {
  const { apiFetch, getFreshToken, staffUser } = useAuth();
  const isAdmin = staffUser?.role === 'admin';
  const isManageMode = mode === 'manage';

  // Library & Reference Data
  const [forms, setForms] = useState<OfflineFormTemplate[]>([]);
  const [universities, setUniversities] = useState<UniversityItem[]>([]);
  const [majors, setMajors] = useState<MajorItem[]>([]);
  const [students, setStudents] = useState<StudentCardItem[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [refreshingStudents, setRefreshingStudents] = useState(false);
  const [libraryFilter, setLibraryFilter] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [confirmDeleteBundleKey, setConfirmDeleteBundleKey] = useState<string | null>(null);
  const [deletingBundleKey, setDeletingBundleKey] = useState<string | null>(null);
  const [deletingSingleFormId, setDeletingSingleFormId] = useState<number | null>(null);
  const [editMode, setEditMode] = useState(false);
  const [selectedFormIdsForBulkDelete, setSelectedFormIdsForBulkDelete] = useState<number[]>([]);
  const [confirmBulkDeleteForms, setConfirmBulkDeleteForms] = useState(false);
  const [deletingBulkForms, setDeletingBulkForms] = useState(false);
  const [showSavedRules, setShowSavedRules] = useState(false);
  const [savedRules, setSavedRules] = useState<OfflineRuleConfigItem[]>(
    DEFAULT_CRM_CONTROL_CONFIG.offlineFormRules
  );
  const [enableSignaturePad, setEnableSignaturePad] = useState<boolean>(
    Boolean(DEFAULT_CRM_CONTROL_CONFIG.enableOfflineSignaturePad)
  );
  const [offlineFormRatings, setOfflineFormRatings] = useState<Record<string, number>>(
    () => ({ ...(DEFAULT_CRM_CONTROL_CONFIG.offlineFormRatings || {}) })
  );
  const [trashCount, setTrashCount] = useState(0);
  const [showTrashModal, setShowTrashModal] = useState(false);
  const [trashForms, setTrashForms] = useState<TrashOfflineFormItem[]>([]);
  const [loadingTrashForms, setLoadingTrashForms] = useState(false);
  const [restoringFormId, setRestoringFormId] = useState<number | null>(null);
  const [confirmPurgeFormId, setConfirmPurgeFormId] = useState<number | null>(null);
  const [purgingFormId, setPurgingFormId] = useState<number | null>(null);

  // Upload Form Modal
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadUniId, setUploadUniId] = useState('');
  const [uploadCustomUni, setUploadCustomUni] = useState('');
  const [uploadMajorId, setUploadMajorId] = useState('');
  const [uploadCustomMajor, setUploadCustomMajor] = useState('');
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadFillPrompt, setUploadFillPrompt] = useState('');
  const [uploadQueue, setUploadQueue] = useState<QueuedUploadForm[]>([]);
  const [dragOverUpload, setDragOverUpload] = useState(false);
  const [uploadProgressText, setUploadProgressText] = useState('');
  const [uploading, setUploading] = useState(false);
  const [reviewFormTarget, setReviewFormTarget] = useState<{
    id: number;
    formTitle: string;
    universityName: string;
  } | null>(null);

  // Inline Quick Add University / Major inside Upload Drawer
  const [showQuickAddUni, setShowQuickAddUni] = useState(false);
  const [quickUniName, setQuickUniName] = useState('');
  const [quickUniCountry, setQuickUniCountry] = useState('China');
  const [savingQuickUni, setSavingQuickUni] = useState(false);
  const [showQuickAddMajor, setShowQuickAddMajor] = useState(false);
  const [quickMajorName, setQuickMajorName] = useState('');
  const [quickMajorLevel, setQuickMajorLevel] = useState('Bachelor');
  const [savingQuickMajor, setSavingQuickMajor] = useState(false);

  // Fill Now Popup Modal State
  const [activeBundle, setActiveBundle] = useState<UniversityBundle | null>(null);
  const [selectedFormIds, setSelectedFormIds] = useState<number[]>([]);
  const [fillSource, setFillSource] = useState<FillSourceTab>('existing_file');

  // Student Selection inside Popup (Existing File vs Portal File)
  const [studentQuery, setStudentQuery] = useState('');
  const [selectedStudent, setSelectedStudent] = useState<StudentCardItem | null>(null);
  const [showPortfolioFields, setShowPortfolioFields] = useState(false);

  // Inspected Fields & Values State
  const [inspectingBundle, setInspectingBundle] = useState(false);
  const [bundleFields, setBundleFields] = useState<BundleFieldDescriptor[]>([]);
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({});
  const [hasStudentPhoto, setHasStudentPhoto] = useState(false);
  const [uploadedPhotoBase64, setUploadedPhotoBase64] = useState('');
  const [uploadedPhotoName, setUploadedPhotoName] = useState('');
  const [applicantSigBase64, setApplicantSigBase64] = useState('');
  const [applicantSigName, setApplicantSigName] = useState('');
  const [sponsorSigBase64, setSponsorSigBase64] = useState('');
  const [sponsorSigName, setSponsorSigName] = useState('');
  const [sigPadTarget, setSigPadTarget] = useState<'applicant' | 'sponsor' | null>(null);
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const [reAnalyzingForms, setReAnalyzingForms] = useState(false);
  const [downloadFormat, setDownloadFormat] = useState<'docx' | 'pdf'>('docx');

  // Instant Saved Form Preview Modal State
  const [previewBundle, setPreviewBundle] = useState<UniversityBundle | null>(null);
  const [previewFormId, setPreviewFormId] = useState<number | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const [downloadingOriginalId, setDownloadingOriginalId] = useState<number | null>(null);
  const [previewDataByFormId, setPreviewDataByFormId] = useState<
    Record<
      number,
      {
        docxBlocks?: DocxFormBlock[];
        pdfPages?: string[];
        imageUrl?: string;
      }
    >
  >({});
  const previewObjectUrlsRef = useRef<string[]>([]);

  useEffect(() => {
    const urls = previewObjectUrlsRef.current;
    return () => {
      for (const u of urls) {
        URL.revokeObjectURL(u);
      }
    };
  }, []);

  const syncExtensionConnection = useCallback(async () => {
    try {
      const resp = await apiFetch<{ token: string }>('/api/auth/extension-token', {
        method: 'POST',
      });
      if (resp?.token && typeof window !== 'undefined') {
        window.postMessage(
          {
            type: 'CRM_SYNC_CONFIG',
            apiOrigin: window.location.origin,
            token: resp.token,
          },
          window.location.origin
        );
      }
    } catch {
      // Non-blocking background sync
    }
  }, [apiFetch]);

  const loadInitialData = useCallback(async () => {
    setLoadingList(true);
    try {
      const [formsResp, uniResp, majorResp, studResp, cfgResp] = await Promise.all([
        apiFetch<{ forms: OfflineFormTemplate[]; trashCount?: number }>('/api/offline-forms'),
        apiFetch<{ universities: UniversityItem[] }>('/api/universities'),
        apiFetch<{ majors: MajorItem[] }>('/api/majors'),
        apiFetch<{ students: StudentCardItem[] }>('/api/students?limit=250'),
        apiFetch<{ config?: CrmControlConfig }>('/api/control-panel/config').catch(() => null),
      ]);
      setForms(
        (formsResp?.forms || []).filter(
          (f): f is OfflineFormTemplate => Boolean(f && typeof f === 'object' && f.id)
        )
      );
      if (typeof formsResp?.trashCount === 'number') {
        setTrashCount(formsResp.trashCount);
      }
      setUniversities(uniResp?.universities || []);
      setMajors(majorResp?.majors || []);
      setStudents(studResp?.students || []);
      if (cfgResp?.config?.offlineFormRules?.length) {
        setSavedRules(cfgResp.config.offlineFormRules);
      }
      if (typeof cfgResp?.config?.enableOfflineSignaturePad === 'boolean') {
        setEnableSignaturePad(cfgResp.config.enableOfflineSignaturePad);
      }
      if (cfgResp?.config?.offlineFormRatings && typeof cfgResp.config.offlineFormRatings === 'object') {
        setOfflineFormRatings(cfgResp.config.offlineFormRatings);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load offline forms.', 'error');
    } finally {
      setLoadingList(false);
    }
  }, [apiFetch, onNotify]);

  useEffect(() => {
    if (refreshKey > 0) {
      void loadInitialData();
    }
  }, [refreshKey, loadInitialData]);

  useEffect(() => {
    const onConfigUpdated = (evt: Event) => {
      const detail = (
        evt as CustomEvent<{
          enableOfflineSignaturePad?: boolean;
          offlineFormRules?: OfflineRuleConfigItem[];
          offlineFormRatings?: Record<string, number>;
        }>
      ).detail;
      if (!detail) return;
      if (typeof detail.enableOfflineSignaturePad === 'boolean') {
        setEnableSignaturePad(detail.enableOfflineSignaturePad);
        if (!detail.enableOfflineSignaturePad) {
          setApplicantSigBase64('');
          setApplicantSigName('');
          setSponsorSigBase64('');
          setSponsorSigName('');
          setSigPadTarget(null);
        }
      }
      if (detail.offlineFormRules?.length) {
        setSavedRules(detail.offlineFormRules);
      }
      if (detail.offlineFormRatings && typeof detail.offlineFormRatings === 'object') {
        setOfflineFormRatings(detail.offlineFormRatings);
      }
    };
    window.addEventListener('crm-config-updated', onConfigUpdated);
    return () => window.removeEventListener('crm-config-updated', onConfigUpdated);
  }, []);

  const handleRefreshStudents = useCallback(async () => {
    setRefreshingStudents(true);
    try {
      const [studResp] = await Promise.all([
        apiFetch<{ students: StudentCardItem[] }>('/api/students?limit=250'),
        syncExtensionConnection(),
      ]);
      setStudents(studResp.students || []);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to refresh student list.', 'error');
    } finally {
      setRefreshingStudents(false);
    }
  }, [apiFetch, onNotify, syncExtensionConnection]);

  useEffect(() => {
    loadInitialData();
    syncExtensionConnection();

    const onWindowMessage = (ev: MessageEvent) => {
      if (ev.source === window && ev.data?.type === 'CRM_REQUEST_FRESH_CONFIG') {
        void syncExtensionConnection();
      }
    };
    const onStudentsUpdated = () => {
      void apiFetch<{ students: StudentCardItem[] }>('/api/students?limit=250')
        .then((studResp) => {
          if (studResp?.students) setStudents(studResp.students);
        })
        .catch(() => {});
    };
    window.addEventListener('message', onWindowMessage);
    window.addEventListener('crm-students-updated', onStudentsUpdated);
    return () => {
      window.removeEventListener('message', onWindowMessage);
      window.removeEventListener('crm-students-updated', onStudentsUpdated);
    };
  }, [apiFetch, loadInitialData, syncExtensionConnection]);

  // Group offline forms into 1 clean card per university
  const universityBundles = useMemo<UniversityBundle[]>(() => {
    const map = new Map<string, UniversityBundle>();
    for (const f of forms) {
      if (!f || typeof f !== 'object') continue;
      const uniName = (f.universityName || 'General University').trim() || 'General University';
      const groupKey = f.universityId
        ? `uni_${f.universityId}`
        : `name_${uniName.toLowerCase()}`;
      const existing = map.get(groupKey);
      if (existing) {
        existing.forms.push(f);
        existing.totalMappedFields += f.slots?.length || 0;
      } else {
        map.set(groupKey, {
          groupKey,
          universityId: f.universityId ?? null,
          universityName: uniName,
          forms: [f],
          totalMappedFields: f.slots?.length || 0,
        });
      }
    }

    const q = libraryFilter.trim().toLowerCase();
    const allBundles = Array.from(map.values()).sort((a, b) =>
      (a.universityName || '').localeCompare(b.universityName || '')
    );
    if (!q) return allBundles;

    return allBundles.filter(
      (b) =>
        (b.universityName || '').toLowerCase().includes(q) ||
        b.forms.some(
          (f) =>
            (f.formTitle || '').toLowerCase().includes(q) ||
            (f.fileName || '').toLowerCase().includes(q)
        )
    );
  }, [forms, libraryFilter]);

  const existingFileStudents = useMemo(
    () => students.filter((s) => s.portfolioSource !== 'portal_extension'),
    [students]
  );

  const portalFileStudents = useMemo(
    () => students.filter((s) => s.hasPortalScan || s.portfolioSource === 'portal_extension'),
    [students]
  );

  const displayedStudents = useMemo(() => {
    const sourceList = fillSource === 'portal_file' ? portalFileStudents : existingFileStudents;
    const q = studentQuery.trim().toLowerCase();
    if (!q) return sourceList;
    return sourceList.filter(
      (s) =>
        s.fullName.toLowerCase().includes(q) ||
        s.passportNumber.toLowerCase().includes(q) ||
        (s.primaryApplication?.universityName || '').toLowerCase().includes(q) ||
        (s.primaryApplication?.majorName || '').toLowerCase().includes(q) ||
        (s.portalDomain || '').toLowerCase().includes(q)
    );
  }, [fillSource, existingFileStudents, portalFileStudents, studentQuery]);

  // Inspect selected forms with a chosen student
  const inspectBundleFields = useCallback(
    async (formIds: number[], studentId?: number) => {
      if (formIds.length === 0 || !studentId) {
        setBundleFields([]);
        return;
      }
      setInspectingBundle(true);
      try {
        const resp = await apiFetch<{
          fields: BundleFieldDescriptor[];
          hasStudentPhoto: boolean;
          studentName: string;
          passportNumber: string;
        }>('/api/offline-forms/inspect-bundle', {
          method: 'POST',
          body: JSON.stringify({
            formIds,
            studentId,
          }),
        });

        const nextFields = resp.fields || [];
        setBundleFields(nextFields);
        setHasStudentPhoto(Boolean(resp.hasStudentPhoto));

        const prefilled: Record<string, string> = {};
        for (const f of nextFields) {
          if (f.key !== 'studentPhoto' && f.value) {
            prefilled[f.key] = f.value;
          }
        }
        setFieldValues(prefilled);
      } catch (err) {
        onNotify(
          err instanceof Error ? err.message : 'Unable to analyze required form fields.',
          'error'
        );
      } finally {
        setInspectingBundle(false);
      }
    },
    [apiFetch, onNotify]
  );

  const openFillModal = (bundle: UniversityBundle) => {
    const allIds = bundle.forms.map((f) => f.id);
    setActiveBundle(bundle);
    setSelectedFormIds(allIds);
    setFillSource('existing_file');
    setSelectedStudent(null);
    setStudentQuery('');
    setBundleFields([]);
    setFieldValues({});
    setHasStudentPhoto(false);
    setUploadedPhotoBase64('');
    setUploadedPhotoName('');
    setApplicantSigBase64('');
    setApplicantSigName('');
    setSponsorSigBase64('');
    setSponsorSigName('');
    setSigPadTarget(null);
    setShowPortfolioFields(false);
    setConfirmDeleteId(null);
    void handleRefreshStudents();
  };

  const closeFillModal = () => {
    setActiveBundle(null);
    setSelectedFormIds([]);
    setSelectedStudent(null);
    setBundleFields([]);
    setFieldValues({});
    setUploadedPhotoBase64('');
    setUploadedPhotoName('');
    setApplicantSigBase64('');
    setApplicantSigName('');
    setSponsorSigBase64('');
    setSponsorSigName('');
    setSigPadTarget(null);
    setConfirmDeleteId(null);
  };

  const loadFormPreview = useCallback(
    async (form: OfflineFormTemplate) => {
      setPreviewError('');
      if (previewDataByFormId[form.id]) {
        return;
      }
      setPreviewLoading(true);
      try {
        if (form.fileFormat === 'docx') {
          let blocks = form.docxBlocks;
          if (!blocks) {
            const resp = await apiFetch<{ form: OfflineFormTemplate }>(
              `/api/offline-forms/${form.id}`
            );
            blocks = resp.form?.docxBlocks || [];
          }
          setPreviewDataByFormId((prev) => ({
            ...prev,
            [form.id]: { docxBlocks: blocks },
          }));
        } else {
          const token = await getFreshToken();
          const resp = await fetch(form.fileUrl, {
            headers: token ? { Authorization: `Bearer ${token}` } : {},
          });
          if (!resp.ok) {
            throw new Error(`Unable to fetch saved form (${resp.status}).`);
          }
          if (form.fileFormat === 'pdf') {
            const buf = await resp.arrayBuffer();
            const pdfPages = await renderPdfBytesToPreviewImages(buf);
            setPreviewDataByFormId((prev) => ({
              ...prev,
              [form.id]: { pdfPages },
            }));
          } else {
            const blob = await resp.blob();
            const imageUrl = URL.createObjectURL(blob);
            previewObjectUrlsRef.current.push(imageUrl);
            setPreviewDataByFormId((prev) => ({
              ...prev,
              [form.id]: { imageUrl },
            }));
          }
        }
      } catch (err) {
        setPreviewError(
          err instanceof Error ? err.message : 'Unable to load form preview.'
        );
      } finally {
        setPreviewLoading(false);
      }
    },
    [apiFetch, getFreshToken, previewDataByFormId]
  );

  const openPreviewModal = useCallback(
    (bundle: UniversityBundle, targetFormId?: number) => {
      const targetForm =
        (targetFormId ? bundle.forms.find((f) => f.id === targetFormId) : null) ||
        bundle.forms[0];
      if (!targetForm) return;
      setPreviewBundle(bundle);
      setPreviewFormId(targetForm.id);
      void loadFormPreview(targetForm);
    },
    [loadFormPreview]
  );

  const switchPreviewForm = useCallback(
    (form: OfflineFormTemplate) => {
      setPreviewFormId(form.id);
      void loadFormPreview(form);
    },
    [loadFormPreview]
  );

  const closePreviewModal = () => {
    setPreviewBundle(null);
    setPreviewFormId(null);
    setPreviewError('');
  };

  const handleDownloadOriginalTemplate = async (form: OfflineFormTemplate) => {
    setDownloadingOriginalId(form.id);
    try {
      const token = await getFreshToken();
      const resp = await fetch(form.fileUrl, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!resp.ok) {
        throw new Error(`Download failed (${resp.status})`);
      }
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = form.fileName || `${form.formTitle}.${form.fileFormat}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Failed to download template.',
        'error'
      );
    } finally {
      setDownloadingOriginalId(null);
    }
  };

  const handleSourceSwitch = (nextSource: FillSourceTab) => {
    setFillSource(nextSource);
    setSelectedStudent(null);
    setStudentQuery('');
    setBundleFields([]);
    setFieldValues({});
    setHasStudentPhoto(false);
    setUploadedPhotoBase64('');
    setUploadedPhotoName('');
    setApplicantSigBase64('');
    setApplicantSigName('');
    setSponsorSigBase64('');
    setSponsorSigName('');
    setSigPadTarget(null);
    if (nextSource === 'portal_file') {
      void handleRefreshStudents();
    }
  };

  const handleSelectStudentCard = (student: StudentCardItem) => {
    setSelectedStudent(student);
    setUploadedPhotoBase64('');
    setUploadedPhotoName('');
    setApplicantSigBase64('');
    setApplicantSigName('');
    setSponsorSigBase64('');
    setSponsorSigName('');
    setSigPadTarget(null);
    setFieldValues({});
    setShowPortfolioFields(false);
    inspectBundleFields(selectedFormIds, student.id);
  };

  const toggleFormInModal = (formId: number) => {
    setSelectedFormIds((prev) => {
      const exists = prev.includes(formId);
      const next = exists ? prev.filter((id) => id !== formId) : [...prev, formId];
      if (next.length > 0 && selectedStudent) {
        inspectBundleFields(next, selectedStudent.id);
      } else {
        setBundleFields([]);
      }
      return next;
    });
  };

  const handlePhotoFileChange = (file: File | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      setUploadedPhotoBase64(res);
      setUploadedPhotoName(file.name);
    };
    reader.readAsDataURL(file);
  };

  const handleDownloadFilled = async (targetFormIds: number[], downloadMode: 'zip' | 'single') => {
    if (!activeBundle || targetFormIds.length === 0) {
      onNotify('Select at least one form first.', 'error');
      return;
    }
    if (!selectedStudent) {
      onNotify('Please select a student first.', 'error');
      return;
    }

    const busyId = downloadMode === 'single' ? `single_${targetFormIds[0]}` : 'zip_all';
    setDownloadingKey(busyId);
    try {
      const token = await getFreshToken();
      const resp = await fetch('/api/offline-forms/fill-bundle', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          formIds: targetFormIds,
          studentId: selectedStudent.id,
          fieldValues,
          photoBase64: uploadedPhotoBase64 || undefined,
          applicantSignatureBase64:
            enableSignaturePad && applicantSigBase64 ? applicantSigBase64 : undefined,
          sponsorSignatureBase64:
            enableSignaturePad && sponsorSigBase64 ? sponsorSigBase64 : undefined,
          mode: downloadMode,
        }),
      });

      if (!resp.ok) {
        const errText = await resp.text();
        throw new Error(errText || `Download failed (${resp.status})`);
      }

      let blob = await resp.blob();
      const disp = resp.headers.get('Content-Disposition') || '';
      const parsedHeaderName = parseDownloadFilenameFromContentDisposition(disp, '');
      const singleForm =
        targetFormIds.length === 1
          ? activeBundle.forms.find((f) => f.id === targetFormIds[0])
          : undefined;
      const isSingleDocx =
        singleForm?.fileFormat === 'docx' ||
        blob.type.includes('wordprocessingml') ||
        parsedHeaderName.toLowerCase().endsWith('.docx');
      const cleanFormBase = (singleForm?.formTitle || activeBundle.universityName || 'Offline_Form')
        .replace(/\.(?:docx|pdf|doc|png|jpe?g|webp|zip)$/i, '')
        .replace(/[\\/:*?"<>|\x00-\x1F]+/g, ' ')
        .trim();
      const cleanUniBase = (activeBundle.universityName || 'Offline_Forms')
        .replace(/\.(?:docx|pdf|doc|png|jpe?g|webp|zip)$/i, '')
        .replace(/[\\/:*?"<>|\x00-\x1F]+/g, ' ')
        .trim();
      const fallbackName =
        downloadMode === 'zip' && targetFormIds.length > 1
          ? `${cleanUniBase || 'Offline_Forms'}.zip`
          : `${cleanFormBase || 'Offline_Form'}.${isSingleDocx ? 'docx' : 'pdf'}`;
      let downloadName = parsedHeaderName || fallbackName;

      if (downloadFormat === 'docx' && !isSingleDocx) {
        const converted = await convertFilledBundleBlobToWord(blob, downloadName);
        blob = converted.blob;
        downloadName = converted.fileName;
      }

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = downloadName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onNotify(`Downloaded ${downloadName}`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Download failed.', 'error');
    } finally {
      setDownloadingKey(null);
    }
  };

  const handleQuickAddUniversity = async () => {
    const cleanName = quickUniName.trim();
    if (cleanName.length < 2) {
      onNotify('Enter a university name (at least 2 characters).', 'error');
      return;
    }
    setSavingQuickUni(true);
    try {
      const resp = await apiFetch<{ university: UniversityItem }>('/api/universities', {
        method: 'POST',
        body: JSON.stringify({
          name: cleanName,
          country: quickUniCountry.trim() || 'China',
        }),
      });
      const created = resp.university;
      setUniversities((prev) => {
        const filtered = prev.filter((u) => u.id !== created.id);
        return [...filtered, created].sort((a, b) => a.name.localeCompare(b.name));
      });
      setUploadUniId(String(created.id));
      setUploadCustomUni('');
      setQuickUniName('');
      setShowQuickAddUni(false);
      onNotify(`University "${created.name}" added and selected.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add university.', 'error');
    } finally {
      setSavingQuickUni(false);
    }
  };

  const handleQuickAddMajor = async () => {
    const cleanName = quickMajorName.trim();
    if (cleanName.length < 2) {
      onNotify('Enter a major name (at least 2 characters).', 'error');
      return;
    }
    setSavingQuickMajor(true);
    try {
      const resp = await apiFetch<{ major: MajorItem }>('/api/majors', {
        method: 'POST',
        body: JSON.stringify({
          name: cleanName,
          degreeLevel: quickMajorLevel || 'Bachelor',
        }),
      });
      const created = resp.major;
      setMajors((prev) => {
        const filtered = prev.filter((m) => m.id !== created.id);
        return [...filtered, created].sort((a, b) => a.name.localeCompare(b.name));
      });
      setUploadMajorId(String(created.id));
      setUploadCustomMajor('');
      setQuickMajorName('');
      setShowQuickAddMajor(false);
      onNotify(`Major "${created.name}" added and selected.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add major.', 'error');
    } finally {
      setSavingQuickMajor(false);
    }
  };

  const addFilesToUploadQueue = useCallback(
    (fileList: FileList | File[] | null | undefined) => {
      if (!fileList || fileList.length === 0) return;
      const incoming = Array.from(fileList);
      const valid: File[] = [];
      const rejectedNames: string[] = [];

      for (const file of incoming) {
        const lower = file.name.toLowerCase();
        const isAllowed = ACCEPTED_OFFLINE_FORM_EXTS.some((ext) => lower.endsWith(ext));
        if (isAllowed) {
          valid.push(file);
        } else {
          rejectedNames.push(file.name);
        }
      }

      if (rejectedNames.length > 0) {
        onNotify(
          `Skipped unsupported file(s): ${rejectedNames.join(', ')}. Supported: .doc, .docx, .pdf, .jpg, .png, .webp.`,
          'error'
        );
      }
      if (valid.length === 0) return;

      setUploadQueue((prev) => {
        const activePrev = prev.filter((item) => item.status !== 'done');
        const seen = new Set(
          activePrev.map((it) => `${it.file.name}|${it.file.size}|${it.file.lastModified}`)
        );
        const added: QueuedUploadForm[] = [];
        for (const f of valid) {
          const sig = `${f.name}|${f.size}|${f.lastModified}`;
          if (seen.has(sig)) continue;
          seen.add(sig);
          const defaultTitle =
            activePrev.length === 0 && valid.length === 1 && uploadTitle.trim()
              ? uploadTitle.trim()
              : stripFormFileExtension(f.name);
          added.push({
            id: `${sig}|${Math.random().toString(36).slice(2, 8)}`,
            file: f,
            formTitle: defaultTitle,
            status: 'pending',
          });
        }
        return [...activePrev, ...added];
      });
    },
    [onNotify, uploadTitle]
  );

  const removeQueuedUploadFile = (id: string) => {
    setUploadQueue((prev) => prev.filter((item) => item.id !== id));
  };

  const updateQueuedFormTitle = (id: string, nextTitle: string) => {
    setUploadQueue((prev) =>
      prev.map((item) => (item.id === id ? { ...item, formTitle: nextTitle } : item))
    );
  };

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const pendingItems = uploadQueue.filter((item) => item.status !== 'done');
    if (pendingItems.length === 0) {
      onNotify('Please pick one or more .doc, .docx, .pdf, or image application form files.', 'error');
      return;
    }

    const chosenUni = universities.find((u) => String(u.id) === uploadUniId);
    let resolvedUniId = chosenUni ? String(chosenUni.id) : '';
    let universityName = uploadCustomUni.trim() || chosenUni?.name || '';
    if (!universityName) {
      onNotify('Select a university or enter the university name.', 'error');
      return;
    }

    const chosenMajor = majors.find((m) => String(m.id) === uploadMajorId);
    const majorName = uploadCustomMajor.trim() || chosenMajor?.name || '';

    setUploading(true);
    setUploadProgressText(`Preparing ${pendingItems.length} form${pendingItems.length === 1 ? '' : 's'}...`);

    try {
      // Resolve/create custom university & major once so all queued files share the exact same universityId
      if (!resolvedUniId && uploadCustomUni.trim()) {
        try {
          const uniResp = await apiFetch<{ university: UniversityItem }>('/api/universities', {
            method: 'POST',
            body: JSON.stringify({
              name: universityName,
              country: 'China',
            }),
          });
          if (uniResp?.university?.id) {
            resolvedUniId = String(uniResp.university.id);
            universityName = uniResp.university.name;
            setUniversities((prev) => {
              const filtered = prev.filter((u) => u.id !== uniResp.university.id);
              return [...filtered, uniResp.university].sort((a, b) => a.name.localeCompare(b.name));
            });
          }
        } catch {
          // Server upload endpoint also safely resolves universityName as fallback
        }
      }

      if (!chosenMajor && uploadCustomMajor.trim()) {
        try {
          const majResp = await apiFetch<{ major: MajorItem }>('/api/majors', {
            method: 'POST',
            body: JSON.stringify({
              name: majorName,
              degreeLevel: 'Bachelor',
            }),
          });
          if (majResp?.major?.id) {
            setMajors((prev) => {
              const filtered = prev.filter((m) => m.id !== majResp.major.id);
              return [...filtered, majResp.major].sort((a, b) => a.name.localeCompare(b.name));
            });
          }
        } catch {
          // Non-blocking fallback
        }
      }

      let savedCount = 0;
      let failedCount = 0;
      let totalMappedSlots = 0;
      let lastSavedTitle = '';
      let lastSavedUni = universityName;

      let lastSavedFormId: number | null = null;
      for (let i = 0; i < pendingItems.length; i++) {
        const item = pendingItems[i];
        const fallbackTitle =
          pendingItems.length === 1 && uploadTitle.trim()
            ? uploadTitle.trim()
            : item.formTitle.trim() || stripFormFileExtension(item.file.name) || `${universityName} Form ${i + 1}`;

        setUploadProgressText(
          `Uploading ${i + 1} of ${pendingItems.length}: ${fallbackTitle}...`
        );
        setUploadQueue((prev) =>
          prev.map((q) =>
            q.id === item.id ? { ...q, status: 'uploading', errorMessage: undefined } : q
          )
        );

        try {
          const fd = new FormData();
          fd.append('file', item.file);
          if (resolvedUniId) fd.append('universityId', resolvedUniId);
          fd.append('universityName', universityName);
          if (majorName) fd.append('majorName', majorName);
          if (uploadFillPrompt.trim()) fd.append('fillPrompt', uploadFillPrompt.trim());
          fd.append('formTitle', fallbackTitle);

          const resp = await apiFetch<{ form?: OfflineFormTemplate }>('/api/offline-forms/upload', {
            method: 'POST',
            body: fd,
          });

          const savedForm = resp?.form;
          const savedSlots = Array.isArray(savedForm?.slots) ? savedForm.slots : [];
          if (savedForm && typeof savedForm === 'object' && savedForm.id) {
            if (savedForm.universityId && !resolvedUniId) {
              resolvedUniId = String(savedForm.universityId);
            }
            if (savedForm.universityName) {
              lastSavedUni = savedForm.universityName;
            }
            lastSavedTitle = savedForm.formTitle || fallbackTitle;
            lastSavedFormId = savedForm.id;
            totalMappedSlots += savedSlots.length;
            setForms((prev) => [
              savedForm,
              ...prev.filter((existing): existing is OfflineFormTemplate => Boolean(existing && existing.id)),
            ]);
          }

          savedCount += 1;
          setUploadQueue((prev) =>
            prev.map((q) =>
              q.id === item.id
                ? {
                    ...q,
                    status: 'done',
                    savedSlotsCount: savedSlots.length,
                    errorMessage: undefined,
                  }
                : q
            )
          );
        } catch (fileErr) {
          failedCount += 1;
          const msg = fileErr instanceof Error ? fileErr.message : 'Upload failed.';
          setUploadQueue((prev) =>
            prev.map((q) =>
              q.id === item.id ? { ...q, status: 'error', errorMessage: msg } : q
            )
          );
        }
      }

      if (savedCount > 0) {
        onLibraryChanged?.();
      }
      if (savedCount > 0 && failedCount === 0) {
        setUploadOpen(false);
        setUploadQueue([]);
        setUploadTitle('');
        setUploadCustomUni('');
        setUploadUniId('');
        setUploadCustomMajor('');
        setUploadMajorId('');
        setUploadFillPrompt('');
        setShowQuickAddUni(false);
        setShowQuickAddMajor(false);

        if (savedCount === 1) {
          onNotify(
            totalMappedSlots > 0
              ? `Saved "${lastSavedTitle}" under ${lastSavedUni} (${totalMappedSlots} fields mapped). Ekhon Deep Analysis review korun.`
              : `Saved "${lastSavedTitle}" under ${lastSavedUni}.`,
            'success'
          );
        } else {
          onNotify(
            `Uploaded ${savedCount} forms under ${lastSavedUni}. Prothom form-er Deep Analysis review khula hocche.`,
            'success'
          );
        }

        if (lastSavedFormId && isAdmin) {
          setReviewFormTarget({
            id: lastSavedFormId,
            formTitle: lastSavedTitle,
            universityName: lastSavedUni || universityName,
          });
        }
      } else if (savedCount > 0 && failedCount > 0) {
        onNotify(
          `Saved ${savedCount} form(s) under ${lastSavedUni}, but ${failedCount} failed. Fix or remove the failed file(s) and retry.`,
          'error'
        );
      } else if (failedCount > 0) {
        onNotify(
          `Failed to upload ${failedCount} form${failedCount === 1 ? '' : 's'}. Check the error message on each item.`,
          'error'
        );
      }
    } finally {
      setUploading(false);
      setUploadProgressText('');
    }
  };

  const handleDeleteTemplate = async (id: number) => {
    setDeletingSingleFormId(id);
    try {
      await apiFetch(`/api/offline-forms/${id}`, { method: 'DELETE' });
      const remaining = forms.filter((f) => f.id !== id);
      setForms(remaining);
      setSelectedFormIds((prev) => prev.filter((fid) => fid !== id));
      setSelectedFormIdsForBulkDelete((prev) => prev.filter((fid) => fid !== id));
      setConfirmDeleteId(null);
      setTrashCount((c) => c + 1);
      if (activeBundle) {
        const updatedForms = activeBundle.forms.filter((f) => f.id !== id);
        if (updatedForms.length === 0) {
          closeFillModal();
        } else {
          setActiveBundle({ ...activeBundle, forms: updatedForms });
        }
      }
      onNotify('Moved offline form to 30-day Trash.', 'info');
      onLibraryChanged?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to move form to Trash.', 'error');
    } finally {
      setDeletingSingleFormId(null);
    }
  };

  const openOfflineTrashModal = async () => {
    setShowTrashModal(true);
    setConfirmPurgeFormId(null);
    setLoadingTrashForms(true);
    try {
      const resp = await apiFetch<{ forms: TrashOfflineFormItem[] }>('/api/offline-forms/trash');
      setTrashForms(resp.forms || []);
      setTrashCount((resp.forms || []).length);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load Trash.', 'error');
    } finally {
      setLoadingTrashForms(false);
    }
  };

  const handleRestoreOfflineForm = async (item: TrashOfflineFormItem) => {
    setRestoringFormId(item.id);
    try {
      await apiFetch(`/api/offline-forms/${item.id}/restore`, { method: 'POST' });
      setTrashForms((prev) => prev.filter((t) => t.id !== item.id));
      setTrashCount((c) => Math.max(0, c - 1));
      onNotify(`Restored "${item.formTitle}" from Trash.`, 'success');
      void loadInitialData();
      onLibraryChanged?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to restore offline form.', 'error');
    } finally {
      setRestoringFormId(null);
    }
  };

  const handlePurgeOfflineForm = async (item: TrashOfflineFormItem) => {
    setPurgingFormId(item.id);
    try {
      await apiFetch(`/api/offline-forms/${item.id}/permanent`, { method: 'DELETE' });
      setTrashForms((prev) => prev.filter((t) => t.id !== item.id));
      setTrashCount((c) => Math.max(0, c - 1));
      setConfirmPurgeFormId(null);
      onNotify(`Permanently deleted "${item.formTitle}".`, 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to purge offline form.', 'error');
    } finally {
      setPurgingFormId(null);
    }
  };

  const toggleEditMode = () => {
    setEditMode((prev) => {
      const next = !prev;
      if (!next) {
        setSelectedFormIdsForBulkDelete([]);
        setConfirmBulkDeleteForms(false);
        setConfirmDeleteId(null);
        setConfirmDeleteBundleKey(null);
      }
      return next;
    });
  };

  const toggleFormBulkSelection = (formId: number) => {
    setSelectedFormIdsForBulkDelete((prev) =>
      prev.includes(formId) ? prev.filter((id) => id !== formId) : [...prev, formId]
    );
  };

  const toggleBundleBulkSelection = (bundle: UniversityBundle) => {
    const bundleIds = bundle.forms.map((f) => f.id);
    const allSelected = bundleIds.length > 0 && bundleIds.every((id) => selectedFormIdsForBulkDelete.includes(id));
    if (allSelected) {
      setSelectedFormIdsForBulkDelete((prev) => prev.filter((id) => !bundleIds.includes(id)));
    } else {
      setSelectedFormIdsForBulkDelete((prev) => Array.from(new Set([...prev, ...bundleIds])));
    }
  };

  const allVisibleFormIds = useMemo(
    () => universityBundles.flatMap((b) => b.forms.map((f) => f.id)),
    [universityBundles]
  );

  const toggleSelectAllVisibleForms = () => {
    const allSelected =
      allVisibleFormIds.length > 0 &&
      allVisibleFormIds.every((id) => selectedFormIdsForBulkDelete.includes(id));
    if (allSelected) {
      setSelectedFormIdsForBulkDelete((prev) =>
        prev.filter((id) => !allVisibleFormIds.includes(id))
      );
    } else {
      setSelectedFormIdsForBulkDelete((prev) =>
        Array.from(new Set([...prev, ...allVisibleFormIds]))
      );
    }
  };

  const handleBulkDeleteSelectedForms = async () => {
    if (selectedFormIdsForBulkDelete.length === 0) return;
    setDeletingBulkForms(true);
    try {
      const resp = await apiFetch<{ ok: boolean; deletedIds: number[] }>(
        '/api/offline-forms/delete-bundle',
        {
          method: 'POST',
          body: JSON.stringify({ formIds: selectedFormIdsForBulkDelete }),
        }
      );
      const deletedSet = new Set(resp.deletedIds || selectedFormIdsForBulkDelete);
      setForms((prev) => prev.filter((f) => !deletedSet.has(f.id)));
      setSelectedFormIdsForBulkDelete([]);
      setConfirmBulkDeleteForms(false);
      setConfirmDeleteId(null);
      setConfirmDeleteBundleKey(null);
      setTrashCount((c) => c + deletedSet.size);
      if (activeBundle && activeBundle.forms.every((f) => deletedSet.has(f.id))) {
        closeFillModal();
      }
      onNotify(
        `Moved ${deletedSet.size} offline form${deletedSet.size === 1 ? '' : 's'} to 30-day Trash.`,
        'info'
      );
      onLibraryChanged?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to move selected forms to Trash.', 'error');
    } finally {
      setDeletingBulkForms(false);
    }
  };

  const handleReAnalyzeSelectedForms = async () => {
    if (!activeBundle || selectedFormIds.length === 0) {
      onNotify('Select at least one form to re-analyze.', 'error');
      return;
    }
    setReAnalyzingForms(true);
    try {
      const updatedSlotsById = new Map<number, OfflineFormTemplate['slots']>();
      let totalFields = 0;
      for (const fid of selectedFormIds) {
        const resp = await apiFetch<{ slots: OfflineFormTemplate['slots'] }>(
          `/api/offline-forms/${fid}/auto-detect`,
          {
            method: 'POST',
            body: JSON.stringify({}),
          }
        );
        const nextSlots = Array.isArray(resp?.slots) ? resp.slots : [];
        updatedSlotsById.set(fid, nextSlots);
        totalFields += nextSlots.length;
      }

      setForms((prev) =>
        prev.map((f) =>
          updatedSlotsById.has(f.id) ? { ...f, slots: updatedSlotsById.get(f.id)! } : f
        )
      );
      setActiveBundle((prev) => {
        if (!prev) return prev;
        const nextForms = prev.forms.map((f) =>
          updatedSlotsById.has(f.id) ? { ...f, slots: updatedSlotsById.get(f.id)! } : f
        );
        return {
          ...prev,
          forms: nextForms,
          totalMappedFields: nextForms.reduce((acc, f) => acc + (f.slots?.length || 0), 0),
        };
      });

      if (selectedStudent) {
        await inspectBundleFields(selectedFormIds, selectedStudent.id);
      }
      onNotify(
        `Re-analyzed ${selectedFormIds.length} form(s): detected ${totalFields} fillable field(s).`,
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to re-analyze form.', 'error');
    } finally {
      setReAnalyzingForms(false);
    }
  };

  const handleDeleteUniversityBundle = async (bundle: UniversityBundle) => {
    const formIds = bundle.forms.map((f) => f.id);
    if (formIds.length === 0) return;
    setDeletingBundleKey(bundle.groupKey);
    try {
      await apiFetch('/api/offline-forms/delete-bundle', {
        method: 'POST',
        body: JSON.stringify({ formIds }),
      });
      const deletedSet = new Set(formIds);
      setForms((prev) => prev.filter((f) => !deletedSet.has(f.id)));
      setConfirmDeleteBundleKey(null);
      setTrashCount((c) => c + formIds.length);
      if (activeBundle?.groupKey === bundle.groupKey) {
        closeFillModal();
      }
      onNotify(
        `Moved ${formIds.length} offline form${formIds.length === 1 ? '' : 's'} for ${bundle.universityName} to 30-day Trash.`,
        'info'
      );
      onLibraryChanged?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to move university forms to Trash.', 'error');
    } finally {
      setDeletingBundleKey(null);
    }
  };

  // Partition fields for Selected Student: Missing (highlighted) vs Already Available
  const missingFields = useMemo(
    () =>
      bundleFields.filter((f) => {
        if (f.key === 'studentPhoto') return !hasStudentPhoto && !uploadedPhotoBase64;
        return f.missingInPortfolio;
      }),
    [bundleFields, hasStudentPhoto, uploadedPhotoBase64]
  );

  const presentPortfolioFields = useMemo(
    () =>
      bundleFields.filter((f) => {
        if (f.key === 'studentPhoto') return hasStudentPhoto || Boolean(uploadedPhotoBase64);
        return !f.missingInPortfolio;
      }),
    [bundleFields, hasStudentPhoto, uploadedPhotoBase64]
  );

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          {isManageMode ? (
            <>
              <h2 className="font-serif-display text-lg font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                Manage University Forms
              </h2>
              <p className="text-xs text-[#475569] dark:text-[#E3AFC6]">
                View saved autofill rules, upload new university packs, edit/delete forms, or restore from Trash.
              </p>
            </>
          ) : (
            <h1 className="font-serif-display text-2xl font-bold text-[#1E293B] sm:text-3xl dark:text-[#FFF0F6]">
              Offline Application Forms
            </h1>
          )}
        </div>

        {isManageMode && (
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => setShowSavedRules((v) => !v)}
              className="neu-pill inline-flex min-h-[42px] cursor-pointer items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold text-[#1E293B] transition hover:text-[#2563EB] dark:text-[#F5EE9D]"
            >
              <ShieldCheck className="h-4 w-4 text-[#2563EB] dark:text-[#F5EE9D]" />
              <span>Saved Rules ({savedRules.filter((r) => r.enabled).length})</span>
              {showSavedRules ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>

            <button
              type="button"
              onClick={() => void openOfflineTrashModal()}
              className="neu-pill inline-flex min-h-[42px] cursor-pointer items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold text-[#1E293B] transition hover:text-[#991B1B] dark:text-[#FFF0F6] dark:hover:text-[#FDA4AF]"
            >
              <Archive className="h-4 w-4" />
              <span className="tabular-nums">Trash ({trashCount})</span>
            </button>

            <button
              type="button"
              onClick={toggleEditMode}
              className={`inline-flex min-h-[42px] cursor-pointer items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition ${
                editMode
                  ? 'border border-white/60 bg-red-600 text-white shadow-[4px_4px_10px_rgba(145,160,185,0.45)] hover:bg-red-700'
                  : 'neu-pill text-[#1E293B] hover:text-[#2563EB] dark:text-[#FFF0F6]'
              }`}
            >
              {editMode ? <Check className="h-4 w-4" /> : <Pencil className="h-4 w-4" />}
              <span>{editMode ? 'Done' : 'Edit'}</span>
            </button>

            <button
              type="button"
              onClick={() => setUploadOpen((v) => !v)}
              className="inline-flex min-h-[42px] cursor-pointer items-center gap-2 rounded-xl border border-white/60 bg-[#2563EB] px-4 py-2.5 text-sm font-semibold text-white shadow-[4px_4px_10px_rgba(145,160,185,0.45)] transition hover:bg-[#1d4ed8] dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414] dark:hover:bg-[#ff9ec0]"
            >
              <Plus className="h-4 w-4" />
              <span>Upload University Forms</span>
            </button>
          </div>
        )}
      </div>

      {isManageMode && showSavedRules && (
        <div className="neu-card rounded-2xl p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[#2563EB] dark:text-[#F5EE9D]" />
              <h2 className="text-xs font-bold uppercase tracking-wider text-[#1E293B] dark:text-[#FFF0F6]">
                Permanent &amp; Control Panel Offline Form Rules — Active on Form Generation
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setShowSavedRules(false)}
              className="neu-pill rounded-lg p-1.5 text-[#475569] transition hover:text-[#2563EB] dark:text-[#E3AFC6]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {savedRules
              .filter((r) => r.enabled)
              .map((rule, idx) => (
                <div
                  key={rule.id}
                  className="neu-inset rounded-xl p-3"
                >
                  <p className="text-xs font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                    {idx + 1}. {rule.title}
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-[#475569] dark:text-[#E3AFC6]">
                    {rule.summary}
                  </p>
                </div>
              ))}
          </div>
        </div>
      )}

      {isManageMode && editMode && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50/85 px-4 py-3 text-xs dark:border-red-500/30 dark:bg-red-950/30">
          <div className="flex flex-wrap items-center gap-2.5 text-red-900 dark:text-red-100">
            <Trash2 className="h-4 w-4 text-red-600 dark:text-red-400" />
            <span className="font-semibold">
              Edit Mode Active — Delete individual forms or entire university bundles below.
            </span>
            <span className="font-mono-tabular text-[11px] text-red-700 dark:text-red-300">
              {selectedFormIdsForBulkDelete.length} form
              {selectedFormIdsForBulkDelete.length === 1 ? '' : 's'} selected
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {allVisibleFormIds.length > 0 && (
              <button
                type="button"
                onClick={toggleSelectAllVisibleForms}
                className="rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-800 hover:bg-red-50 dark:border-red-500/40 dark:bg-[#2A1421] dark:text-red-200"
              >
                {allVisibleFormIds.every((id) => selectedFormIdsForBulkDelete.includes(id))
                  ? 'Clear Selection'
                  : `Select All (${allVisibleFormIds.length})`}
              </button>
            )}

            {selectedFormIdsForBulkDelete.length > 0 &&
              (confirmBulkDeleteForms ? (
                <div className="inline-flex items-center gap-1.5 rounded-lg bg-white px-2.5 py-1 ring-1 ring-red-300 dark:bg-[#2A1421] dark:ring-red-500/40">
                  <span className="font-bold text-red-700 dark:text-red-300">
                    Delete {selectedFormIdsForBulkDelete.length} form
                    {selectedFormIdsForBulkDelete.length === 1 ? '' : 's'}?
                  </span>
                  <button
                    type="button"
                    disabled={deletingBulkForms}
                    onClick={() => void handleBulkDeleteSelectedForms()}
                    className="inline-flex items-center gap-1 rounded-md bg-red-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-red-700 disabled:opacity-50"
                  >
                    {deletingBulkForms && <Loader2 className="h-3 w-3 animate-spin" />}
                    <span>Confirm Delete</span>
                  </button>
                  <button
                    type="button"
                    disabled={deletingBulkForms}
                    onClick={() => setConfirmBulkDeleteForms(false)}
                    className="rounded-md px-2 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/10"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmBulkDeleteForms(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-bold text-white transition hover:bg-red-700"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Delete Selected ({selectedFormIdsForBulkDelete.length})</span>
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

      {/* Upload Form Drawer */}
      {isManageMode && uploadOpen && (
        <form
          onSubmit={handleUploadSubmit}
          className="neu-card rounded-2xl p-5"
        >
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <Upload className="h-5 w-5 text-[#2563EB] dark:text-[#FF8EB4]" />
              <div>
                <h2 className="font-serif-display text-lg font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                  Add University Offline Forms
                </h2>
                <p className="text-[11px] text-[#475569] dark:text-[#E3AFC6]">
                  Select one or multiple forms for this university and upload them together as a pack.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setUploadOpen(false)}
              className="neu-pill rounded-lg p-1.5 text-[#475569] transition hover:text-[#2563EB] dark:text-[#E3AFC6]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            {/* University Selector + Add New University */}
            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label className="block text-xs font-semibold uppercase tracking-wide text-[#334155] dark:text-[#E3AFC6]">
                  Select University
                </label>
                <button
                  type="button"
                  onClick={() => setShowQuickAddUni((v) => !v)}
                  className="neu-pill inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-bold text-[#1E293B] transition hover:text-[#2563EB] dark:text-[#F5EE9D]"
                >
                  <Plus className="h-3 w-3" />
                  <span>{showQuickAddUni ? 'Close' : 'Add New University'}</span>
                </button>
              </div>
              <select
                value={uploadUniId}
                onChange={(e) => {
                  setUploadUniId(e.target.value);
                  if (e.target.value) setUploadCustomUni('');
                }}
                className="neu-inset w-full rounded-xl px-3 py-2.5 text-sm text-[#1E293B] outline-none dark:text-[#FFF0F6]"
              >
                <option value="">-- Choose from CRM or type custom --</option>
                {universities.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={uploadCustomUni}
                onChange={(e) => {
                  setUploadCustomUni(e.target.value);
                  if (e.target.value) setUploadUniId('');
                }}
                placeholder="Or type custom university name (auto-saved)..."
                className="neu-inset mt-2 w-full rounded-xl px-3 py-2 text-sm text-[#1E293B] outline-none dark:text-[#FFF0F6]"
              />

              {showQuickAddUni && (
                <div className="neu-inset mt-2 rounded-xl p-3">
                  <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-[#1E293B] dark:text-[#F5EE9D]">
                    Quick Add University to CRM
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      value={quickUniName}
                      onChange={(e) => setQuickUniName(e.target.value)}
                      placeholder="University name..."
                      className="neu-inset min-w-[160px] flex-1 rounded-lg px-2.5 py-1.5 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                    />
                    <input
                      type="text"
                      value={quickUniCountry}
                      onChange={(e) => setQuickUniCountry(e.target.value)}
                      placeholder="Country"
                      className="neu-inset w-24 rounded-lg px-2.5 py-1.5 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                    />
                    <button
                      type="button"
                      disabled={savingQuickUni}
                      onClick={() => void handleQuickAddUniversity()}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-white/60 bg-[#2563EB] px-3 py-1.5 text-xs font-bold text-white shadow-[3px_3px_8px_rgba(145,160,185,0.4)] hover:bg-[#1d4ed8] disabled:opacity-50 dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414]"
                    >
                      {savingQuickUni ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Check className="h-3 w-3" />
                      )}
                      <span>Save</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Major Selector + Add New Major */}
            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label className="block text-xs font-semibold uppercase tracking-wide text-[#334155] dark:text-[#E3AFC6]">
                  Select Major (Optional)
                </label>
                <button
                  type="button"
                  onClick={() => setShowQuickAddMajor((v) => !v)}
                  className="neu-pill inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-bold text-[#1E293B] transition hover:text-[#2563EB] dark:text-[#F5EE9D]"
                >
                  <Plus className="h-3 w-3" />
                  <span>{showQuickAddMajor ? 'Close' : 'Add New Major'}</span>
                </button>
              </div>
              <select
                value={uploadMajorId}
                onChange={(e) => {
                  setUploadMajorId(e.target.value);
                  if (e.target.value) setUploadCustomMajor('');
                }}
                className="neu-inset w-full rounded-xl px-3 py-2.5 text-sm text-[#1E293B] outline-none dark:text-[#FFF0F6]"
              >
                <option value="">-- Choose major or type custom --</option>
                {majors.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} {m.degreeLevel ? `(${m.degreeLevel})` : ''}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={uploadCustomMajor}
                onChange={(e) => {
                  setUploadCustomMajor(e.target.value);
                  if (e.target.value) setUploadMajorId('');
                }}
                placeholder="Or type custom major name (auto-saved)..."
                className="neu-inset mt-2 w-full rounded-xl px-3 py-2 text-sm text-[#1E293B] outline-none dark:text-[#FFF0F6]"
              />

              {showQuickAddMajor && (
                <div className="neu-inset mt-2 rounded-xl p-3">
                  <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-[#1E293B] dark:text-[#F5EE9D]">
                    Quick Add Major to CRM
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      value={quickMajorName}
                      onChange={(e) => setQuickMajorName(e.target.value)}
                      placeholder="Major name (e.g. Computer Science)..."
                      className="neu-inset min-w-[160px] flex-1 rounded-lg px-2.5 py-1.5 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                    />
                    <select
                      value={quickMajorLevel}
                      onChange={(e) => setQuickMajorLevel(e.target.value)}
                      className="neu-inset rounded-lg px-2 py-1.5 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                    >
                      <option value="Bachelor">Bachelor</option>
                      <option value="Master">Master</option>
                      <option value="PhD">PhD</option>
                      <option value="Diploma">Diploma</option>
                      <option value="Chinese Language">Chinese Language</option>
                    </select>
                    <button
                      type="button"
                      disabled={savingQuickMajor}
                      onClick={() => void handleQuickAddMajor()}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-white/60 bg-[#2563EB] px-3 py-1.5 text-xs font-bold text-white shadow-[3px_3px_8px_rgba(145,160,185,0.4)] hover:bg-[#1d4ed8] disabled:opacity-50 dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414]"
                    >
                      {savingQuickMajor ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Check className="h-3 w-3" />
                      )}
                      <span>Save</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Form Title (for single upload or fallback) */}
            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[#334155] dark:text-[#E3AFC6]">
                {uploadQueue.length > 1 ? 'Default Form Title (Individual titles editable below)' : 'Form Title (Optional)'}
              </label>
              <input
                type="text"
                value={uploadTitle}
                onChange={(e) => {
                  const val = e.target.value;
                  setUploadTitle(val);
                  if (uploadQueue.length === 1 && uploadQueue[0].status !== 'done') {
                    updateQueuedFormTitle(
                      uploadQueue[0].id,
                      val || stripFormFileExtension(uploadQueue[0].file.name)
                    );
                  }
                }}
                placeholder="Auto-uses each file name if left blank..."
                className="neu-inset w-full rounded-xl px-3 py-2.5 text-sm text-[#1E293B] outline-none dark:text-[#FFF0F6]"
              />
              <p className="mt-2 text-xs text-[#475569] dark:text-[#E3AFC6]">
                Supports Word (.doc, .docx), PDF (.pdf), and scanned images (.jpg, .png, .webp). Select multiple files at once.
              </p>
            </div>

            {/* Multi-File Dropzone */}
            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[#334155] dark:text-[#E3AFC6]">
                Upload Form Files (Single or Multiple)
              </label>
              <label
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOverUpload(true);
                }}
                onDragLeave={() => setDragOverUpload(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOverUpload(false);
                  addFilesToUploadQueue(e.dataTransfer.files);
                }}
                className={`neu-inset flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-4 py-4 text-center transition ${
                  dragOverUpload
                    ? 'border-[#2563EB] bg-[#EFE94E]/25 dark:border-[#EFE94E]'
                    : 'border-[#94A3B8]/60 hover:border-[#2563EB] dark:border-white/20'
                }`}
              >
                <Upload className="mb-1 h-5 w-5 text-[#2563EB] dark:text-[#FF8EB4]" />
                <span className="max-w-full truncate text-xs font-semibold text-[#1E293B] dark:text-[#FFF0F6]">
                  {uploadQueue.length > 0
                    ? `${uploadQueue.length} file${uploadQueue.length === 1 ? '' : 's'} queued — Click or drop to add more`
                    : 'Choose or drop multiple .doc, .docx, .pdf, or image files'}
                </span>
                <span className="mt-0.5 text-[11px] text-[#475569] dark:text-[#E3AFC6]">
                  Hold Ctrl / Shift to select all forms of a university at once
                </span>
                <input
                  type="file"
                  multiple
                  accept=".doc,.docx,.pdf,.jpg,.jpeg,.png,.webp,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/pdf,image/*"
                  onChange={(e) => {
                    addFilesToUploadQueue(e.target.files);
                    e.target.value = '';
                  }}
                  className="hidden"
                />
              </label>
            </div>

            {/* Queued Files List with Editable Titles & Live Progress */}
            {uploadQueue.length > 0 && (
              <div className="neu-inset md:col-span-2 rounded-xl p-3.5">
                <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-bold uppercase tracking-wide text-[#1E293B] dark:text-[#FFF0F6]">
                    Queued University Forms ({uploadQueue.length})
                  </p>
                  <div className="flex items-center gap-2">
                    <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-white/60 bg-[#EFE94E] px-2.5 py-1 text-[11px] font-bold text-[#141414] shadow-[3px_3px_8px_rgba(145,160,185,0.4)] transition hover:brightness-95">
                      <Plus className="h-3 w-3" />
                      <span>Add More Files</span>
                      <input
                        type="file"
                        multiple
                        accept=".doc,.docx,.pdf,.jpg,.jpeg,.png,.webp,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/pdf,image/*"
                        onChange={(e) => {
                          addFilesToUploadQueue(e.target.files);
                          e.target.value = '';
                        }}
                        className="hidden"
                      />
                    </label>
                    {!uploading && (
                      <button
                        type="button"
                        onClick={() => setUploadQueue([])}
                        className="rounded-lg px-2 py-1 text-[11px] font-semibold text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/30"
                      >
                        Clear All
                      </button>
                    )}
                  </div>
                </div>

                <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
                  {uploadQueue.map((item, idx) => (
                    <div
                      key={item.id}
                      className={`flex flex-wrap items-center gap-2.5 rounded-xl px-3 py-2 text-xs ${
                        item.status === 'error'
                          ? 'border border-red-300 bg-red-50/85 dark:border-red-500/40 dark:bg-red-950/25'
                          : item.status === 'done'
                          ? 'border border-emerald-300 bg-emerald-50/80 dark:border-emerald-500/35 dark:bg-emerald-950/20'
                          : item.status === 'uploading'
                          ? 'border border-amber-300 bg-amber-50/80 dark:bg-amber-950/20'
                          : 'neu-card'
                      }`}
                    >
                      <span className="font-mono-tabular w-5 shrink-0 text-center font-bold text-[#475569] dark:text-[#E3AFC6]">
                        {idx + 1}.
                      </span>
                      <span className="neu-pill shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                        {getFileFormatLabel(item.file.name)}
                      </span>
                      <div className="min-w-[180px] flex-1">
                        <input
                          type="text"
                          disabled={uploading || item.status === 'done'}
                          value={item.formTitle}
                          onChange={(e) => updateQueuedFormTitle(item.id, e.target.value)}
                          placeholder="Form title..."
                          className="neu-inset w-full rounded-lg px-2.5 py-1 text-xs font-semibold text-[#1E293B] outline-none disabled:opacity-70 dark:text-[#FFF0F6]"
                        />
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[10px] text-[#475569] dark:text-[#E3AFC6]">
                          <span className="truncate max-w-[260px]">{item.file.name}</span>
                          <span>• {formatBytesCompact(item.file.size)}</span>
                          {item.errorMessage && (
                            <span className="font-semibold text-red-600 dark:text-red-400">
                              • {item.errorMessage}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        {item.status === 'uploading' && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#2563EB] dark:text-[#F5EE9D]">
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            <span>Analyzing...</span>
                          </span>
                        )}
                        {item.status === 'done' && (
                          <span className="inline-flex items-center gap-1 rounded bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                            <Check className="h-3 w-3" />
                            <span>
                              Saved{typeof item.savedSlotsCount === 'number' ? ` (${item.savedSlotsCount})` : ''}
                            </span>
                          </span>
                        )}
                        {item.status === 'error' && (
                          <span className="rounded bg-red-100 px-2 py-0.5 text-[11px] font-bold text-red-700 dark:bg-red-950/60 dark:text-red-300">
                            Failed
                          </span>
                        )}
                        {!uploading && item.status !== 'done' && (
                          <button
                            type="button"
                            onClick={() => removeQueuedUploadFile(item.id)}
                            title="Remove file from queue"
                            className="rounded-lg p-1 text-slate-400 transition hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Custom Prompt for Auto-Filling */}
            <div className="md:col-span-2">
              <div className="mb-1.5 flex items-center gap-1.5">
                <MessageSquareText className="h-3.5 w-3.5 text-[#2563EB] dark:text-[#FF8EB4]" />
                <label className="block text-xs font-semibold uppercase tracking-wide text-[#334155] dark:text-[#E3AFC6]">
                  Form Filling Prompt (How these forms should be filled)
                </label>
              </div>
              <textarea
                rows={3}
                value={uploadFillPrompt}
                onChange={(e) => setUploadFillPrompt(e.target.value)}
                placeholder="Write instructions for how this university's forms must be filled after saving (e.g. 'Put Surname + Given Name in ALL CAPS, set Degree to Bachelor and Major to Computer Science, tick Gender checkbox, fill Father phone as emergency contact, keep signature line empty')..."
                className="neu-inset w-full rounded-xl px-3 py-2.5 text-sm text-[#1E293B] outline-none dark:text-[#FFF0F6]"
              />
              <p className="mt-1 text-[11px] text-[#475569] dark:text-[#E3AFC6]">
                Optional extra instructions (applied to all queued forms). All 6 permanent rules (Split Dates, Father Emergency Contact, Degree &amp; Mailing defaults, In-Front-of-Text photo sizing, untouched checkboxes, preserved Word styling) are saved and applied automatically to every newly uploaded form.
              </p>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-semibold text-[#1E293B] dark:text-[#F5EE9D]">
              {uploadProgressText}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={uploading}
                onClick={() => setUploadOpen(false)}
                className="neu-pill cursor-pointer rounded-xl px-4 py-2 text-xs font-semibold text-[#1E293B] hover:text-[#2563EB] disabled:opacity-50 dark:text-[#E3AFC6]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={uploading || uploadQueue.filter((item) => item.status !== 'done').length === 0}
                className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-white/60 bg-[#2563EB] px-5 py-2 text-xs font-semibold text-white shadow-[4px_4px_10px_rgba(145,160,185,0.45)] transition hover:bg-[#1d4ed8] disabled:opacity-50 dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414]"
              >
                {uploading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Upload className="h-3.5 w-3.5" />
                )}
                <span>
                  {uploading
                    ? 'Uploading & Mapping Forms...'
                    : uploadQueue.filter((item) => item.status !== 'done').length > 1
                    ? `Save ${uploadQueue.filter((item) => item.status !== 'done').length} University Forms`
                    : 'Save University Form'}
                </span>
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full max-w-md">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#475569] dark:text-[#E3AFC6]" />
          <input
            type="text"
            value={libraryFilter}
            onChange={(e) => setLibraryFilter(e.target.value)}
            placeholder="Search by university name..."
            className="neu-inset w-full rounded-xl py-2.5 pl-10 pr-4 text-sm text-[#1E293B] outline-none dark:text-[#FFF0F6]"
          />
        </div>
        <div className="text-xs font-semibold text-[#475569] dark:text-[#E3AFC6]">
          {universityBundles.length}{' '}
          {universityBundles.length === 1 ? 'University' : 'Universities'}
        </div>
      </div>

      {/* University Cards Grid: Strictly University Name on top + Fill Now button on bottom */}
      {loadingList ? (
        <div className="neu-card flex items-center justify-center rounded-3xl py-16 text-sm text-[#475569] dark:text-[#E3AFC6]">
          <Loader2 className="mr-2.5 h-5 w-5 animate-spin text-[#2563EB] dark:text-[#FF8EB4]" />
          Loading university offline forms...
        </div>
      ) : universityBundles.length === 0 ? (
        <div className="neu-card rounded-3xl p-10 text-center">
          <Building2 className="mx-auto mb-3 h-10 w-10 text-[#2563EB] dark:text-[#FF8EB4]" />
          <h3 className="font-serif-display text-lg font-bold text-[#1E293B] dark:text-[#FFF0F6]">
            No Matching University Forms Found
          </h3>
          <p className="mt-1 text-sm text-[#475569] dark:text-[#E3AFC6]">
            Click <strong>Upload University Forms</strong> above to add one or multiple forms for a university.
          </p>
        </div>
      ) : (
        <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
          {universityBundles.map((bundle) => {
            const isConfirmingBundle = isManageMode && confirmDeleteBundleKey === bundle.groupKey;
            const isDeletingBundle = deletingBundleKey === bundle.groupKey;
            const hasSavedPrompt = bundle.forms.some((f) => Boolean(f.fillPrompt?.trim()));
            const bundleFormIds = bundle.forms.map((f) => f.id);
            const allBundleFormsSelected =
              bundleFormIds.length > 0 &&
              bundleFormIds.every((id) => selectedFormIdsForBulkDelete.includes(id));
            const keepFlippedOpen = isManageMode && (editMode || isConfirmingBundle);
            const frontNameLen = bundle.universityName.trim().length;
            const frontTitleSizeClass =
              frontNameLen > 46
                ? 'text-[15px] leading-[1.3]'
                : frontNameLen > 30
                  ? 'text-[17px] leading-[1.28]'
                  : 'text-[19px] leading-[1.25]';
            const rawRating = offlineFormRatings[bundle.groupKey] ?? 0;
            const bundleRating =
              rawRating >= 1 && rawRating <= 5 ? Math.round(rawRating) : 0;
            return (
              <div
                key={bundle.groupKey}
                data-flipped={keepFlippedOpen ? 'true' : undefined}
                className="offline-flip-card h-full"
              >
                <div className="offline-flip-inner">
                  {/* Front Part: Clean solid royal blue card with optional top-right 5-star rating and centered uppercase white serif university name */}
                  <div
                    aria-hidden={keepFlippedOpen}
                    className="offline-flip-face offline-flip-front relative flex h-full min-h-[170px] w-full items-center justify-center rounded-2xl bg-[#1E5AF0] px-6 py-5 text-center shadow-[0_12px_28px_rgba(30,90,240,0.28)] dark:bg-[#FF8EB4] dark:shadow-[0_12px_28px_rgba(255,142,180,0.22)]"
                  >
                    {bundleRating > 0 && (
                      <div
                        className="absolute right-4 top-3.5 flex items-center gap-0.5"
                        title={`Rating: ${bundleRating}/5`}
                        aria-label={`Rating ${bundleRating} out of 5 stars`}
                      >
                        {[1, 2, 3, 4, 5].map((starIdx) => (
                          <Star
                            key={starIdx}
                            className={`h-4 w-4 ${
                              starIdx <= bundleRating
                                ? 'fill-[#FACC15] text-[#FACC15] drop-shadow-[0_1px_2px_rgba(0,0,0,0.32)] dark:fill-[#141414] dark:text-[#141414] dark:drop-shadow-none'
                                : 'fill-transparent text-white/35 dark:text-[#141414]/25'
                            }`}
                          />
                        ))}
                      </div>
                    )}
                    <h2
                      className={`font-serif-display font-bold uppercase tracking-[0.025em] text-white break-words dark:text-[#141414] ${frontTitleSizeClass}`}
                    >
                      {bundle.universityName}
                    </h2>
                  </div>

                  {/* Back Part: Existing white card with icon, university details, View and Fill Now buttons */}
                  <div
                    className={`offline-flip-face offline-flip-back flex h-full min-h-[170px] flex-col justify-between gap-4 rounded-2xl p-5 ${
                      editMode && allBundleFormsSelected
                        ? 'border border-red-400 bg-red-50/40 shadow-[6px_6px_16px_rgba(145,160,185,0.35)] dark:border-red-400/70 dark:bg-red-950/20'
                        : 'neu-card'
                    }`}
                  >
                    {/* Clean Top: University Icon + Name + Delete Icon */}
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="flex min-w-0 items-center gap-3">
                        {editMode && (
                          <input
                            type="checkbox"
                            checked={allBundleFormsSelected}
                            onChange={() => toggleBundleBulkSelection(bundle)}
                            aria-label={`Select all ${bundle.universityName} forms`}
                            className="h-4 w-4 shrink-0 cursor-pointer rounded accent-red-600"
                          />
                        )}
                        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/60 bg-[#2563EB] text-white shadow-[3px_3px_8px_rgba(145,160,185,0.45)] dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414]">
                          <Building2 className="h-5 w-5" />
                        </div>
                        <div className="min-w-0">
                          <h2 className="font-serif-display text-lg font-bold leading-snug text-[#1E293B] dark:text-[#FFF0F6]">
                            {bundle.universityName}
                          </h2>
                          <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11px] text-[#475569] dark:text-[#E3AFC6]">
                            <span>
                              {bundle.forms.length} {bundle.forms.length === 1 ? 'form' : 'forms'}
                            </span>
                            {bundleRating > 0 && (
                              <span className="inline-flex items-center gap-0.5 font-semibold text-amber-600 dark:text-[#FACC15]">
                                • <Star className="h-3 w-3 fill-current" /> {bundleRating}/5
                              </span>
                            )}
                            {isManageMode && hasSavedPrompt ? '• Custom Prompt Saved' : ''}
                          </p>
                        </div>
                      </div>

                      {isManageMode && (
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmDeleteBundleKey((prev) =>
                              prev === bundle.groupKey ? null : bundle.groupKey
                            )
                          }
                          title={`Delete ${bundle.universityName} forms`}
                          aria-label={`Delete ${bundle.universityName}`}
                          className={`shrink-0 cursor-pointer rounded-lg p-1.5 transition ${
                            editMode
                              ? 'bg-red-50 text-red-600 hover:bg-red-100 dark:bg-red-950/40 dark:text-red-400'
                              : 'text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400'
                          }`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>

                    {isManageMode && editMode && (
                      <div className="space-y-1.5 border-t border-[#CBD5E1]/70 pt-3 dark:border-white/10">
                        {bundle.forms.map((f, fIdx) => {
                          const isFormSelected = selectedFormIdsForBulkDelete.includes(f.id);
                          const isConfirmingSingle = confirmDeleteId === f.id;
                          const isDeletingSingle = deletingSingleFormId === f.id;
                          return (
                            <div
                              key={f.id}
                              className="neu-inset flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs"
                            >
                              <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                                <input
                                  type="checkbox"
                                  checked={isFormSelected}
                                  onChange={() => toggleFormBulkSelection(f.id)}
                                  className="h-3.5 w-3.5 shrink-0 rounded accent-red-600"
                                />
                                <span className="truncate font-medium text-[#1E293B] dark:text-[#FFF0F6]">
                                  {fIdx + 1}. {f.formTitle}
                                </span>
                                <span className="shrink-0 text-[10px] uppercase text-[#475569] dark:text-[#E3AFC6]">
                                  {f.fileFormat}
                                </span>
                              </label>
                              <div className="flex shrink-0 items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => openPreviewModal(bundle, f.id)}
                                  title={`View ${f.formTitle}`}
                                  className="neu-pill inline-flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 text-[10px] font-bold text-[#1E293B] hover:text-[#2563EB] dark:text-[#F5EE9D]"
                                >
                                  <Eye className="h-3 w-3" />
                                  <span>View</span>
                                </button>
                                {isConfirmingSingle ? (
                                  <div className="flex shrink-0 items-center gap-1">
                                    <button
                                      type="button"
                                      disabled={isDeletingSingle}
                                      onClick={() => void handleDeleteTemplate(f.id)}
                                      className="rounded bg-red-600 px-2 py-0.5 text-[10px] font-bold text-white hover:bg-red-700 disabled:opacity-50"
                                    >
                                      {isDeletingSingle ? '...' : 'Delete'}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isDeletingSingle}
                                      onClick={() => setConfirmDeleteId(null)}
                                      className="px-1 text-[10px] font-semibold text-slate-500 dark:text-slate-300"
                                    >
                                      No
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(f.id)}
                                    title={`Delete ${f.formTitle}`}
                                    className="shrink-0 rounded p-1 text-red-500 hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-950/40"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {isConfirmingBundle ? (
                      <div className="flex items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50/90 px-3 py-2.5 dark:border-red-500/30 dark:bg-red-950/35">
                        <span className="text-xs font-semibold text-red-800 dark:text-red-200">
                          Delete {bundle.forms.length} form{bundle.forms.length === 1 ? '' : 's'}?
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isDeletingBundle}
                            onClick={() => void handleDeleteUniversityBundle(bundle)}
                            className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-2.5 py-1 text-xs font-bold text-white transition hover:bg-red-700 disabled:opacity-50"
                          >
                            {isDeletingBundle ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Trash2 className="h-3 w-3" />
                            )}
                            <span>Delete</span>
                          </button>
                          <button
                            type="button"
                            disabled={isDeletingBundle}
                            onClick={() => setConfirmDeleteBundleKey(null)}
                            className="neu-pill rounded-lg px-2.5 py-1 text-xs font-semibold text-[#1E293B] dark:text-slate-200"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : editMode ? (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openPreviewModal(bundle)}
                          className="neu-pill inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold text-[#1E293B] hover:text-[#2563EB] dark:text-[#FFF0F6]"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          <span>View</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openFillModal(bundle)}
                          className="inline-flex flex-1 min-h-[40px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-white/60 bg-[#2563EB] px-3 py-2 text-xs font-bold text-white shadow-[4px_4px_10px_rgba(145,160,185,0.45)] transition hover:bg-[#1d4ed8] dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414]"
                        >
                          <Sparkles className="h-3.5 w-3.5 text-white dark:text-[#141414]" />
                          <span>Fill Now</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteBundleKey(bundle.groupKey)}
                          className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-bold text-red-700 transition hover:bg-red-100 dark:border-red-500/30 dark:bg-red-950/35 dark:text-red-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>Delete All</span>
                        </button>
                      </div>
                    ) : (
                      /* Clean Bottom: Instant View + Fill Now Buttons */
                      <div className="flex items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => openPreviewModal(bundle)}
                          className="neu-pill inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold text-[#1E293B] transition hover:text-[#2563EB] dark:text-[#FFF0F6]"
                        >
                          <Eye className="h-4 w-4" />
                          <span>View</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openFillModal(bundle)}
                          className="inline-flex flex-1 min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-white/60 bg-[#2563EB] px-4 py-2.5 text-sm font-bold text-white shadow-[4px_4px_10px_rgba(145,160,185,0.45)] transition hover:bg-[#1d4ed8] dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414] dark:hover:bg-[#ff9ec0]"
                        >
                          <Sparkles className="h-4 w-4 text-white dark:text-[#141414]" />
                          <span>Fill Now</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* FILL NOW POPUP MODAL */}
      {activeBundle && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-3 sm:p-5 backdrop-blur-xs"
          onClick={closeFillModal}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="neu-card flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl"
          >
            {/* Modal Header */}
            <div className="flex items-start justify-between gap-4 border-b border-[#CBD5E1]/70 px-6 py-4 dark:border-white/10">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#2563EB] dark:text-[#FF8EB4]">
                  Offline Form Auto-Filler
                </p>
                <h2 className="font-serif-display text-xl font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                  {activeBundle.universityName}
                </h2>
              </div>
              <button
                type="button"
                onClick={closeFillModal}
                className="neu-pill cursor-pointer rounded-xl p-1.5 text-[#475569] transition hover:text-[#2563EB] dark:text-[#E3AFC6]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
              {/* Included Forms Selector Chips */}
              <div>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-bold uppercase tracking-wider text-[#334155] dark:text-[#E3AFC6]">
                    Forms to Fill ({selectedFormIds.length} of {activeBundle.forms.length} selected)
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {isAdmin && selectedFormIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          const target = activeBundle.forms.find(
                            (f) => f.id === selectedFormIds[0]
                          );
                          if (target) {
                            setReviewFormTarget({
                              id: target.id,
                              formTitle: target.formTitle,
                              universityName: target.universityName,
                            });
                          }
                        }}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#2563EB]/30 bg-[#2563EB]/10 px-2.5 py-1 text-[11px] font-bold text-[#2563EB] transition hover:bg-[#2563EB]/15 dark:border-[#FF8EB4]/30 dark:bg-[#FF8EB4]/15 dark:text-[#FF8EB4]"
                      >
                        <ShieldCheck className="h-3.5 w-3.5" />
                        <span>Deep Review</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleReAnalyzeSelectedForms}
                      disabled={reAnalyzingForms || selectedFormIds.length === 0}
                      className="neu-pill inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-bold text-[#1E293B] transition hover:text-[#2563EB] disabled:opacity-50 dark:text-[#F5EE9D]"
                    >
                      {reAnalyzingForms ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5" />
                      )}
                      <span>{reAnalyzingForms ? 'Analyzing Form...' : 'Re-Analyze Form'}</span>
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {activeBundle.forms.map((f, idx) => {
                    const checked = selectedFormIds.includes(f.id);
                    const isConfirmingDel = confirmDeleteId === f.id;
                    return (
                      <div key={f.id} className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => toggleFormInModal(f.id)}
                          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                            checked
                              ? 'border border-white/60 bg-[#2563EB] text-white shadow-[3px_3px_8px_rgba(145,160,185,0.45)] dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414]'
                              : 'neu-pill text-[#1E293B] hover:text-[#2563EB] dark:text-[#E3AFC6]'
                          }`}
                        >
                          <span
                            className={`flex h-4 w-4 items-center justify-center rounded border text-[10px] ${
                              checked
                                ? 'border-white/40 bg-white/15'
                                : 'border-[#94A3B8]/60 dark:border-white/25'
                            }`}
                          >
                            {checked && <Check className="h-3 w-3" />}
                          </span>
                          <span>
                            {idx + 1}. {f.formTitle}
                            {f.majorName ? ` (${f.majorName})` : ''}
                          </span>
                          {f.fillPrompt?.trim() && (
                            <span
                              title={f.fillPrompt}
                              className={`ml-1 rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                checked
                                  ? 'bg-[#EFE94E] text-[#141414]'
                                  : 'bg-[#EFE94E]/80 text-[#141414] dark:bg-[#2A1421] dark:text-[#EFE94E]'
                              }`}
                            >
                              Prompt
                            </span>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => openPreviewModal(activeBundle, f.id)}
                          title={`Preview ${f.formTitle}`}
                          className="neu-pill inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold text-[#1E293B] transition hover:text-[#2563EB] dark:text-[#F5EE9D]"
                        >
                          <Eye className="h-3 w-3" />
                          <span>View</span>
                        </button>
                        {isManageMode && (isConfirmingDel ? (
                          <div className="inline-flex items-center gap-1 rounded-lg bg-red-50 px-1.5 py-1 dark:bg-red-950/40">
                            <button
                              type="button"
                              onClick={() => handleDeleteTemplate(f.id)}
                              className="rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-bold text-white"
                            >
                              Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="text-[10px] font-semibold text-slate-600 dark:text-slate-300"
                            >
                              No
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(f.id)}
                            title={`Delete ${f.formTitle}`}
                            className="rounded-lg p-1 text-slate-400 transition hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/30"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        ))}
                      </div>
                    );
                  })}
                </div>

                {activeBundle.forms.some(
                  (f) => selectedFormIds.includes(f.id) && Boolean(f.fillPrompt?.trim())
                ) && (
                  <div className="neu-inset mt-2.5 rounded-xl px-3 py-2 text-xs">
                    <div className="flex items-center gap-1.5 font-bold text-[#1E293B] dark:text-[#F5EE9D]">
                      <MessageSquareText className="h-3.5 w-3.5 text-[#2563EB] dark:text-[#F5EE9D]" />
                      <span>Active Saved Fill Prompt(s)</span>
                    </div>
                    <div className="mt-1 space-y-1 text-[11px] text-[#475569] dark:text-[#E3AFC6]">
                      {activeBundle.forms
                        .filter((f) => selectedFormIds.includes(f.id) && Boolean(f.fillPrompt?.trim()))
                        .map((f) => (
                          <p key={f.id}>
                            <strong className="text-[#1E293B] dark:text-[#FFF0F6]">
                              {f.formTitle}:
                            </strong>{' '}
                            {f.fillPrompt}
                          </p>
                        ))}
                    </div>
                  </div>
                )}
              </div>

              {/* TWO BOX OPTIONS: 1. Existing File   2. Portal File */}
              <div className="grid gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => handleSourceSwitch('existing_file')}
                  className={`flex cursor-pointer items-start gap-3 rounded-2xl p-4 text-left transition ${
                    fillSource === 'existing_file'
                      ? 'neu-card ring-2 ring-[#2563EB] dark:ring-[#FF8EB4]'
                      : 'neu-inset opacity-85 hover:opacity-100'
                  }`}
                >
                  <div
                    className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                      fillSource === 'existing_file'
                        ? 'bg-[#2563EB] text-white shadow-[3px_3px_8px_rgba(145,160,185,0.45)] dark:bg-[#FF8EB4] dark:text-[#141414]'
                        : 'neu-pill text-[#1E293B] dark:text-[#FFF0F6]'
                    }`}
                  >
                    <FolderOpen className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                        1. Existing File
                      </p>
                      <span className="neu-pill rounded-md px-2 py-0.5 text-[10px] font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                        {existingFileStudents.length}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-[#475569] dark:text-[#E3AFC6]">
                      Select any saved student portfolio stored in the CRM Students box.
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => handleSourceSwitch('portal_file')}
                  className={`flex cursor-pointer items-start gap-3 rounded-2xl p-4 text-left transition ${
                    fillSource === 'portal_file'
                      ? 'neu-card ring-2 ring-[#2563EB] dark:ring-[#FF8EB4]'
                      : 'neu-inset opacity-85 hover:opacity-100'
                  }`}
                >
                  <div
                    className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                      fillSource === 'portal_file'
                        ? 'bg-[#2563EB] text-white shadow-[3px_3px_8px_rgba(145,160,185,0.45)] dark:bg-[#FF8EB4] dark:text-[#141414]'
                        : 'neu-pill text-[#1E293B] dark:text-[#FFF0F6]'
                    }`}
                  >
                    <Globe className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                        2. Portal File
                      </p>
                      <span className="neu-pill rounded-md px-2 py-0.5 text-[10px] font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                        {portalFileStudents.length}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-[#475569] dark:text-[#E3AFC6]">
                      Select student files scanned directly from university portals via extension.
                    </p>
                  </div>
                </button>
              </div>

              {/* STUDENT LIST VIEW (Exact Student Card Design) OR SELECTED STUDENT FILL VIEW */}
              {!selectedStudent ? (
                <div className="space-y-4">
                  {/* Search + Refresh / Extension Download Bar */}
                  <div className="neu-card flex flex-wrap items-center justify-between gap-3 rounded-xl p-3">
                    <div className="relative min-w-[220px] flex-1">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#475569] dark:text-[#E3AFC6]" />
                      <input
                        type="text"
                        value={studentQuery}
                        onChange={(e) => setStudentQuery(e.target.value)}
                        placeholder={
                          fillSource === 'portal_file'
                            ? 'Search portal file by name, passport no., or portal...'
                            : 'Search student by name, passport no., or university...'
                        }
                        className="neu-inset w-full rounded-lg py-2 pl-9 pr-3 text-xs text-[#1E293B] outline-none dark:text-white"
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={handleRefreshStudents}
                        disabled={refreshingStudents}
                        className="neu-pill inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold text-[#1E293B] transition hover:text-[#2563EB] disabled:opacity-50 dark:text-[#FFF0F6]"
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${refreshingStudents ? 'animate-spin' : ''}`}
                        />
                        <span>Refresh</span>
                      </button>
                      {fillSource === 'portal_file' && (
                        <button
                          type="button"
                          onClick={() => void downloadCrmExtensionZip(getFreshToken)}
                          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/60 bg-[#EFE94E] px-3 py-2 text-xs font-bold text-[#141414] shadow-[3px_3px_8px_rgba(145,160,185,0.4)] transition hover:brightness-95 dark:border-white/15"
                        >
                          <Download className="h-3.5 w-3.5" />
                          <span>Portal Scanner Extension (.zip)</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Card Grid matching StudentsPage card design */}
                  {displayedStudents.length === 0 ? (
                    <div className="neu-inset rounded-2xl p-8 text-center">
                      {fillSource === 'portal_file' ? (
                        <>
                          <Globe className="mx-auto mb-2.5 h-9 w-9 text-[#2563EB] dark:text-[#FF8EB4]" />
                          <p className="font-serif-display text-base font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                            No Portal Files Scanned Yet
                          </p>
                          <p className="mx-auto mt-1 max-w-md text-xs text-[#475569] dark:text-[#E3AFC6]">
                            Install the Chrome Extension, scan your 4–5 page university portal, and click{' '}
                            <strong>Save &amp; Send</strong>. Scanned students will appear right here automatically.
                          </p>
                          <button
                            type="button"
                            onClick={() => void downloadCrmExtensionZip(getFreshToken)}
                            className="mt-4 inline-flex cursor-pointer items-center gap-2 rounded-xl border border-white/60 bg-[#2563EB] px-4 py-2 text-xs font-bold text-white shadow-[4px_4px_10px_rgba(145,160,185,0.45)] hover:bg-[#1d4ed8] dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414]"
                          >
                            <Download className="h-3.5 w-3.5" />
                            <span>Download Portal Scanner Extension (.zip)</span>
                          </button>
                        </>
                      ) : (
                        <>
                          <UserCheck className="mx-auto mb-2.5 h-9 w-9 text-[#2563EB] dark:text-[#FF8EB4]" />
                          <p className="font-serif-display text-base font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                            No Matching Existing Student Files
                          </p>
                          <p className="mt-1 text-xs text-[#475569] dark:text-[#E3AFC6]">
                            Try clearing the search box or scan a student in Scan File first.
                          </p>
                        </>
                      )}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                      {displayedStudents.map((s) => {
                        const app = s.primaryApplication;
                        const status = app?.status || 'Draft';
                        return (
                          <div
                            key={s.id}
                            className="neu-card flex flex-col justify-between rounded-2xl p-5 transition hover:-translate-y-0.5"
                          >
                            {/* Exact Student Card Design: Passport -> Status -> Name -> University & Major */}
                            <div className="space-y-3">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-mono-tabular neu-inset rounded px-2.5 py-1 text-xs font-semibold tracking-wide text-[#1E293B] dark:text-[#EFE94E]">
                                  {s.passportNumber || 'NO PASSPORT'}
                                </span>
                                <span
                                  className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_BADGE[status]}`}
                                >
                                  {status}
                                </span>
                              </div>

                              <div>
                                <p className="font-serif-display text-lg font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                                  {s.fullName}
                                </p>
                                {fillSource === 'portal_file' && s.portalDomain && (
                                  <p className="mt-0.5 text-[11px] font-medium text-[#475569] dark:text-[#E3AFC6]">
                                    Portal: {s.portalDomain}
                                    {s.scannedPagesCount ? ` • ${s.scannedPagesCount} pages` : ''}
                                  </p>
                                )}
                              </div>

                              <div className="space-y-1 border-t border-[#CBD5E1]/70 pt-3 text-sm dark:border-white/10">
                                <p className="font-medium text-[#1E293B] dark:text-[#FFF0F6]">
                                  {app?.universityName || 'Unassigned University'}
                                </p>
                                <p className="text-xs text-[#475569] dark:text-[#E3AFC6]">
                                  {app?.majorName || 'Unassigned Major'}
                                </p>
                              </div>
                            </div>

                            <div className="mt-5">
                              <button
                                type="button"
                                onClick={() => handleSelectStudentCard(s)}
                                className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-white/60 bg-[#2563EB] px-4 py-2 text-sm font-semibold text-white shadow-[4px_4px_10px_rgba(145,160,185,0.45)] transition hover:bg-[#1d4ed8] dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414] dark:hover:bg-[#ff9ec0]"
                              >
                                <CheckCircle2 className="h-4 w-4" />
                                <span>Select &amp; Fill Form</span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : (
                /* SELECTED STUDENT INSPECT & MISSING-FIELDS FILL VIEW */
                <div className="space-y-4">
                  {/* Selected Student Banner */}
                  <div className="neu-card flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="font-mono-tabular neu-inset rounded px-2.5 py-1 text-xs font-bold text-[#1E293B] dark:text-[#EFE94E]">
                        {selectedStudent.passportNumber || 'NO PASSPORT'}
                      </span>
                      <div>
                        <p className="font-serif-display text-base font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                          {selectedStudent.fullName}
                        </p>
                        <p className="text-[11px] text-[#475569] dark:text-[#E3AFC6]">
                          {selectedStudent.primaryApplication?.universityName || 'CRM Portfolio'}
                          {selectedStudent.primaryApplication?.majorName
                            ? ` • ${selectedStudent.primaryApplication.majorName}`
                            : ''}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setSelectedStudent(null);
                        setBundleFields([]);
                        setFieldValues({});
                      }}
                      className="neu-pill inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold text-[#1E293B] hover:text-[#2563EB] dark:text-[#FFF0F6]"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                      <span>Change Student</span>
                    </button>
                  </div>

                  {inspectingBundle ? (
                    <div className="flex items-center justify-center py-10 text-xs text-[#475569] dark:text-[#E3AFC6]">
                      <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#2563EB] dark:text-[#FF8EB4]" />
                      Checking student portfolio against form requirements...
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {/* Coverage Summary */}
                      <div className="neu-inset flex flex-wrap items-center justify-between gap-2 rounded-xl px-4 py-2.5">
                        <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                          <CheckCircle2 className="h-4 w-4" />
                          <span>
                            {presentPortfolioFields.length} fields auto-filled from{' '}
                            {fillSource === 'portal_file' ? 'portal scan file' : 'student portfolio'}
                          </span>
                        </div>
                        {missingFields.length > 0 ? (
                          <span className="inline-flex items-center gap-1.5 rounded-lg bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-900 ring-1 ring-amber-400 dark:bg-amber-950/60 dark:text-amber-200 dark:ring-amber-500/40">
                            <AlertCircle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                            {missingFields.length} Missing Field
                            {missingFields.length === 1 ? '' : 's'} Need Input
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-100 px-2.5 py-1 text-xs font-bold text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300">
                            <FileCheck2 className="h-3.5 w-3.5" />
                            100% Complete — Ready to Download
                          </span>
                        )}
                      </div>

                      {/* Highlighted Missing Information Boxes */}
                      {missingFields.length > 0 && (
                        <div className="rounded-2xl border border-amber-300 bg-amber-50/85 p-4 shadow-[4px_4px_12px_rgba(145,160,185,0.3)] dark:border-amber-500/50 dark:bg-amber-950/25">
                          <div className="mb-3 flex items-center gap-2">
                            <AlertCircle className="h-4.5 w-4.5 text-amber-600 dark:text-amber-400" />
                            <div>
                              <h3 className="text-xs font-bold uppercase tracking-wider text-amber-950 dark:text-amber-100">
                                Missing Information Required by Form
                              </h3>
                              <p className="text-[11px] text-amber-800 dark:text-amber-200/80">
                                Enter these missing details below so every blank on the offline form fills completely.
                              </p>
                            </div>
                          </div>

                          <div className="grid gap-3 sm:grid-cols-2">
                            {missingFields.map((field) =>
                              field.key === 'studentPhoto' ? (
                                <div
                                  key={field.key}
                                  className="neu-card sm:col-span-2 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 p-3 dark:border-amber-500/50"
                                >
                                  <div>
                                    <span className="inline-block rounded bg-amber-200 px-1.5 py-0.5 text-[10px] font-bold uppercase text-amber-950">
                                      Missing Photo
                                    </span>
                                    <p className="mt-1 text-xs font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                                      {field.label}
                                    </p>
                                    <p className="text-[11px] text-[#475569] dark:text-[#E3AFC6]">
                                      Needed for: {field.requiredByForms.join(', ')}
                                    </p>
                                  </div>
                                  <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-amber-500 px-3 py-2 text-xs font-bold text-[#141414] hover:bg-amber-400">
                                    <Upload className="h-3.5 w-3.5" />
                                    <span>{uploadedPhotoName || 'Upload Photo'}</span>
                                    <input
                                      type="file"
                                      accept="image/*"
                                      onChange={(e) =>
                                        handlePhotoFileChange(e.target.files?.[0] || null)
                                      }
                                      className="hidden"
                                    />
                                  </label>
                                </div>
                              ) : (
                                <div
                                  key={field.key}
                                  className="neu-card rounded-xl border border-amber-300 p-3 dark:border-amber-500/50"
                                >
                                  <div className="mb-1 flex items-center justify-between gap-2">
                                    <label className="text-xs font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                                      {field.label}
                                    </label>
                                    <span className="shrink-0 rounded bg-amber-200 px-1.5 py-0.5 text-[10px] font-bold text-amber-950">
                                      Missing
                                    </span>
                                  </div>
                                  <input
                                    type="text"
                                    name={`crm_of_missing_${field.key}`}
                                    autoComplete="off"
                                    data-lpignore="true"
                                    data-form-type="other"
                                    value={fieldValues[field.key] ?? ''}
                                    onChange={(e) =>
                                      setFieldValues((prev) => ({
                                        ...prev,
                                        [field.key]: e.target.value,
                                      }))
                                    }
                                    placeholder={`Enter ${field.label.toLowerCase()}...`}
                                    className="neu-inset w-full rounded-lg px-2.5 py-1.5 text-xs font-semibold text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                                  />
                                  <p className="mt-1 truncate text-[10px] text-[#475569] dark:text-[#E3AFC6]">
                                    Used in: {field.requiredByForms.join(', ')}
                                  </p>
                                </div>
                              )
                            )}
                          </div>
                        </div>
                      )}

                      {/* Collapsible Review / Edit of Auto-Filled Fields */}
                      <div className="neu-card rounded-2xl">
                        <button
                          type="button"
                          onClick={() => setShowPortfolioFields((v) => !v)}
                          className="flex w-full cursor-pointer items-center justify-between px-4 py-3 text-left text-xs font-bold text-[#1E293B] dark:text-[#FFF0F6]"
                        >
                          <span>
                            Review or Edit Auto-Filled Portfolio Values (
                            {presentPortfolioFields.length})
                          </span>
                          {showPortfolioFields ? (
                            <ChevronUp className="h-4 w-4 text-[#475569] dark:text-[#E3AFC6]" />
                          ) : (
                            <ChevronDown className="h-4 w-4 text-[#475569] dark:text-[#E3AFC6]" />
                          )}
                        </button>

                        {showPortfolioFields && (
                          <div className="grid gap-2.5 border-t border-[#CBD5E1]/70 p-4 sm:grid-cols-2 lg:grid-cols-3 dark:border-white/10">
                            {presentPortfolioFields.map((field) =>
                              field.key === 'studentPhoto' ? (
                                <div
                                  key={field.key}
                                  className="flex items-center justify-between rounded-xl border border-emerald-300 bg-emerald-50/70 px-3 py-2 text-xs dark:border-emerald-500/30 dark:bg-emerald-950/20"
                                >
                                  <span className="font-semibold text-emerald-900 dark:text-emerald-200">
                                    Photo: {uploadedPhotoName || 'From Student Portfolio'}
                                  </span>
                                  <label className="cursor-pointer font-bold text-[#2563EB] underline dark:text-[#EFE94E]">
                                    Change
                                    <input
                                      type="file"
                                      accept="image/*"
                                      onChange={(e) =>
                                        handlePhotoFileChange(e.target.files?.[0] || null)
                                      }
                                      className="hidden"
                                    />
                                  </label>
                                </div>
                              ) : (
                                <div
                                  key={field.key}
                                  className="neu-card rounded-xl p-2.5"
                                >
                                  <label className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-[#334155] dark:text-[#E3AFC6]">
                                    {field.label}
                                  </label>
                                  <input
                                    type="text"
                                    name={`crm_of_review_${field.key}`}
                                    autoComplete="off"
                                    data-lpignore="true"
                                    data-form-type="other"
                                    value={fieldValues[field.key] ?? ''}
                                    onChange={(e) =>
                                      setFieldValues((prev) => ({
                                        ...prev,
                                        [field.key]: e.target.value,
                                      }))
                                    }
                                    className="neu-inset w-full rounded-lg px-2.5 py-1.5 text-xs font-semibold text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                                  />
                                </div>
                              )
                            )}
                          </div>
                        )}
                      </div>

                      {/* Real Signature Pad Section (Enabled from Control Panel -> Offline Form) */}
                      {enableSignaturePad && (
                      <div className="neu-card rounded-2xl border border-[#CBD5E1]/80 p-4 dark:border-white/10">
                        <div className="mb-3 flex items-center gap-2">
                          <PenTool className="h-4 w-4 text-[#2563EB] dark:text-[#FF8EB4]" />
                          <div>
                            <h3 className="text-xs font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                              Signatures (Signature Pad / Upload)
                            </h3>
                            <p className="text-[11px] text-[#475569] dark:text-[#E3AFC6]">
                              Sign with your signature pad, stylus, mouse, or upload a PNG/JPG signature to place it directly on matching signature lines.
                            </p>
                          </div>
                        </div>

                        <div className="grid gap-3 sm:grid-cols-2">
                          {/* Applicant Signature */}
                          <div className="neu-inset flex flex-col justify-between gap-2.5 rounded-xl p-3">
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <p className="text-xs font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                                  Applicant Signature
                                </p>
                                <p className="text-[10px] text-[#475569] dark:text-[#E3AFC6]">
                                  申请人签字 / Applicant&apos;s Signature
                                </p>
                              </div>
                              {applicantSigBase64 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setApplicantSigBase64('');
                                    setApplicantSigName('');
                                  }}
                                  className="cursor-pointer rounded-md px-1.5 py-0.5 text-[10px] font-bold text-rose-600 hover:bg-rose-50 dark:text-rose-300"
                                >
                                  Clear
                                </button>
                              )}
                            </div>

                            {applicantSigBase64 ? (
                              <div className="flex h-14 items-center justify-center rounded-lg border border-emerald-300 bg-white px-2 py-1 dark:border-emerald-500/40">
                                <img
                                  src={applicantSigBase64}
                                  alt={applicantSigName || 'Applicant signature preview'}
                                  className="max-h-12 max-w-full object-contain"
                                />
                              </div>
                            ) : (
                              <p className="text-[11px] text-[#64748B] dark:text-[#E3AFC6]/70">
                                Optional — leaves signature line blank if skipped.
                              </p>
                            )}

                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setSigPadTarget('applicant')}
                                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 py-1.5 text-[11px] font-bold text-white transition hover:bg-[#1d4ed8] dark:bg-[#FF8EB4] dark:text-[#141414]"
                              >
                                <PenTool className="h-3 w-3" />
                                <span>{applicantSigBase64 ? 'Re-sign' : 'Sign on Pad'}</span>
                              </button>
                              <label className="neu-pill inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold text-[#1E293B] hover:text-[#2563EB] dark:text-[#FFF0F6]">
                                <Upload className="h-3 w-3" />
                                <span>Upload</span>
                                <input
                                  type="file"
                                  accept="image/png,image/jpeg"
                                  onChange={(e) => {
                                    const file = e.target.files?.[0];
                                    if (!file) return;
                                    const reader = new FileReader();
                                    reader.onload = () => {
                                      const res = typeof reader.result === 'string' ? reader.result : '';
                                      if (res) {
                                        setApplicantSigBase64(res);
                                        setApplicantSigName(file.name);
                                      }
                                    };
                                    reader.readAsDataURL(file);
                                    e.target.value = '';
                                  }}
                                  className="hidden"
                                />
                              </label>
                            </div>
                          </div>

                          {/* Sponsor / Guardian Signature */}
                          <div className="neu-inset flex flex-col justify-between gap-2.5 rounded-xl p-3">
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <p className="text-xs font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                                  Sponsor / Guardian Signature
                                </p>
                                <p className="text-[10px] text-[#475569] dark:text-[#E3AFC6]">
                                  担保人 / 保证人 / 监护人签名
                                </p>
                              </div>
                              {sponsorSigBase64 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSponsorSigBase64('');
                                    setSponsorSigName('');
                                  }}
                                  className="cursor-pointer rounded-md px-1.5 py-0.5 text-[10px] font-bold text-rose-600 hover:bg-rose-50 dark:text-rose-300"
                                >
                                  Clear
                                </button>
                              )}
                            </div>

                            {sponsorSigBase64 ? (
                              <div className="flex h-14 items-center justify-center rounded-lg border border-emerald-300 bg-white px-2 py-1 dark:border-emerald-500/40">
                                <img
                                  src={sponsorSigBase64}
                                  alt={sponsorSigName || 'Sponsor signature preview'}
                                  className="max-h-12 max-w-full object-contain"
                                />
                              </div>
                            ) : (
                              <p className="text-[11px] text-[#64748B] dark:text-[#E3AFC6]/70">
                                Optional — leaves sponsor/guardian line blank if skipped.
                              </p>
                            )}

                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setSigPadTarget('sponsor')}
                                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 py-1.5 text-[11px] font-bold text-white transition hover:bg-[#1d4ed8] dark:bg-[#FF8EB4] dark:text-[#141414]"
                              >
                                <PenTool className="h-3 w-3" />
                                <span>{sponsorSigBase64 ? 'Re-sign' : 'Sign on Pad'}</span>
                              </button>
                              <label className="neu-pill inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold text-[#1E293B] hover:text-[#2563EB] dark:text-[#FFF0F6]">
                                <Upload className="h-3 w-3" />
                                <span>Upload</span>
                                <input
                                  type="file"
                                  accept="image/png,image/jpeg"
                                  onChange={(e) => {
                                    const file = e.target.files?.[0];
                                    if (!file) return;
                                    const reader = new FileReader();
                                    reader.onload = () => {
                                      const res = typeof reader.result === 'string' ? reader.result : '';
                                      if (res) {
                                        setSponsorSigBase64(res);
                                        setSponsorSigName(file.name);
                                      }
                                    };
                                    reader.readAsDataURL(file);
                                    e.target.value = '';
                                  }}
                                  className="hidden"
                                />
                              </label>
                            </div>
                          </div>
                        </div>
                      </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Modal Footer: Word (.docx) | PDF toggle + Single/All Download */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#CBD5E1]/70 px-6 py-4 dark:border-white/10">
              <div className="flex flex-wrap items-center gap-1.5">
                {selectedFormIds.length > 1 &&
                  activeBundle.forms
                    .filter((f) => selectedFormIds.includes(f.id))
                    .map((f, idx) => (
                      <button
                        key={f.id}
                        type="button"
                        disabled={Boolean(downloadingKey) || !selectedStudent}
                        onClick={() => handleDownloadFilled([f.id], 'single')}
                        title={`Download ${f.formTitle}`}
                        className="neu-pill inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold text-[#1E293B] transition hover:text-[#2563EB] disabled:opacity-50 dark:text-[#FFF0F6]"
                      >
                        {downloadingKey === `single_${f.id}` ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Download className="h-3 w-3 text-[#2563EB] dark:text-[#FF8EB4]" />
                        )}
                        <span>Form #{idx + 1}</span>
                      </button>
                    ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="neu-tray inline-flex items-center rounded-xl p-1">
                  <button
                    type="button"
                    onClick={() => setDownloadFormat('docx')}
                    className={`cursor-pointer rounded-lg px-2.5 py-1.5 text-[11px] font-bold transition ${
                      downloadFormat === 'docx'
                        ? 'neu-pill text-[#2563EB] dark:bg-[#FF8EB4] dark:text-[#141414]'
                        : 'text-[#475569] hover:text-[#1E293B] dark:text-[#E3AFC6]'
                    }`}
                  >
                    Word (.docx)
                  </button>
                  <button
                    type="button"
                    onClick={() => setDownloadFormat('pdf')}
                    className={`cursor-pointer rounded-lg px-2.5 py-1.5 text-[11px] font-bold transition ${
                      downloadFormat === 'pdf'
                        ? 'neu-pill text-[#2563EB] dark:bg-[#FF8EB4] dark:text-[#141414]'
                        : 'text-[#475569] hover:text-[#1E293B] dark:text-[#E3AFC6]'
                    }`}
                  >
                    PDF
                  </button>
                </div>

                <button
                  type="button"
                  onClick={closeFillModal}
                  className="neu-pill cursor-pointer rounded-xl px-4 py-2.5 text-xs font-semibold text-[#1E293B] hover:text-[#2563EB] dark:text-[#E3AFC6]"
                >
                  Close
                </button>
                <button
                  type="button"
                  disabled={
                    selectedFormIds.length === 0 ||
                    Boolean(downloadingKey) ||
                    !selectedStudent
                  }
                  onClick={() =>
                    handleDownloadFilled(
                      selectedFormIds,
                      selectedFormIds.length > 1 ? 'zip' : 'single'
                    )
                  }
                  className="inline-flex min-h-[42px] cursor-pointer items-center gap-2 rounded-xl border border-white/60 bg-[#2563EB] px-5 py-2.5 text-xs font-bold text-white shadow-[4px_4px_10px_rgba(145,160,185,0.45)] transition hover:bg-[#1d4ed8] disabled:opacity-50 dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414] dark:hover:bg-[#ff9ec0]"
                >
                  {downloadingKey === 'zip_all' ||
                  (selectedFormIds.length === 1 &&
                    downloadingKey === `single_${selectedFormIds[0]}`) ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : selectedFormIds.length > 1 ? (
                    <Archive className="h-4 w-4 text-white dark:text-[#141414]" />
                  ) : (
                    <Download className="h-4 w-4 text-white dark:text-[#141414]" />
                  )}
                  <span>
                    {selectedFormIds.length > 1
                      ? `Fill & Download All (${selectedFormIds.length} ${
                          downloadFormat === 'docx' ? 'Word' : 'PDF'
                        } ZIP)`
                      : `Fill & Download ${downloadFormat === 'docx' ? 'Word (.docx)' : 'PDF'}`}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* INSTANT SAVED FORM PREVIEW MODAL */}
      {previewBundle &&
        (() => {
          const activePreviewForm =
            previewBundle.forms.find((f) => f.id === previewFormId) ||
            previewBundle.forms[0];
          if (!activePreviewForm) return null;
          const cachedPreview = previewDataByFormId[activePreviewForm.id];

          return (
            <div
              className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/70 p-3 sm:p-5 backdrop-blur-xs"
              onClick={closePreviewModal}
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="neu-card flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl"
              >
                {/* Header */}
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#CBD5E1]/70 px-5 py-4 dark:border-white/10">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1 rounded-md bg-[#EFE94E] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#141414]">
                        <Eye className="h-3 w-3" />
                        Saved Form Preview
                      </span>
                      <span className="rounded-md bg-[#2563EB] px-2 py-0.5 text-[10px] font-bold uppercase text-white dark:bg-[#FF8EB4] dark:text-[#141414]">
                        {activePreviewForm.fileFormat}
                      </span>
                      <span className="text-[11px] font-semibold text-[#475569] dark:text-[#E3AFC6]">
                        {activePreviewForm.slots?.length || 0} mapped fields
                      </span>
                    </div>
                    <h2 className="mt-1 truncate font-serif-display text-lg font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                      {activePreviewForm.formTitle}
                    </h2>
                    <p className="truncate text-xs text-[#475569] dark:text-[#E3AFC6]">
                      {previewBundle.universityName} • {activePreviewForm.fileName}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={downloadingOriginalId === activePreviewForm.id}
                      onClick={() => void handleDownloadOriginalTemplate(activePreviewForm)}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-white/60 bg-[#EFE94E] px-3 py-1.5 text-xs font-bold text-[#141414] shadow-[4px_4px_10px_rgba(145,160,185,0.45)] transition hover:brightness-95 disabled:opacity-50 dark:border-white/15"
                    >
                      {downloadingOriginalId === activePreviewForm.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Download className="h-3.5 w-3.5" />
                      )}
                      <span>Download File</span>
                    </button>
                    {!activeBundle && (
                      <button
                        type="button"
                        onClick={() => {
                          const targetBundle = previewBundle;
                          closePreviewModal();
                          openFillModal(targetBundle);
                        }}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-white/60 bg-[#2563EB] px-3.5 py-2 text-xs font-bold text-white shadow-[4px_4px_10px_rgba(145,160,185,0.45)] transition hover:bg-[#1d4ed8] dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414]"
                      >
                        <Sparkles className="h-3.5 w-3.5 text-white dark:text-[#141414]" />
                        <span>Fill Now</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={closePreviewModal}
                      aria-label="Close form preview"
                      className="neu-pill cursor-pointer rounded-xl p-1.5 text-[#475569] transition hover:text-[#2563EB] dark:text-[#E3AFC6]"
                    >
                      <X className="h-5 w-5" />
                    </button>
                  </div>
                </div>

                {/* Form Switcher Bar (when multiple forms belong to this university box) */}
                {previewBundle.forms.length > 1 && (
                  <div className="flex flex-wrap items-center gap-2 border-b border-[#CBD5E1]/70 px-5 py-2.5 dark:border-white/10">
                    {previewBundle.forms.map((f, idx) => {
                      const isActive = f.id === activePreviewForm.id;
                      return (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => switchPreviewForm(f)}
                          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                            isActive
                              ? 'border border-white/60 bg-[#2563EB] text-white shadow-[3px_3px_8px_rgba(145,160,185,0.45)] dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414]'
                              : 'neu-pill text-[#1E293B] hover:text-[#2563EB] dark:text-[#E3AFC6]'
                          }`}
                        >
                          <FileText className="h-3.5 w-3.5" />
                          <span>
                            {idx + 1}. {f.formTitle}
                          </span>
                          <span className="rounded bg-black/10 px-1 py-0.5 text-[9px] uppercase dark:bg-white/10">
                            {f.fileFormat}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Preview Canvas */}
                <div className="flex-1 overflow-y-auto bg-white p-4 sm:p-6 dark:bg-[#170B12]">
                  {previewLoading && !cachedPreview ? (
                    <div className="neu-card flex min-h-[380px] flex-col items-center justify-center gap-2 rounded-xl p-10 text-sm font-semibold text-[#475569] dark:text-[#E3AFC6]">
                      <Loader2 className="h-6 w-6 animate-spin text-[#2563EB] dark:text-[#EFE94E]" />
                      <span>Rendering saved form preview...</span>
                    </div>
                  ) : previewError && !cachedPreview ? (
                    <div className="neu-card flex min-h-[320px] flex-col items-center justify-center gap-3 rounded-xl border border-red-300 p-8 text-center dark:border-red-500/40">
                      <AlertCircle className="h-8 w-8 text-red-500" />
                      <p className="text-sm font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                        {previewError}
                      </p>
                      <button
                        type="button"
                        onClick={() => void loadFormPreview(activePreviewForm)}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/60 bg-[#EFE94E] px-3 py-1.5 text-xs font-bold text-[#141414] shadow-[3px_3px_8px_rgba(145,160,185,0.4)]"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        <span>Retry Preview</span>
                      </button>
                    </div>
                  ) : activePreviewForm.fileFormat === 'image' && cachedPreview?.imageUrl ? (
                    <div className="mx-auto flex max-w-3xl justify-center rounded-xl border border-[#CBD5E1]/70 bg-white p-3 shadow-md">
                      <img
                        src={cachedPreview.imageUrl}
                        alt={activePreviewForm.formTitle}
                        className="max-h-[75vh] w-auto object-contain"
                      />
                    </div>
                  ) : activePreviewForm.fileFormat === 'pdf' &&
                    cachedPreview?.pdfPages &&
                    cachedPreview.pdfPages.length > 0 ? (
                    <div className="mx-auto max-w-4xl space-y-5">
                      {cachedPreview.pdfPages.map((dataUrl, pageIdx) => (
                        <div
                          key={pageIdx}
                          className="overflow-hidden rounded-xl border border-[#CBD5E1]/70 bg-white shadow-md"
                        >
                          <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] font-semibold text-slate-600">
                            <span>{activePreviewForm.formTitle}</span>
                            <span>
                              Page {pageIdx + 1} of {cachedPreview.pdfPages!.length}
                            </span>
                          </div>
                          <img
                            src={dataUrl}
                            alt={`${activePreviewForm.formTitle} page ${pageIdx + 1}`}
                            className="w-full"
                          />
                        </div>
                      ))}
                    </div>
                  ) : activePreviewForm.fileFormat === 'docx' &&
                    cachedPreview?.docxBlocks &&
                    cachedPreview.docxBlocks.length > 0 ? (
                    <div className="mx-auto max-w-[820px] space-y-3 rounded-xl border border-[#CBD5E1]/70 bg-white p-5 text-[#141414] shadow-md sm:p-9">
                      {cachedPreview.docxBlocks.map((block, bIdx) => {
                        if (block.kind === 'paragraph') {
                          const txt = (block.text || '').trim();
                          if (!txt) return null;
                          const isHeading =
                            bIdx <= 2 &&
                            txt.length <= 120 &&
                            /^[A-Z0-9\s/().,:-]+$/.test(txt);
                          return (
                            <p
                              key={block.locator || `p_${bIdx}`}
                              className={
                                isHeading
                                  ? 'text-center font-serif text-base font-bold tracking-wide text-[#141414]'
                                  : `text-[13px] leading-relaxed text-[#141414] ${
                                      block.hasWordHighlight
                                        ? 'rounded bg-yellow-100/75 px-2 py-0.5'
                                        : ''
                                    }`
                              }
                            >
                              {txt}
                            </p>
                          );
                        }

                        if (block.kind === 'table' && Array.isArray(block.rows)) {
                          return (
                            <div
                              key={`tbl_${bIdx}`}
                              className="overflow-x-auto"
                            >
                              <table className="w-full border-collapse border border-[#141414] text-[12px] text-[#141414]">
                                <tbody>
                                  {block.rows.map((row, rIdx) => (
                                    <tr key={`r_${rIdx}`}>
                                      {row.map((cell, cIdx) => (
                                        <td
                                          key={cell.locator || `c_${rIdx}_${cIdx}`}
                                          colSpan={cell.colSpan && cell.colSpan > 1 ? cell.colSpan : undefined}
                                          className={`border border-[#141414] px-2.5 py-1.5 align-middle leading-snug ${
                                            cell.hasWordHighlight
                                              ? 'bg-yellow-100/80 font-medium'
                                              : cell.isLikelyBlank && !cell.text
                                              ? 'h-7 bg-slate-50/40'
                                              : 'bg-white'
                                          }`}
                                        >
                                          {cell.text ? (
                                            <span className="whitespace-pre-wrap break-words">
                                              {cell.text}
                                            </span>
                                          ) : (
                                            <span className="inline-block h-3" />
                                          )}
                                        </td>
                                      ))}
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          );
                        }

                        return null;
                      })}
                    </div>
                  ) : (
                    <div className="neu-card flex min-h-[300px] flex-col items-center justify-center gap-3 rounded-xl p-8 text-center">
                      <FileText className="h-9 w-9 text-[#2563EB] dark:text-[#EFE94E]" />
                      <p className="text-sm font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                        Preview unavailable for this saved file format.
                      </p>
                      <button
                        type="button"
                        onClick={() => void handleDownloadOriginalTemplate(activePreviewForm)}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-white/60 bg-[#2563EB] px-4 py-2 text-xs font-bold text-white shadow-[4px_4px_10px_rgba(145,160,185,0.45)] hover:bg-[#1d4ed8] dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414]"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>Download {activePreviewForm.fileName}</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })()}

      {/* 30-Day Offline Forms Trash Modal */}
      {isManageMode && showTrashModal && (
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
                  Deleted Offline Forms ({trashForms.length})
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
              {loadingTrashForms ? (
                <div className="flex items-center justify-center py-12 text-sm text-[#475569] dark:text-[#E3AFC6]">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Loading deleted offline forms...
                </div>
              ) : trashForms.length === 0 ? (
                <div className="py-12 text-center text-sm text-[#475569] dark:text-[#E3AFC6]">
                  Trash is empty. Soft-deleted offline forms stay recoverable here for 30 days.
                </div>
              ) : (
                trashForms.map((item) => {
                  const isRestoring = restoringFormId === item.id;
                  const isPurging = purgingFormId === item.id;
                  const isConfirmingPurge = confirmPurgeFormId === item.id;
                  return (
                    <div
                      key={item.id}
                      className="neu-inset flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3"
                    >
                      <div className="min-w-0">
                        <p className="font-serif-display text-sm font-bold text-[#141414] dark:text-[#FFF0F6]">
                          {item.formTitle}
                        </p>
                        <p className="mt-0.5 text-xs text-[#475569] dark:text-[#E3AFC6]">
                          {item.universityName} · {item.fileName} ({item.fileFormat.toUpperCase()})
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
                              onClick={() => void handlePurgeOfflineForm(item)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-red-700 disabled:opacity-50"
                            >
                              {isPurging && <Loader2 className="h-3 w-3 animate-spin" />}
                              <span>Confirm Purge</span>
                            </button>
                            <button
                              type="button"
                              disabled={isPurging}
                              onClick={() => setConfirmPurgeFormId(null)}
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
                              onClick={() => void handleRestoreOfflineForm(item)}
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
                              onClick={() => setConfirmPurgeFormId(item.id)}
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

      <SignaturePadModal
        isOpen={enableSignaturePad && sigPadTarget !== null}
        title={
          sigPadTarget === 'sponsor'
            ? 'Sponsor / Guardian Signature'
            : 'Applicant Signature'
        }
        subtitle={
          sigPadTarget === 'sponsor'
            ? 'Sign on your pad to place it on Guarantor / Financial Sponsor / Guardian signature lines.'
            : "Sign on your pad to place it on Applicant's Signature (申请人签字) lines."
        }
        onClose={() => setSigPadTarget(null)}
        onSave={(dataUrl, fileName) => {
          if (sigPadTarget === 'sponsor') {
            setSponsorSigBase64(dataUrl);
            setSponsorSigName(fileName);
          } else if (sigPadTarget === 'applicant') {
            setApplicantSigBase64(dataUrl);
            setApplicantSigName(fileName);
          }
        }}
      />

      {reviewFormTarget && (
        <OfflineFormReviewModal
          formId={reviewFormTarget.id}
          formTitle={reviewFormTarget.formTitle}
          universityName={reviewFormTarget.universityName}
          globalRules={savedRules.map((r) => ({ id: r.id, title: r.title }))}
          isAdmin={isAdmin}
          onClose={() => setReviewFormTarget(null)}
          onApproved={({ form: updatedForm }) => {
            if (updatedForm && updatedForm.id) {
              setForms((prev) =>
                prev.map((item) => (item.id === updatedForm.id ? { ...item, ...updatedForm } : item))
              );
            }
            onLibraryChanged?.();
          }}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
