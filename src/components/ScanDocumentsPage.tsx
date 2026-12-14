import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  GitMerge,
  GraduationCap,
  Info,
  Loader2,
  Lock,
  Plus,
  Save,
  ScanLine,
  ShieldAlert,
  Sparkles,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { useAuth } from '../lib/authContext';
import { DocToTextScanStage } from './DocToTextScanStage';
import { ScanAgentPipelineGraph, type ScanPipelineStage } from './ScanAgentPipelineGraph';
import {
  classifyDocumentFromFilename,
  formatScanCopyText,
  pickBestStudentPhotoDoc,
} from '../utils/docClassifier';
import {
  evaluateDocumentValidity,
  getTodayIsoDate,
  normalizeChineseStudyCertificateRecord,
  normalizeChineseVisaRecord,
  normalizeCscaScoreReportRecord,
  normalizeEnglishProficiencyRecord,
} from '../utils/docValidity';
import { optimizeDocumentFile } from '../utils/imageOptimizer';
import {
  type ChineseStudyCertificateRecord,
  type ChineseVisaRecord,
  type CrmControlConfig,
  type CscaScoreReportRecord,
  type DocumentType,
  type DocumentValidityRecord,
  type DuplicateStudentMatch,
  type EnglishProficiencyRecord,
  type EnglishTestType,
  type MajorItem,
  type ResolvedField,
  type ResolvedFieldsMap,
  type ScanAnimationMode,
  type ScanEngineStats,
  type ScanJobResult,
  type ScanSSEEvent,
  type StudentInChinaStatus,
  type UniversityDefaultCredentials,
  type UniversityItem,
} from '../types/crm';

const ACTIVE_SCAN_STORAGE_KEY = 'crm_active_scan_job_id';

interface PendingUploadItem {
  id: string;
  file: File;
  documentType: DocumentType;
  previewUrl: string;
  isImage: boolean;
}

interface FileScanStatus {
  fileName: string;
  progress: number;
  stage: string;
  detectedType?: DocumentType;
  previewUrl?: string;
  isImage?: boolean;
}

interface ScanDocumentsPageProps {
  onSavedStudent: (studentId: number) => void;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

const NOTEPAD_SPEC_16: Array<{ num: number; key: string; label: string }> = [
  { num: 1, key: 'passportNumber', label: 'Passport No.' },
  { num: 2, key: 'surname', label: 'Surname' },
  { num: 3, key: 'givenName', label: 'Given Name' },
  { num: 4, key: 'nationality', label: 'Nationality' },
  { num: 5, key: 'placeOfBirth', label: 'Place of Birth' },
  { num: 6, key: 'dateOfBirth', label: 'Date of Birth' },
  { num: 7, key: 'passportIssueDate', label: 'Issue Date' },
  { num: 8, key: 'passportExpiryDate', label: 'Expiry Date' },
  { num: 9, key: 'phone', label: 'Phone Number' },
  { num: 10, key: 'email', label: 'Email' },
  { num: 11, key: 'address', label: 'Address' },
  { num: 12, key: 'fatherName', label: 'Father Name' },
  { num: 13, key: 'motherName', label: 'Mother Name' },
  { num: 14, key: 'institutionName', label: 'School / University' },
  { num: 15, key: 'subjectMajor', label: 'Subject / Major' },
  { num: 16, key: 'duration', label: 'Duration' },
];

const PARENT_EXTRA_SPEC: Array<{ key: string; label: string }> = [
  { key: 'fatherDob', label: 'Father DOB' },
  { key: 'fatherIdOrPassport', label: 'Father NID/Passport' },
  { key: 'motherDob', label: 'Mother DOB' },
  { key: 'motherIdOrPassport', label: 'Mother NID/Passport' },
];

export function ScanDocumentsPage({
  onSavedStudent,
  onNotify,
}: ScanDocumentsPageProps) {
  const { apiFetch, idToken, getFreshToken } = useAuth();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const eventSourceRef = useRef<EventSource | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const scanRunIdRef = useRef<number>(0);

  const [step, setStep] = useState<'upload' | 'scanning' | 'review'>('upload');
  const [dragActive, setDragActive] = useState(false);
  const [pendingFiles, setPendingFiles] = useState<PendingUploadItem[]>([]);
  const [scanError, setScanError] = useState<string | null>(null);

  // Scanning live state (no fixed time limitation — completes as soon as extraction finishes)
  const [elapsedSec, setElapsedSec] = useState(0);
  const [scanStage, setScanStage] = useState<ScanPipelineStage>('optimize');
  const [activePassMessage, setActivePassMessage] = useState('Preparing parallel extraction...');
  const [fileStatuses, setFileStatuses] = useState<Record<string, FileScanStatus>>({});
  const [liveFindings, setLiveFindings] = useState<
    Array<{ key: string; label: string; value: string; source: string; isFallback: boolean }>
  >([]);
  const [scanAnimationMode, setScanAnimationMode] = useState<ScanAnimationMode>('agent_pipeline');
  const [engineStats, setEngineStats] = useState<ScanEngineStats>({
    fastLite: 0,
    deepVision: 0,
    batch4: 0,
    dualRescue: 0,
  });

  // Review state
  const [scanResult, setScanResult] = useState<ScanJobResult | null>(null);
  const [editedFields, setEditedFields] = useState<ResolvedFieldsMap>({});
  const [editedValidityAlerts, setEditedValidityAlerts] = useState<DocumentValidityRecord[]>([]);
  const [editedEnglishProficiency, setEditedEnglishProficiency] =
    useState<EnglishProficiencyRecord | null>(null);
  const [editedCscaScoreReport, setEditedCscaScoreReport] =
    useState<CscaScoreReportRecord | null>(null);
  const [editedStudentInChina, setEditedStudentInChina] =
    useState<StudentInChinaStatus>('no');
  const [editedChineseStudyCertificate, setEditedChineseStudyCertificate] =
    useState<ChineseStudyCertificateRecord | null>(null);
  const [editedChineseVisa, setEditedChineseVisa] =
    useState<ChineseVisaRecord | null>(null);
  const [selectedFieldKey, setSelectedFieldKey] = useState<string>('passportNumber');
  const [missingBasicKeys, setMissingBasicKeys] = useState<string[]>([]);

  // Save Modal state
  const [showSaveModal, setShowSaveModal] = useState(false);
  const [universities, setUniversities] = useState<UniversityItem[]>([]);
  const [majors, setMajors] = useState<MajorItem[]>([]);
  const [uniQuery, setUniQuery] = useState('');
  const [majorQuery, setMajorQuery] = useState('');
  const [selectedUniId, setSelectedUniId] = useState<number | ''>('');
  const [newUniName, setNewUniName] = useState('');
  const [showQuickAddUni, setShowQuickAddUni] = useState(false);
  const [quickUniName, setQuickUniName] = useState('');
  const [quickUniCountry, setQuickUniCountry] = useState('China');
  const [savingQuickUni, setSavingQuickUni] = useState(false);
  const [selectedMajorId, setSelectedMajorId] = useState<number | ''>('');
  const [newMajorName, setNewMajorName] = useState('');
  const [showQuickAddMajor, setShowQuickAddMajor] = useState(false);
  const [quickMajorName, setQuickMajorName] = useState('');
  const [quickMajorDegree, setQuickMajorDegree] = useState('Bachelor');
  const [savingQuickMajor, setSavingQuickMajor] = useState(false);
  const [portalMode, setPortalMode] = useState<'online' | 'offline_only'>('online');
  const [portalUrl, setPortalUrl] = useState('');
  const [portalUsername, setPortalUsername] = useState('');
  const [portalPassword, setPortalPassword] = useState('');
  const [showPortalPassword, setShowPortalPassword] = useState(false);
  const [loadingUniCreds, setLoadingUniCreds] = useState(false);
  const [uniCredsLoadedForId, setUniCredsLoadedForId] = useState<number | null>(null);
  const [primaryUniCreds, setPrimaryUniCreds] = useState<{
    portalUrl: string;
    username: string;
    password: string;
  } | null>(null);
  const [uniExtraAccounts, setUniExtraAccounts] = useState<
    UniversityDefaultCredentials['additionalAccounts']
  >([]);
  const [activeAccountIdx, setActiveAccountIdx] = useState<number>(0);
  const [saving, setSaving] = useState(false);
  const [keepPhotoOnlyMode, setKeepPhotoOnlyMode] = useState(true);
  const [dismissedWarningIds, setDismissedWarningIds] = useState<string[]>([]);
  const [duplicateMatch, setDuplicateMatch] = useState<DuplicateStudentMatch | null>(null);
  const [checkingDuplicate, setCheckingDuplicate] = useState(false);

  const stopActiveScanChannels = useCallback(() => {
    eventSourceRef.current?.close();
    eventSourceRef.current = null;
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      scanRunIdRef.current += 1;
      stopActiveScanChannels();
    };
  }, [stopActiveScanChannels]);

  // Sync Scan File animation preference & Photo+Text Only storage mode from Control Panel config
  useEffect(() => {
    let cancelled = false;
    apiFetch<{ config?: CrmControlConfig }>('/api/control-panel/config')
      .then((res) => {
        if (cancelled || !res?.config) return;
        if (res.config.scanAnimationMode) {
          setScanAnimationMode(res.config.scanAnimationMode);
        }
        setKeepPhotoOnlyMode(res.config.aiEngine?.keepPhotoOnlyAfterSave !== false);
      })
      .catch(() => {});

    const handleConfigUpdated = (evt: Event) => {
      const detail = (evt as CustomEvent<CrmControlConfig>).detail;
      if (detail?.scanAnimationMode) {
        setScanAnimationMode(detail.scanAnimationMode);
      }
      if (detail?.aiEngine) {
        setKeepPhotoOnlyMode(detail.aiEngine.keepPhotoOnlyAfterSave !== false);
      }
    };
    window.addEventListener('crm-config-updated', handleConfigUpdated);
    return () => {
      cancelled = true;
      window.removeEventListener('crm-config-updated', handleConfigUpdated);
    };
  }, [apiFetch]);

  const hydrateCompletedResult = useCallback(
    (result: ScanJobResult, notice?: string) => {
      try {
        sessionStorage.removeItem(ACTIVE_SCAN_STORAGE_KEY);
      } catch {
        // Ignore storage errors
      }
      setScanStage('completed');
      setScanResult(result);
      setDismissedWarningIds([]);
      setEditedFields(structuredClone(result.fields));
      setEditedValidityAlerts(
        structuredClone(
          result.documentValidityAlerts || result.portfolioProfile?.documentValidity || []
        )
      );
      const eng =
        result.englishProficiency || result.portfolioProfile?.englishProficiency || null;
      setEditedEnglishProficiency(eng ? structuredClone(eng) : null);
      const csca =
        result.cscaScoreReport || result.portfolioProfile?.cscaScoreReport || null;
      setEditedCscaScoreReport(csca ? structuredClone(csca) : null);
      const chinaStudy =
        result.chineseStudyCertificate ||
        result.portfolioProfile?.chineseStudyCertificate ||
        null;
      setEditedChineseStudyCertificate(chinaStudy ? structuredClone(chinaStudy) : null);
      const chinaVisa =
        result.chineseVisa || result.portfolioProfile?.chineseVisa || null;
      setEditedChineseVisa(chinaVisa ? structuredClone(chinaVisa) : null);
      const inChina =
        result.studentInChina ||
        result.portfolioProfile?.studentInChina ||
        (chinaStudy || chinaVisa ? 'yes' : 'no');
      setEditedStudentInChina(inChina);
      const initialMissing = NOTEPAD_SPEC_16.filter((spec) => {
        const f = result.fields[spec.key];
        const val = f?.value?.trim() || '';
        if (spec.key === 'subjectMajor') {
          return f?.status === 'CONFLICT';
        }
        return !val || f?.status === 'ERROR' || f?.status === 'CONFLICT';
      }).map((spec) => spec.key);
      setMissingBasicKeys(initialMissing);
      setStep('review');
      onNotify(
        notice || `Extraction completed in ${(result.elapsedMs / 1000).toFixed(1)}s`,
        'success'
      );
    },
    [onNotify]
  );

  // Auto-resume an in-progress or recently completed scan job if the page reloads
  useEffect(() => {
    let savedJobId = '';
    try {
      savedJobId = sessionStorage.getItem(ACTIVE_SCAN_STORAGE_KEY) || '';
    } catch {
      savedJobId = '';
    }
    if (!savedJobId) return;

    const runId = ++scanRunIdRef.current;
    let cancelled = false;

    const resumeJob = async () => {
      try {
        const poll = await apiFetch<{
          status: string;
          activePassMessage?: string;
          fileProgress?: Record<
            string,
            { fileName: string; progress: number; stage: string; detectedType?: DocumentType }
          >;
          liveFindings?: Array<{
            key: string;
            label: string;
            value: string;
            source: string;
            isFallback: boolean;
          }>;
          engineStats?: ScanEngineStats;
          result?: ScanJobResult;
          error?: string;
        }>(`/api/scan/${encodeURIComponent(savedJobId)}`);

        if (cancelled || scanRunIdRef.current !== runId) return;

        if (poll.status === 'completed' && poll.result) {
          hydrateCompletedResult(poll.result, 'Recovered completed scan results!');
          return;
        }
        if (poll.status === 'failed') {
          try {
            sessionStorage.removeItem(ACTIVE_SCAN_STORAGE_KEY);
          } catch {
            // Ignore
          }
          return;
        }

        // Still running — switch UI back into live scanning console and track until finished
        setStep('scanning');
        setScanStage('primary');
        if (poll.engineStats) setEngineStats(poll.engineStats);
        if (poll.activePassMessage) {
          setActivePassMessage(poll.activePassMessage);
        } else {
          setActivePassMessage('Resuming active parallel AI scan...');
        }
        if (poll.fileProgress) {
          const restoredStatuses: Record<string, FileScanStatus> = {};
          for (const [fname, fp] of Object.entries(poll.fileProgress)) {
            restoredStatuses[fname] = {
              fileName: fname,
              progress: fp.progress,
              stage: fp.stage,
              detectedType: fp.detectedType,
            };
          }
          setFileStatuses(restoredStatuses);
        }
        if (Array.isArray(poll.liveFindings)) {
          setLiveFindings(poll.liveFindings);
        }

        let settled = false;
        pollTimerRef.current = window.setInterval(async () => {
          if (settled || scanRunIdRef.current !== runId) return;
          try {
            const p = await apiFetch<typeof poll>(`/api/scan/${encodeURIComponent(savedJobId)}`);
            if (settled || scanRunIdRef.current !== runId) return;
            if (p.engineStats) setEngineStats(p.engineStats);
            if (p.activePassMessage) setActivePassMessage(p.activePassMessage);
            if (p.fileProgress) {
              setFileStatuses((prev) => {
                const next = { ...prev };
                for (const [fname, fp] of Object.entries(p.fileProgress!)) {
                  next[fname] = {
                    ...(next[fname] || { fileName: fname }),
                    progress: Math.max(next[fname]?.progress ?? 0, fp.progress),
                    stage: fp.stage,
                    detectedType: fp.detectedType ?? next[fname]?.detectedType,
                  };
                }
                return next;
              });
            }
            if (Array.isArray(p.liveFindings) && p.liveFindings.length > 0) {
              setLiveFindings(p.liveFindings);
            }
            if (p.status === 'completed' && p.result) {
              settled = true;
              stopActiveScanChannels();
              hydrateCompletedResult(p.result);
            } else if (p.status === 'failed') {
              settled = true;
              stopActiveScanChannels();
              try {
                sessionStorage.removeItem(ACTIVE_SCAN_STORAGE_KEY);
              } catch {
                // Ignore
              }
              setScanError(p.error || 'Scan failed.');
              setStep('upload');
            }
          } catch {
            // Keep polling patiently across restarts
          }
        }, 1000);
      } catch {
        try {
          sessionStorage.removeItem(ACTIVE_SCAN_STORAGE_KEY);
        } catch {
          // Ignore
        }
      }
    };

    void resumeJob();
    return () => {
      cancelled = true;
    };
  }, [apiFetch, hydrateCompletedResult, stopActiveScanChannels]);

  // Elapsed timer during scanning (no countdown / artificial time cap)
  useEffect(() => {
    if (step !== 'scanning') return;
    setElapsedSec(0);
    const timer = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [step]);

  // Load universities & majors for Save Modal + check Duplicate Passport Guard
  useEffect(() => {
    if (!showSaveModal) return;
    Promise.all([
      apiFetch<{ universities: UniversityItem[] }>('/api/universities'),
      apiFetch<{ majors: MajorItem[] }>('/api/majors'),
    ])
      .then(([uRes, mRes]) => {
        setUniversities(uRes.universities);
        setMajors(mRes.majors);
      })
      .catch(() => {});

    const passportVal = (editedFields.passportNumber?.value || '').trim();
    const fullNameVal = [editedFields.surname?.value, editedFields.givenName?.value]
      .filter(Boolean)
      .join(' ')
      .trim();
    const dobVal = (editedFields.dateOfBirth?.value || '').trim();

    if (passportVal || (fullNameVal && dobVal)) {
      let activeCheck = true;
      setCheckingDuplicate(true);
      const qs = new URLSearchParams();
      if (passportVal) qs.set('passportNumber', passportVal);
      if (fullNameVal) qs.set('fullName', fullNameVal);
      if (dobVal) qs.set('dateOfBirth', dobVal);
      apiFetch<{ duplicate: DuplicateStudentMatch | null }>(
        `/api/students/check-duplicate?${qs.toString()}`
      )
        .then((res) => {
          if (activeCheck) setDuplicateMatch(res.duplicate || null);
        })
        .catch(() => {
          if (activeCheck) setDuplicateMatch(null);
        })
        .finally(() => {
          if (activeCheck) setCheckingDuplicate(false);
        });
      return () => {
        activeCheck = false;
      };
    } else {
      setDuplicateMatch(null);
    }
  }, [showSaveModal, apiFetch, editedFields]);

  // Automatically fetch & populate User ID + Password from University Excel Vault whenever a university is selected
  useEffect(() => {
    if (!showSaveModal) return;
    if (!selectedUniId) {
      setUniCredsLoadedForId(null);
      setPrimaryUniCreds(null);
      setUniExtraAccounts([]);
      setActiveAccountIdx(0);
      return;
    }

    let cancelled = false;
    const uniId = Number(selectedUniId);
    setLoadingUniCreds(true);
    setActiveAccountIdx(0);

    apiFetch<UniversityDefaultCredentials>(`/api/universities/${uniId}/default-credentials`, {
      method: 'POST',
    })
      .then((creds) => {
        if (cancelled) return;
        setPortalUrl(creds.portalUrl || '');
        setPortalUsername(creds.portalUsername || '');
        setPortalPassword(creds.portalPassword || '');
        setPrimaryUniCreds({
          portalUrl: creds.portalUrl || '',
          username: creds.portalUsername || '',
          password: creds.portalPassword || '',
        });
        setUniExtraAccounts(creds.additionalAccounts || []);
        setUniCredsLoadedForId(uniId);
        const hasCredsOrUrl = Boolean(
          creds.portalUrl ||
            creds.portalUsername ||
            creds.portalPassword ||
            (creds.additionalAccounts && creds.additionalAccounts.length > 0)
        );
        setPortalMode(hasCredsOrUrl ? 'online' : 'offline_only');
      })
      .catch(() => {
        if (cancelled) return;
        const found = universities.find((u) => u.id === uniId);
        if (found?.defaultPortalUrl) {
          setPortalUrl(found.defaultPortalUrl);
          setPortalMode('online');
        } else {
          setPortalMode('offline_only');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingUniCreds(false);
      });

    return () => {
      cancelled = true;
    };
  }, [showSaveModal, selectedUniId, apiFetch, universities]);

  const addFiles = useCallback(
    (incoming: FileList | File[]) => {
      const acceptedExt = ['.pdf', '.jpg', '.jpeg', '.png', '.webp', '.doc', '.docx', '.txt'];
      const list = Array.from(incoming);
      const next: PendingUploadItem[] = [];

      for (const file of list) {
        const lower = file.name.toLowerCase();
        if (!acceptedExt.some((ext) => lower.endsWith(ext))) {
          onNotify(`Skipped "${file.name}". Supported: PDF, JPG, PNG, DOC, DOCX, TXT.`, 'error');
          continue;
        }
        if (file.size > 20 * 1024 * 1024) {
          onNotify(`Skipped "${file.name}" (exceeds 20 MB limit).`, 'error');
          continue;
        }
        const isImage = file.type.startsWith('image/');
        const previewUrl = isImage ? URL.createObjectURL(file) : '';
        const identifiedType = classifyDocumentFromFilename(file.name) || 'Auto-detect';
        next.push({
          id: `${file.name}-${file.size}-${Math.random().toString(36).slice(2, 7)}`,
          file,
          documentType: identifiedType,
          previewUrl,
          isImage,
        });
      }

      if (next.length > 0) {
        setPendingFiles((prev) => [...prev, ...next]);
      }
    },
    [onNotify]
  );

  async function startParallelScan() {
    if (pendingFiles.length === 0) {
      onNotify('Drop at least one student document to begin scanning.', 'error');
      return;
    }

    stopActiveScanChannels();
    const runId = ++scanRunIdRef.current;

    setScanError(null);
    setEditedEnglishProficiency(null);
    setEditedCscaScoreReport(null);
    setEditedStudentInChina('no');
    setEditedChineseStudyCertificate(null);
    setEditedChineseVisa(null);
    setStep('scanning');
    setScanStage('optimize');
    setLiveFindings([]);
    setEngineStats({ fastLite: 0, deepVision: 0, batch4: 0, dualRescue: 0 });
    setActivePassMessage('Optimizing images & scanning in one fast pass...');

    const initialStatuses: Record<string, FileScanStatus> = {};
    for (const item of pendingFiles) {
      initialStatuses[item.file.name] = {
        fileName: item.file.name,
        progress: 12,
        stage: 'Compressing & preparing',
        previewUrl: item.previewUrl,
        isImage: item.isImage,
      };
    }
    setFileStatuses(initialStatuses);

    try {
      // Compress images concurrently to max 1600px long edge
      const optimized = await Promise.all(
        pendingFiles.map(async (item) => ({
          ...item,
          file: await optimizeDocumentFile(item.file),
        }))
      );

      if (scanRunIdRef.current !== runId) return;

      setScanStage('upload');
      setActivePassMessage('Uploading document bundle to AI scanner...');
      setFileStatuses((prev) => {
        const next: Record<string, FileScanStatus> = {};
        for (const [k, v] of Object.entries(prev)) {
          next[k] = { ...v, progress: Math.max(v.progress, 24), stage: 'Uploading to scanner...' };
        }
        return next;
      });

      const buildFormData = () => {
        const fd = new FormData();
        const docTypes = optimized.map((o) => o.documentType);
        fd.append('documentTypes', JSON.stringify(docTypes));
        for (const o of optimized) {
          fd.append('files', o.file, o.file.name);
        }
        return fd;
      };

      const sleepForRun = (ms: number) =>
        new Promise<boolean>((resolve) => {
          window.setTimeout(() => {
            resolve(scanRunIdRef.current === runId);
          }, ms);
        });

      const isTransientUploadError = (msg: string) =>
        msg === 'Failed to fetch' ||
        msg.includes('NetworkError') ||
        msg.includes('Load failed') ||
        msg.includes('Unexpected response') ||
        msg.includes('temporarily unavailable') ||
        msg.includes('(500)') ||
        msg.includes('(502)') ||
        msg.includes('(503)') ||
        msg.includes('(504)') ||
        msg.includes('(429)');

      // Upload with up to 3 resilient attempts across transient network/restart hiccups
      const uploadScanBundle = async (): Promise<{ jobId: string }> => {
        let lastErr: unknown;
        for (let attempt = 1; attempt <= 3; attempt += 1) {
          if (scanRunIdRef.current !== runId) {
            throw new Error('Scan cancelled');
          }
          try {
            return await apiFetch<{ jobId: string }>('/api/scan', {
              method: 'POST',
              body: buildFormData(),
            });
          } catch (uploadErr) {
            lastErr = uploadErr;
            const msg = uploadErr instanceof Error ? uploadErr.message : '';
            if (!isTransientUploadError(msg) || attempt === 3) {
              throw uploadErr;
            }
            setActivePassMessage(
              attempt === 1
                ? 'Reconnecting upload stream to AI scanner...'
                : 'Waiting for AI scanner availability — retrying upload...'
            );
            const stillActive = await sleepForRun(attempt * 1100);
            if (!stillActive) {
              throw new Error('Scan cancelled');
            }
          }
        }
        throw lastErr;
      };

      const initialStartResp = await uploadScanBundle();
      if (scanRunIdRef.current !== runId) return;

      const MAX_AUTO_RECOVER = 2;

      const attachToScanJob = async (
        activeJobId: string,
        autoRecoverCount: number
      ): Promise<void> => {
        if (scanRunIdRef.current !== runId) return;
        try {
          sessionStorage.setItem(ACTIVE_SCAN_STORAGE_KEY, activeJobId);
        } catch {
          // Ignore storage quota errors
        }

        setScanStage('primary');
        setActivePassMessage(
          autoRecoverCount > 0
            ? 'Re-synced documents — running parallel AI vision scan...'
            : 'Parallel AI vision scan running...'
        );
        setFileStatuses((prev) => {
          const next: Record<string, FileScanStatus> = {};
          for (const [k, v] of Object.entries(prev)) {
            const safeProgress =
              autoRecoverCount > 0 && v.progress < 100
                ? Math.max(28, Math.min(v.progress, 42))
                : Math.max(v.progress, 38);
            next[k] = {
              ...v,
              progress: safeProgress,
              stage: v.progress >= 100 ? v.stage : 'AI vision scan running...',
            };
          }
          return next;
        });

        let settled = false;
        let consecutivePollErrors = 0;
        let recoveringUpload = false;

        const completeJob = (result: ScanJobResult) => {
          if (settled || scanRunIdRef.current !== runId) return;
          settled = true;
          stopActiveScanChannels();
          hydrateCompletedResult(result);
        };

        const failJob = (errMsg: string) => {
          if (settled || scanRunIdRef.current !== runId) return;
          settled = true;
          stopActiveScanChannels();
          try {
            sessionStorage.removeItem(ACTIVE_SCAN_STORAGE_KEY);
          } catch {
            // Ignore
          }
          setScanError(errMsg);
          onNotify(errMsg, 'error');
          setStep('upload');
        };

        const triggerTransparentReupload = async () => {
          if (settled || recoveringUpload || scanRunIdRef.current !== runId) return;
          if (autoRecoverCount >= MAX_AUTO_RECOVER) {
            failJob('Unable to complete scan after multiple reconnects. Please click Scan again.');
            return;
          }
          recoveringUpload = true;
          settled = true;
          stopActiveScanChannels();
          setActivePassMessage('Re-syncing documents cleanly with AI scanner...');
          const ok = await sleepForRun(1100);
          if (!ok) return;
          try {
            const restarted = await uploadScanBundle();
            if (scanRunIdRef.current !== runId) return;
            await attachToScanJob(restarted.jobId, autoRecoverCount + 1);
          } catch (reuploadErr) {
            if (scanRunIdRef.current !== runId) return;
            const errMsg =
              reuploadErr instanceof Error ? reuploadErr.message : 'Unable to resume scan.';
            if (errMsg === 'Scan cancelled') return;
            failJob(errMsg);
          }
        };

        const pollJobStatus = async () => {
          if (settled || scanRunIdRef.current !== runId) return;
          try {
            const poll = await apiFetch<{
              status: string;
              activePassMessage?: string;
              fileProgress?: Record<
                string,
                { fileName: string; progress: number; stage: string; detectedType?: DocumentType }
              >;
              liveFindings?: Array<{
                key: string;
                label: string;
                value: string;
                source: string;
                isFallback: boolean;
              }>;
              engineStats?: ScanEngineStats;
              result?: ScanJobResult;
              error?: string;
            }>(`/api/scan/${encodeURIComponent(activeJobId)}`);

            if (settled || scanRunIdRef.current !== runId) return;
            consecutivePollErrors = 0;

            if (poll.engineStats) {
              setEngineStats(poll.engineStats);
            }
            if (poll.activePassMessage) {
              setActivePassMessage(poll.activePassMessage);
              if (poll.activePassMessage.includes('Calculating study duration')) {
                setScanStage((prev) => (prev === 'completed' ? prev : 'scholaro'));
              } else if (poll.activePassMessage.includes('Resolving ')) {
                setScanStage((prev) => (prev === 'completed' ? prev : 'fallback'));
              }
            }
            if (poll.fileProgress) {
              setFileStatuses((prev) => {
                const next = { ...prev };
                for (const [fname, fp] of Object.entries(poll.fileProgress!)) {
                  next[fname] = {
                    ...(next[fname] || { fileName: fname }),
                    progress: Math.max(next[fname]?.progress ?? 0, fp.progress),
                    stage: fp.stage,
                    detectedType: fp.detectedType ?? next[fname]?.detectedType,
                  };
                }
                return next;
              });
            }
            if (Array.isArray(poll.liveFindings) && poll.liveFindings.length > 0) {
              setLiveFindings((prev) => {
                const map = new Map(prev.map((p) => [p.key, p]));
                for (const lf of poll.liveFindings!) {
                  map.set(lf.key, lf);
                }
                return Array.from(map.values());
              });
            }

            if (poll.status === 'completed' && poll.result) {
              completeJob(poll.result);
            } else if (poll.status === 'failed') {
              const errText = poll.error || 'Document scan failed.';
              const recoverableStorageMiss =
                errText.includes('unavailable after restart') ||
                errText.includes('Document file not found');
              if (recoverableStorageMiss && autoRecoverCount < MAX_AUTO_RECOVER) {
                void triggerTransparentReupload();
              } else {
                failJob(errText);
              }
            }
          } catch (err) {
            if (settled || scanRunIdRef.current !== runId) return;
            const msg = err instanceof Error ? err.message : '';
            if (msg.includes('Scan job not found')) {
              void triggerTransparentReupload();
              return;
            }
            consecutivePollErrors += 1;
            if (consecutivePollErrors >= 2) {
              setActivePassMessage('Reconnecting to AI scan server — keeping progress alive...');
            }
            // Wait patiently across up to 45 checks (~45s) for cold starts/restarts before failing
            if (consecutivePollErrors >= 45) {
              failJob('Connection to scan server timed out. Please retry the scan.');
            }
          }
        };

        // Fast resilient background poller alongside SSE so results & Save Portfolio appear immediately
        pollTimerRef.current = window.setInterval(() => {
          void pollJobStatus();
        }, 900);

        // Subscribe via SSE with a fresh Firebase token for instant streaming updates
        const freshToken = (await getFreshToken()) || idToken || '';
        if (settled || scanRunIdRef.current !== runId) return;

        const streamUrl = `/api/scan/${encodeURIComponent(activeJobId)}/stream?token=${encodeURIComponent(
          freshToken
        )}`;
        const es = new EventSource(streamUrl);
        eventSourceRef.current = es;

        es.onmessage = (msg) => {
          if (settled || scanRunIdRef.current !== runId) return;
          try {
            const evt = JSON.parse(msg.data) as ScanSSEEvent;
            if (evt.engineStats) {
              setEngineStats(evt.engineStats);
            }
            if (evt.type === 'pass_started' && evt.message) {
              setActivePassMessage(evt.message);
              if (evt.pass === 'primary') setScanStage('primary');
              else if (evt.pass === 'scholaro') setScanStage('scholaro');
              else if (evt.pass === 'fallback') setScanStage('fallback');
            } else if (evt.type === 'file_progress' && evt.fileName) {
              setFileStatuses((prev) => ({
                ...prev,
                [evt.fileName!]: {
                  ...(prev[evt.fileName!] || { fileName: evt.fileName! }),
                  progress: Math.max(prev[evt.fileName!]?.progress ?? 0, evt.progress ?? 50),
                  stage: evt.stage || 'Scanning...',
                  detectedType: evt.detectedType,
                },
              }));
            } else if (evt.type === 'field_found' && evt.fieldKey) {
              setLiveFindings((prev) => {
                const filtered = prev.filter((p) => p.key !== evt.fieldKey);
                return [
                  {
                    key: evt.fieldKey!,
                    label: evt.fieldLabel || evt.fieldKey!,
                    value: evt.fieldValue || '',
                    source: evt.sourceDocument || '',
                    isFallback: evt.sourceType === 'fallback',
                  },
                  ...filtered,
                ].slice(0, 30);
              });
            } else if (evt.type === 'job_completed' && evt.result) {
              completeJob(evt.result);
            } else if (evt.type === 'job_failed') {
              const errText = evt.error || 'Document scan failed.';
              const recoverableStorageMiss =
                errText.includes('unavailable after restart') ||
                errText.includes('Document file not found');
              if (recoverableStorageMiss && autoRecoverCount < MAX_AUTO_RECOVER) {
                void triggerTransparentReupload();
              } else {
                failJob(errText);
              }
            }
          } catch {
            // Ignore keepalive / malformed lines
          }
        };

        es.onerror = () => {
          // Close SSE silently; background poller continues seamlessly & auto-recovers if needed
          es.close();
          if (eventSourceRef.current === es) {
            eventSourceRef.current = null;
          }
          void pollJobStatus();
        };
      };

      await attachToScanJob(initialStartResp.jobId, 0);
    } catch (err) {
      if (scanRunIdRef.current !== runId) return;
      stopActiveScanChannels();
      const errMsg = err instanceof Error ? err.message : 'Unable to start scan.';
      if (errMsg === 'Scan cancelled') return;
      setScanError(errMsg);
      onNotify(errMsg, 'error');
      setStep('upload');
    }
  }

  function updateFieldValue(key: string, nextValue: string) {
    setEditedFields((prev) => {
      const existing = prev[key];
      if (!existing) return prev;
      const isOptionalBlank = key === 'subjectMajor' && !nextValue.trim();
      return {
        ...prev,
        [key]: {
          ...existing,
          value: nextValue,
          status: nextValue.trim() || isOptionalBlank ? 'OK' : 'ERROR',
          reason: nextValue.trim() || isOptionalBlank ? undefined : existing.reason || 'Manually cleared',
        },
      };
    });
  }

  function updateValidityDateField(
    idx: number,
    field: 'issueDate' | 'expiryDate',
    nextVal: string
  ) {
    const todayIso = getTodayIsoDate();
    setEditedValidityAlerts((prev) =>
      prev.map((rec, i) => {
        if (i !== idx) return rec;
        const issueDate = field === 'issueDate' ? nextVal : rec.issueDate;
        const expiryDate = field === 'expiryDate' ? nextVal : rec.expiryDate;
        return evaluateDocumentValidity({
          docKind: rec.docKind,
          fileName: rec.fileName,
          issueDate: issueDate || null,
          expiryDate: expiryDate || null,
          validityMonths: rec.validityMonths ?? null,
          referenceDateIso: todayIso,
        });
      })
    );
  }

  const urgentValidityAlerts = useMemo(
    () => editedValidityAlerts.filter((a) => a.needsUpdate),
    [editedValidityAlerts]
  );

  const filteredUniversities = useMemo(() => {
    const q = uniQuery.trim().toLowerCase();
    return universities.filter((u) => !q || u.name.toLowerCase().includes(q));
  }, [universities, uniQuery]);

  const filteredMajors = useMemo(() => {
    const q = majorQuery.trim().toLowerCase();
    return majors.filter((m) => !q || m.name.toLowerCase().includes(q));
  }, [majors, majorQuery]);

  async function submitPortfolioSave(options?: {
    allowDuplicate?: boolean;
    mergeStudentId?: number;
  }) {
    if (!selectedUniId && !newUniName.trim()) {
      onNotify('Please select or enter a University.', 'error');
      return;
    }
    if (!selectedMajorId && !newMajorName.trim()) {
      onNotify('Please select or enter a Major.', 'error');
      return;
    }

    setSaving(true);
    try {
      const baseProfile = scanResult?.portfolioProfile;
      const resolvedPhone =
        editedFields.phone?.value ||
        baseProfile?.familyMembers[0]?.phone ||
        baseProfile?.familyMembers[1]?.phone ||
        '';
      const resolvedEmail =
        editedFields.email?.value ||
        baseProfile?.familyMembers[0]?.email ||
        baseProfile?.familyMembers[1]?.email ||
        '';
      const resolvedAddress =
        editedFields.address?.value ||
        baseProfile?.familyMembers[0]?.address ||
        baseProfile?.familyMembers[1]?.address ||
        '';
      const resolvedFatherName =
        editedFields.fatherName?.value ||
        baseProfile?.familyMembers[0]?.name ||
        '';
      const detectedPhotoDoc = pickBestStudentPhotoDoc(scanResult?.documents || []);
      const normalizedEnglishForSave = editedEnglishProficiency
        ? normalizeEnglishProficiencyRecord(
            editedEnglishProficiency as unknown as Record<string, unknown>,
            editedEnglishProficiency.sourceFileName
          ) ?? undefined
        : undefined;
      const normalizedCscaForSave = editedCscaScoreReport
        ? normalizeCscaScoreReportRecord(
            editedCscaScoreReport as unknown as Record<string, unknown>,
            editedCscaScoreReport.sourceFileName
          ) ?? undefined
        : undefined;
      const normalizedChineseStudyForSave = editedChineseStudyCertificate
        ? normalizeChineseStudyCertificateRecord(
            editedChineseStudyCertificate as unknown as Record<string, unknown>,
            editedChineseStudyCertificate.sourceFileName
          ) ?? undefined
        : undefined;
      const normalizedChineseVisaForSave = editedChineseVisa
        ? normalizeChineseVisaRecord(
            editedChineseVisa as unknown as Record<string, unknown>,
            editedChineseVisa.sourceFileName
          ) ?? undefined
        : undefined;
      const validityForSave =
        editedValidityAlerts.length > 0 ? editedValidityAlerts : undefined;

      const syncedPortfolioProfile = baseProfile
        ? {
            ...baseProfile,
            photoStorageKey: detectedPhotoDoc?.storageKey || baseProfile.photoStorageKey || '',
            ...(validityForSave ? { documentValidity: validityForSave } : {}),
            ...(normalizedEnglishForSave
              ? { englishProficiency: normalizedEnglishForSave }
              : {}),
            ...(normalizedCscaForSave
              ? { cscaScoreReport: normalizedCscaForSave }
              : {}),
            studentInChina:
              editedStudentInChina ||
              (normalizedChineseStudyForSave || normalizedChineseVisaForSave ? 'yes' : 'no'),
            ...(normalizedChineseStudyForSave
              ? { chineseStudyCertificate: normalizedChineseStudyForSave }
              : {}),
            ...(normalizedChineseVisaForSave
              ? { chineseVisa: normalizedChineseVisaForSave }
              : {}),
            educationHistory: (() => {
              const inferSaveDiploma = (status: string, hasSchool: boolean) => {
                const st = (status || '').toUpperCase();
                if (!hasSchool && !st) return '';
                if (st.includes('PHD') || st.includes('DOCTOR')) return 'DOCTORAL DEGREE';
                if (st.includes('MASTER')) return 'MASTER DEGREE';
                if (st.includes('BACHELOR') || st.includes('HONOUR')) return 'BACHELOR DEGREE';
                if (st.includes('DIPLOMA')) return 'DIPLOMA CERTIFICATE';
                if (st.includes('JUNIOR')) return 'JUNIOR HIGH DIPLOMA';
                return hasSchool ? 'HIGH SCHOOL DIPLOMA' : '';
              };
              const firstStatus = baseProfile.educationHistory[0]?.educationStatus || 'SENIOR HIGH';
              const firstSchool =
                editedFields.institutionName?.value ||
                baseProfile.educationHistory[0]?.universityName ||
                '';
              const firstRow = {
                ...baseProfile.educationHistory[0],
                universityName: firstSchool,
                studyDuration: (
                  editedFields.duration?.value ||
                  baseProfile.educationHistory[0]?.studyDuration ||
                  ''
                ).toUpperCase(),
                major:
                  editedFields.subjectMajor?.value ||
                  baseProfile.educationHistory[0]?.major ||
                  '',
                educationStatus: firstStatus,
                diplomaReceived:
                  baseProfile.educationHistory[0]?.diplomaReceived ||
                  inferSaveDiploma(firstStatus, Boolean(firstSchool)),
              };
              const restRows =
                baseProfile.educationHistory.length > 1
                  ? baseProfile.educationHistory.slice(1).map((row) => ({
                      ...row,
                      diplomaReceived:
                        row.diplomaReceived ||
                        inferSaveDiploma(row.educationStatus || 'JUNIOR HIGH', Boolean(row.universityName)),
                    }))
                  : [
                      {
                        universityName: '',
                        studyDuration: '',
                        major: '',
                        educationStatus: 'JUNIOR HIGH',
                        diplomaReceived: '',
                      },
                    ];
              return [firstRow, ...restRows];
            })(),
            familyMembers: [
              {
                relation: 'FATHER',
                name: resolvedFatherName,
                occupation: baseProfile.familyMembers[0]?.occupation || '',
                organization: baseProfile.familyMembers[0]?.organization || '',
                dateOfBirth:
                  editedFields.fatherDob?.value ||
                  baseProfile.familyMembers[0]?.dateOfBirth ||
                  '',
                idOrPassportNumber:
                  editedFields.fatherIdOrPassport?.value ||
                  baseProfile.familyMembers[0]?.idOrPassportNumber ||
                  '',
                phone: resolvedPhone,
                email: resolvedEmail,
                address: resolvedAddress,
              },
              {
                relation: 'MOTHER',
                name:
                  editedFields.motherName?.value ||
                  baseProfile.familyMembers[1]?.name ||
                  '',
                occupation: baseProfile.familyMembers[1]?.occupation || '',
                organization: baseProfile.familyMembers[1]?.organization || '',
                dateOfBirth:
                  editedFields.motherDob?.value ||
                  baseProfile.familyMembers[1]?.dateOfBirth ||
                  '',
                idOrPassportNumber:
                  editedFields.motherIdOrPassport?.value ||
                  baseProfile.familyMembers[1]?.idOrPassportNumber ||
                  '',
                phone: resolvedPhone,
                email: resolvedEmail,
                address: resolvedAddress,
              },
            ],
            financialSupport: {
              supporterName:
                resolvedFatherName || baseProfile.financialSupport?.supporterName || '',
              relation: baseProfile.financialSupport?.relation || 'FATHER',
              occupation:
                baseProfile.financialSupport?.occupation ||
                baseProfile.familyMembers[0]?.occupation ||
                '',
              workUnit:
                baseProfile.financialSupport?.workUnit ||
                baseProfile.familyMembers[0]?.organization ||
                '',
              phone: resolvedPhone || baseProfile.financialSupport?.phone || '',
              email: resolvedEmail || baseProfile.financialSupport?.email || '',
              address: resolvedAddress || baseProfile.financialSupport?.address || '',
            },
          }
        : undefined;

      const payload = {
        fields: editedFields,
        portfolioProfile: syncedPortfolioProfile,
        documents: (scanResult?.documents || []).map((d) => ({
          fileName: d.fileName,
          mimeType: d.mimeType,
          fileSizeBytes: d.fileSizeBytes,
          documentType: d.detectedType,
          storageKey: d.storageKey,
        })),
        universityId: selectedUniId ? Number(selectedUniId) : undefined,
        newUniversityName: selectedUniId ? undefined : newUniName.trim(),
        majorId: selectedMajorId ? Number(selectedMajorId) : undefined,
        newMajorName: selectedMajorId ? undefined : newMajorName.trim(),
        portalUrl: portalMode === 'offline_only' ? '' : portalUrl.trim(),
        portalUsername: portalMode === 'offline_only' ? '' : portalUsername.trim(),
        portalPassword: portalMode === 'offline_only' ? '' : portalPassword,
        allowDuplicate: Boolean(options?.allowDuplicate),
        mergeStudentId: options?.mergeStudentId,
      };

      const saved = await apiFetch<{
        studentId: number;
        merged?: boolean;
        purgedHeavyDocsCount?: number;
      }>('/api/students', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      try {
        sessionStorage.removeItem(ACTIVE_SCAN_STORAGE_KEY);
      } catch {
        // Ignore
      }

      const cleanNote =
        saved.purgedHeavyDocsCount && saved.purgedHeavyDocsCount > 0
          ? ` (Photo+Text mode: ${saved.purgedHeavyDocsCount} raw file(s) cleaned)`
          : '';
      onNotify(
        saved.merged
          ? `Merged & updated existing student portfolio!${cleanNote}`
          : portalMode === 'offline_only'
          ? `Student portfolio saved (Offline Form Only)!${cleanNote}`
          : `Student portfolio & encrypted portal credentials saved!${cleanNote}`,
        'success'
      );
      setShowSaveModal(false);
      setDuplicateMatch(null);
      onSavedStudent(saved.studentId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save portfolio.';
      if (msg.toLowerCase().includes('already exists')) {
        const passportVal = (editedFields.passportNumber?.value || '').trim();
        const fullNameVal = [editedFields.surname?.value, editedFields.givenName?.value]
          .filter(Boolean)
          .join(' ')
          .trim();
        const dobVal = (editedFields.dateOfBirth?.value || '').trim();
        const qs = new URLSearchParams();
        if (passportVal) qs.set('passportNumber', passportVal);
        if (fullNameVal) qs.set('fullName', fullNameVal);
        if (dobVal) qs.set('dateOfBirth', dobVal);
        apiFetch<{ duplicate: DuplicateStudentMatch | null }>(
          `/api/students/check-duplicate?${qs.toString()}`
        )
          .then((r) => {
            if (r.duplicate) setDuplicateMatch(r.duplicate);
          })
          .catch(() => {});
      }
      onNotify(msg, 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleSavePortfolio(e: React.FormEvent) {
    e.preventDefault();
    await submitPortfolioSave();
  }

  async function handleQuickAddUniversityInModal() {
    const clean = quickUniName.trim();
    if (clean.length < 2) {
      onNotify('Enter a university name (at least 2 characters).', 'error');
      return;
    }
    setSavingQuickUni(true);
    try {
      const resp = await apiFetch<{ university: UniversityItem }>('/api/universities', {
        method: 'POST',
        body: JSON.stringify({
          name: clean,
          country: quickUniCountry.trim() || 'China',
        }),
      });
      const created = resp.university;
      setUniversities((prev) => {
        const filtered = prev.filter((u) => u.id !== created.id);
        return [...filtered, created].sort((a, b) => a.name.localeCompare(b.name));
      });
      setSelectedUniId(created.id);
      setNewUniName('');
      setUniQuery('');
      setQuickUniName('');
      setShowQuickAddUni(false);
      onNotify(`University "${created.name}" added and selected.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add university.', 'error');
    } finally {
      setSavingQuickUni(false);
    }
  }

  async function handleQuickAddMajorInModal() {
    const clean = quickMajorName.trim();
    if (clean.length < 2) {
      onNotify('Enter a major name (at least 2 characters).', 'error');
      return;
    }
    setSavingQuickMajor(true);
    try {
      const resp = await apiFetch<{ major: MajorItem }>('/api/majors', {
        method: 'POST',
        body: JSON.stringify({
          name: clean,
          degreeLevel: quickMajorDegree || 'Bachelor',
        }),
      });
      const created = resp.major;
      setMajors((prev) => {
        const filtered = prev.filter((m) => m.id !== created.id);
        return [...filtered, created].sort((a, b) => a.name.localeCompare(b.name));
      });
      setSelectedMajorId(created.id);
      setNewMajorName('');
      setMajorQuery('');
      setQuickMajorName('');
      setShowQuickAddMajor(false);
      onNotify(`Major "${created.name}" added and selected.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add major.', 'error');
    } finally {
      setSavingQuickMajor(false);
    }
  }

  // --- STEP 1: MULTI-FILE UPLOAD ---
  if (step === 'upload') {
    return (
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        className="space-y-6"
      >
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div>
            <h1 className="font-serif-display text-2xl font-bold text-[#141414] dark:text-[#FFF0F6]">
              Scan File
            </h1>
          </div>
        </div>

        {scanError && (
          <div className="flex items-start justify-between gap-3 rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-900 dark:border-red-500/40 dark:bg-red-950/30 dark:text-red-200">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-300" />
              <span>{scanError}</span>
            </div>
            <button
              type="button"
              onClick={() => setScanError(null)}
              aria-label="Dismiss error"
              className="text-red-700 hover:text-red-900 dark:text-red-300"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Drag and Drop Zone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            if (e.dataTransfer.files) addFiles(e.dataTransfer.files);
          }}
          onClick={() => fileInputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click();
          }}
          className={`neu-card flex cursor-pointer flex-col items-center justify-center rounded-3xl p-3.5 text-center transition ${
            dragActive ? 'ring-2 ring-[#2563EB]' : ''
          }`}
        >
          <div
            className={`flex w-full flex-col items-center justify-center rounded-2xl border-2 border-dashed p-10 transition ${
              dragActive
                ? 'border-[#2563EB] bg-[#F5EE9D]/55'
                : 'border-slate-400/45 dark:border-white/20'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.txt"
              className="hidden"
              onChange={(e) => {
                if (e.target.files) addFiles(e.target.files);
                e.target.value = '';
              }}
            />
            <div className="rounded-2xl border border-white/75 bg-[#EFE94E] p-4 text-[#141414] shadow-[5px_5px_12px_rgba(145,160,185,0.5),-4px_-4px_10px_rgba(255,255,255,0.9)]">
              <UploadCloud className="h-8 w-8" />
            </div>
            <h2 className="font-serif-display mt-4 text-xl font-semibold text-[#1E293B] dark:text-[#FFF0F6]">
              Drag &amp; Drop Student File Bundle
            </h2>
            <p className="mt-1 text-sm text-[#475569] dark:text-[#E3AFC6]">
              Supports PDF, JPG/JPEG, PNG, DOC, DOCX, and TXT (renamed email file, up to 20 MB per file)
            </p>
            <span className="neu-pill mt-4 rounded-xl px-5 py-2 text-xs font-semibold text-[#2563EB] dark:text-[#EFE94E]">
              Browse Files
            </span>
          </div>
        </div>

        {/* Staged Files List with Document-Type Override */}
        {pendingFiles.length > 0 && (
          <div className="neu-card space-y-3 rounded-2xl p-5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#1E293B] dark:text-[#FFF0F6]">
                Queued Documents ({pendingFiles.length})
              </h3>
              <button
                type="button"
                onClick={() => setPendingFiles([])}
                className="text-xs text-red-600 hover:underline dark:text-red-400"
              >
                Clear All
              </button>
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {pendingFiles.map((item) => (
                <div
                  key={item.id}
                  className="neu-inset flex items-center justify-between gap-3 rounded-xl p-3"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    {item.isImage && item.previewUrl ? (
                      <img
                        src={item.previewUrl}
                        alt={item.file.name}
                        className="h-12 w-12 shrink-0 rounded-lg object-cover border border-white/60"
                      />
                    ) : (
                      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-[#0B1F3A] text-[#EFE94E]">
                        <FileText className="h-5 w-5" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-[#1E293B] dark:text-[#FFF0F6]">
                        {item.file.name}
                      </p>
                      <p className="font-mono-tabular text-xs text-[#475569] dark:text-[#E3AFC6]">
                        {(item.file.size / 1024).toFixed(0)} KB
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="neu-pill rounded-lg px-2.5 py-1 text-xs font-semibold text-[#1E293B] dark:text-[#EFE94E]">
                      {item.documentType === 'Auto-detect' ? 'AI Auto-detect' : item.documentType}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setPendingFiles((prev) => prev.filter((p) => p.id !== item.id))
                      }
                      aria-label={`Remove ${item.file.name}`}
                      className="rounded-lg p-1.5 text-[#475569] hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Primary Parallel Scan Trigger Button Below Queued Documents */}
        {pendingFiles.length > 0 && (
          <div className="flex justify-center pt-1">
            <button
              type="button"
              onClick={startParallelScan}
              className="inline-flex items-center gap-2.5 rounded-xl border border-white/60 bg-[#0B1F3A] px-7 py-3.5 text-sm font-semibold text-white shadow-[5px_5px_12px_rgba(145,160,185,0.5)] transition hover:bg-[#16345d] dark:border-white/15 dark:bg-[#FF8EB4] dark:text-[#141414]"
            >
              <Sparkles className="h-4 w-4" />
              Scan {pendingFiles.length} File{pendingFiles.length > 1 ? 's' : ''} in Parallel
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        )}
      </motion.div>
    );
  }

  // --- STEP 2: COMPACT LIVE PARALLEL SCAN CONSOLE (NO FIXED TIME LIMIT) ---
  if (step === 'scanning') {
    const fileList = Object.values(fileStatuses);
    const totalCount = fileList.length || pendingFiles.length;
    const doneCount = fileList.filter((fs) => fs.progress >= 100).length;
    const overallPct =
      fileList.length > 0
        ? Math.round(
            fileList.reduce((acc, fs) => acc + Math.min(100, Math.max(0, fs.progress)), 0) /
              fileList.length
          )
        : 0;
    const capturedFieldsCount = liveFindings.filter((f) => Boolean(f.value)).length;

    return (
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        className="space-y-5"
      >
        {/* Top Live Extraction Telemetry Banner (No countdown/time limit) */}
        <div className="neu-card flex flex-col justify-between gap-4 rounded-2xl px-5 py-4 text-[#1E293B] sm:flex-row sm:items-center dark:text-[#FFF2F7]">
          <div className="flex min-w-0 items-center gap-4">
            <div className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#0B1F3A] text-[#EFE94E] shadow-xs">
              <ScanLine className="h-6 w-6 animate-pulse" />
              <span className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-emerald-400 ring-2 ring-[#0B1F3A]" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="rounded-lg bg-[#EFE94E] px-2 py-0.5 text-[11px] font-bold uppercase tracking-[0.14em] text-[#141414]">
                  Instant Parallel Extraction
                </p>
                <span className="font-mono-tabular neu-pill rounded-lg px-2 py-0.5 text-[10px] font-bold">
                  {doneCount}/{totalCount} Files
                </span>
                <span className="font-mono-tabular rounded-lg bg-[#F5EE9D] px-2 py-0.5 text-[10px] font-bold text-[#141414]">
                  {capturedFieldsCount} Fields Live
                </span>
              </div>
              <h2 className="font-serif-display mt-1 truncate text-lg font-bold sm:text-xl">
                {activePassMessage}
              </h2>
              <p className="mt-0.5 text-xs font-medium text-[#475569] dark:text-[#E3AFC6]">
                Elapsed: <span className="font-mono-tabular font-bold">{elapsedSec}s</span> · Save Portfolio unlocks immediately once extraction completes
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-3">
            <button
              type="button"
              onClick={() => {
                scanRunIdRef.current += 1;
                stopActiveScanChannels();
                try {
                  sessionStorage.removeItem(ACTIVE_SCAN_STORAGE_KEY);
                } catch {
                  // Ignore
                }
                setStep('upload');
              }}
              className="neu-pill rounded-xl px-3.5 py-1.5 text-xs font-semibold text-[#1E293B] dark:text-[#FFF2F7]"
            >
              Cancel
            </button>
            <Loader2 className="h-6 w-6 animate-spin text-[#2563EB] dark:text-[#EFE94E]" />
          </div>
        </div>

        {(scanAnimationMode === 'shredder' || scanAnimationMode === 'both') && (
          <div className="neu-card rounded-2xl p-5">
            <div className="mb-3.5 flex items-center justify-between gap-3 border-b border-slate-300/60 pb-3 dark:border-white/10">
              <div>
                <h3 className="text-sm font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                  Document Intake Matrix ({doneCount}/{totalCount} Ready)
                </h3>
                <p className="text-[11px] text-[#475569] dark:text-[#E3AFC6]">
                  Documents stream into the OCR beam and convert live — Notepad &amp; Copy panel unlocks on completion
                </p>
              </div>
              <span className="font-mono-tabular neu-pill rounded-xl px-2.5 py-1 text-xs font-bold text-[#2563EB] dark:text-[#EFE94E]">
                {overallPct}%
              </span>
            </div>

            {/* Overall Scan Progress Bar */}
            <div className="mb-4 h-2 w-full overflow-hidden rounded-full bg-[#0B1F3A]/10 dark:bg-white/10">
              <motion.div
                initial={false}
                animate={{ width: `${overallPct}%` }}
                transition={{ duration: 0.35 }}
                className={`h-full rounded-full ${
                  overallPct >= 100
                    ? 'bg-emerald-500'
                    : 'bg-gradient-to-r from-[#06B6D4] via-[#3B82F6] to-[#EC4899]'
                }`}
              />
            </div>

            {/* Full-Width Wind-Blown Colorful Docs -> Vertical Beam -> Fragments -> Live Extracted Text */}
            <DocToTextScanStage
              files={fileList.map((fs) => ({
                fileName: fs.fileName,
                progress: fs.progress,
                detectedType: fs.detectedType,
              }))}
              liveFields={liveFindings
                .filter((f) => Boolean(f.value))
                .map((f) => ({
                  key: f.key,
                  label: f.label || f.key,
                  value: f.value,
                }))}
              overallProgress={overallPct}
            />
          </div>
        )}

        {(scanAnimationMode === 'agent_pipeline' || scanAnimationMode === 'both') && (
          <ScanAgentPipelineGraph
            stage={scanStage}
            totalFiles={totalCount}
            doneFiles={doneCount}
            capturedFields={capturedFieldsCount}
            overallProgress={overallPct}
            activePassMessage={activePassMessage}
            engineStats={engineStats}
          />
        )}
      </motion.div>
    );
  }

  // --- STEP 3: REVIEW EXTRACTED DATA + SIDE PREVIEW + SAVE MODAL ---
  return (
    <div className="space-y-6">
      {/* Review Top Bar */}
      <div className="neu-card flex flex-col justify-between gap-4 rounded-2xl p-5 md:flex-row md:items-center">
        <div className="flex items-center gap-4">
          {(() => {
            const photoDoc = pickBestStudentPhotoDoc(scanResult?.documents || []);
            if (!photoDoc) return null;
            return (
              <div className="neu-pill relative h-16 w-14 shrink-0 overflow-hidden rounded-xl p-0.5">
                <img
                  src={`${photoDoc.previewUrl}${idToken ? `&token=${encodeURIComponent(idToken)}` : ''}`}
                  alt="Scanned Profile Photo"
                  className="h-full w-full rounded-[10px] object-cover"
                />
              </div>
            );
          })()}
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#2563EB] dark:text-[#EFE94E]">
              <CheckCircle2 className="h-4 w-4" />
              Scan Completed in {((scanResult?.elapsedMs || 0) / 1000).toFixed(1)}s
            </div>
            <h1 className="font-serif-display mt-1 text-2xl font-bold text-[#1E293B] dark:text-[#FFF0F6]">
              Review Extracted Data
            </h1>
            <p className="text-xs text-[#475569] dark:text-[#E3AFC6]">
              Copy clean basic info from Notepad, check missing fields on the right, then click Save Portfolio.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => {
              const text = formatScanCopyText({
                valuesByKey: Object.fromEntries(
                  Object.values(editedFields).map((f) => [f.key, f.value])
                ),
                juniorHighDuration:
                  scanResult?.portfolioProfile?.educationHistory?.[1]?.studyDuration || '',
              });
              void navigator.clipboard?.writeText(text);
              onNotify('Copied clean extracted data to clipboard', 'success');
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/70 bg-[#F5EE9D] px-3.5 py-2.5 text-sm font-semibold text-[#141414] shadow-[4px_4px_10px_rgba(145,160,185,0.45)] hover:bg-[#EFE94E] dark:border-white/15 dark:bg-[#190C14] dark:text-[#EFE94E]"
          >
            <Copy className="h-4 w-4" />
            Copy Data
          </button>
          <button
            type="button"
            onClick={() => setStep('upload')}
            className="neu-pill rounded-xl px-4 py-2.5 text-sm font-medium text-[#1E293B] dark:text-white"
          >
            Re-Upload Files
          </button>
          <button
            type="button"
            onClick={() => setShowSaveModal(true)}
            className="neu-pill inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold text-[#2563EB] dark:text-[#FF8EB4]"
          >
            <Save className="h-4 w-4" />
            Save Portfolio
          </button>
        </div>
      </div>

      {/* Scholaro Lookup Banner */}
      {scanResult?.scholaroInfo && (
        <div className="neu-card flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3 text-xs">
          <div className="flex items-center gap-2 text-[#1E293B] dark:text-[#FFF0F6]">
            <GraduationCap className="h-4 w-4 text-[#2563EB] dark:text-[#EFE94E]" />
            <span>
              <strong>Scholaro Duration Engine:</strong> {scanResult.scholaroInfo.note}
            </span>
          </div>
          <a
            href={scanResult.scholaroInfo.sourceUrl || 'https://www.scholaro.com/'}
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold text-[#2563EB] underline dark:text-[#EFE94E]"
          >
            scholaro.com reference
          </a>
        </div>
      )}

      {/* Cross-Document Consistency Guard */}
      {(() => {
        const activeWarnings = (scanResult?.crossDocWarnings || []).filter(
          (w) => !dismissedWarningIds.includes(w.id)
        );
        if (activeWarnings.length === 0) return null;
        return (
          <div className="rounded-2xl border border-amber-300 bg-amber-50/85 p-4 dark:border-amber-500/40 dark:bg-amber-950/25">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" />
                <h2 className="text-sm font-bold text-amber-950 dark:text-amber-200">
                  Cross-Document Consistency Guard ({activeWarnings.length} mismatch{activeWarnings.length > 1 ? 'es' : ''} detected)
                </h2>
              </div>
              <span className="text-[11px] text-amber-800 dark:text-amber-300">
                Passport is treated as authoritative — verify before saving
              </span>
            </div>
            <div className="mt-3 space-y-2">
              {activeWarnings.map((w) => (
                <div
                  key={w.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-white px-3.5 py-2.5 text-xs dark:border-amber-500/30 dark:bg-[#190C14]"
                >
                  <div className="min-w-0 flex-1">
                    <p className="font-bold text-[#141414] dark:text-[#FFF0F6]">
                      {w.fieldLabel} Mismatch · {w.conflictingSource}
                    </p>
                    <p className="mt-0.5 text-[11px] text-[#475569] dark:text-[#E3AFC6]">
                      Passport ({w.canonicalSource}): <strong className="text-emerald-700 dark:text-emerald-300">{w.canonicalValue}</strong>
                      {' vs '}
                      Document: <strong className="text-amber-700 dark:text-amber-300">{w.conflictingValue}</strong>
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (w.fieldKey === 'fullName') {
                          setSelectedFieldKey('surname');
                        } else {
                          updateFieldValue(w.fieldKey, w.canonicalValue);
                          setSelectedFieldKey(w.fieldKey);
                        }
                        setDismissedWarningIds((prev) => [...prev, w.id]);
                        onNotify(`Verified ${w.fieldLabel} using Passport value`, 'success');
                      }}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[#7F1D1D] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#991B1B]"
                    >
                      <Check className="h-3 w-3" />
                      Use Passport Value
                    </button>
                    <button
                      type="button"
                      onClick={() => setDismissedWarningIds((prev) => [...prev, w.id])}
                      className="cursor-pointer rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-medium text-[#475569] hover:text-[#141414] dark:border-white/15 dark:text-[#E3AFC6]"
                    >
                      Ignore
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        );
      })()}

      {/* Medical & Non-Criminal Document Validity Check (< 3 Months Alert) */}
      {editedValidityAlerts.length > 0 && (
        <div
          className={`rounded-2xl border p-5 shadow-xs ${
            urgentValidityAlerts.length > 0
              ? 'border-red-300 bg-red-50/75 dark:border-red-500/45 dark:bg-red-950/25'
              : 'border-emerald-300 bg-emerald-50/70 dark:border-emerald-500/35 dark:bg-emerald-950/20'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              {urgentValidityAlerts.length > 0 ? (
                <ShieldAlert className="h-5 w-5 shrink-0 text-red-700 dark:text-red-300" />
              ) : (
                <CalendarClock className="h-5 w-5 shrink-0 text-emerald-700 dark:text-emerald-300" />
              )}
              <div>
                <h2
                  className={`font-serif-display text-base font-bold ${
                    urgentValidityAlerts.length > 0
                      ? 'text-red-900 dark:text-red-200'
                      : 'text-emerald-900 dark:text-emerald-200'
                  }`}
                >
                  {urgentValidityAlerts.length > 0
                    ? `Document Expiry Alert: ${urgentValidityAlerts.length} Document${
                        urgentValidityAlerts.length > 1 ? 's' : ''
                      } Need Date Update (< 3 Months Left)`
                    : 'Medical & Non-Criminal Validity Verified (3+ Months Remaining)'}
                </h2>
                <p className="text-xs text-[#2E1320] dark:text-[#E3AFC6]">
                  Checked against scan date ({getTodayIsoDate()}). Any Medical Report or Non-Criminal Certificate ending within 3 months must be renewed.
                </p>
              </div>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
            {editedValidityAlerts.map((alert, idx) => {
              const isDanger = alert.status === 'expired' || alert.status === 'expiring_soon';
              const isWarn = alert.status === 'date_missing';
              const statusLabel =
                alert.status === 'expired'
                  ? 'EXPIRED — UPDATE REQUIRED'
                  : alert.status === 'expiring_soon'
                  ? '< 3 MONTHS LEFT — UPDATE REQUIRED'
                  : alert.status === 'date_missing'
                  ? 'DATE MISSING — VERIFY'
                  : 'VALID (3+ MONTHS)';
              return (
                <div
                  key={`${alert.docKind}-${idx}`}
                  className={`rounded-xl border bg-white p-3.5 dark:bg-[#190C14] ${
                    isDanger
                      ? 'border-red-300 dark:border-red-500/40'
                      : isWarn
                      ? 'border-amber-300 dark:border-amber-500/40'
                      : 'border-emerald-300 dark:border-emerald-500/35'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[#141414] dark:text-[#FFF0F6]">
                      {alert.docKind === 'medical' ? 'Medical Report' : 'Non-Criminal Certificate'}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-bold tracking-wide ${
                        isDanger
                          ? 'bg-red-600 text-white'
                          : isWarn
                          ? 'bg-amber-600 text-white'
                          : 'bg-emerald-600 text-white'
                      }`}
                    >
                      {isDanger || isWarn ? (
                        <AlertTriangle className="h-3 w-3" />
                      ) : (
                        <CheckCircle2 className="h-3 w-3" />
                      )}
                      {statusLabel}
                    </span>
                  </div>

                  <p className="mt-1.5 text-xs font-medium text-[#141414] dark:text-[#FFF0F6]">
                    {alert.summaryText}
                  </p>

                  <div className="mt-2.5 grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] font-semibold uppercase tracking-wider text-[#2E1320] dark:text-[#E3AFC6]">
                        Exam / Issue Date
                      </label>
                      <input
                        type="text"
                        value={alert.issueDate}
                        placeholder="YYYY-MM-DD"
                        onChange={(e) => updateValidityDateField(idx, 'issueDate', e.target.value)}
                        className="font-mono-tabular mt-1 w-full rounded-xl border border-transparent neu-inset px-2.5 py-1 text-xs text-[#1E293B] dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold uppercase tracking-wider text-[#2E1320] dark:text-[#E3AFC6]">
                        Valid Until / Expiry
                      </label>
                      <input
                        type="text"
                        value={alert.expiryDate}
                        placeholder="YYYY-MM-DD"
                        onChange={(e) => updateValidityDateField(idx, 'expiryDate', e.target.value)}
                        className="font-mono-tabular mt-1 w-full rounded-xl border border-transparent neu-inset px-2.5 py-1 text-xs text-[#1E293B] dark:text-white"
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Notepad 1–16 + Compact Missing Basic Info Side List */}
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
        <div className="lg:col-span-8">
          <NotepadExtractionBox
            mode="review"
            entriesByKey={Object.fromEntries(
              Object.values(editedFields).map((f) => [
                f.key,
                {
                  value: f.value || '',
                  source: f.source_document || '',
                  isFallback: f.source_type === 'fallback',
                  status: f.status,
                },
              ])
            )}
            juniorHighDuration={
              scanResult?.portfolioProfile?.educationHistory?.[1]?.studyDuration || ''
            }
            selectedKey={selectedFieldKey}
            onSelectKey={(key) => setSelectedFieldKey(key)}
            onCopy={(text) => {
              void navigator.clipboard?.writeText(text);
              onNotify('Copied clean extracted data to clipboard', 'success');
            }}
          />
        </div>

        <div className="lg:col-span-4">
          {(() => {
            const missingSpecs = missingBasicKeys
              .map((k) => NOTEPAD_SPEC_16.find((s) => s.key === k))
              .filter((s): s is { num: number; key: string; label: string } => Boolean(s));
            const unresolvedCount = missingSpecs.filter((s) => {
              const f = editedFields[s.key];
              return !f?.value?.trim() || f?.status === 'ERROR' || f?.status === 'CONFLICT';
            }).length;
            const optionalMajorBlank = !editedFields.subjectMajor?.value?.trim();

            return (
              <div
                className={`rounded-2xl p-4 ${
                  unresolvedCount > 0
                    ? 'border-2 border-red-300 bg-red-50/75 dark:border-red-500/45 dark:bg-red-950/25'
                    : 'neu-card border border-emerald-300/80 dark:border-emerald-500/35'
                }`}
              >
                <div className="flex items-center justify-between gap-2 border-b border-slate-300/50 pb-2.5 dark:border-white/10">
                  <div className="flex items-center gap-2">
                    {unresolvedCount > 0 ? (
                      <ShieldAlert className="h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
                    ) : (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    )}
                    <h2
                      className={`text-sm font-bold ${
                        unresolvedCount > 0
                          ? 'text-red-800 dark:text-red-200'
                          : 'text-emerald-800 dark:text-emerald-200'
                      }`}
                    >
                      {unresolvedCount > 0
                        ? `Missing Basic Info (${unresolvedCount})`
                        : 'Basic Info Complete (1–16)'}
                    </h2>
                  </div>
                  <span
                    className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase ${
                      unresolvedCount > 0
                        ? 'bg-red-600 text-white'
                        : 'bg-emerald-600 text-white'
                    }`}
                  >
                    {unresolvedCount > 0 ? 'Missing' : 'Ready'}
                  </span>
                </div>

                {missingSpecs.length === 0 ? (
                  <p className="mt-2.5 text-xs leading-relaxed text-[#475569] dark:text-[#E3AFC6]">
                    All required basic fields from the 1–16 Notepad list were extracted cleanly.
                  </p>
                ) : (
                  <div className="mt-3 space-y-2.5">
                    {missingSpecs.map((spec) => {
                      const field = editedFields[spec.key];
                      const val = field?.value ?? '';
                      const isConflict = field?.status === 'CONFLICT';
                      const isStillMissing = !val.trim() || isConflict || field?.status === 'ERROR';

                      return (
                        <div
                          key={spec.key}
                          onClick={() => setSelectedFieldKey(spec.key)}
                          className={`rounded-xl border p-2.5 ${
                            isStillMissing
                              ? 'border-red-300 bg-white dark:border-red-500/45 dark:bg-[#190C14]'
                              : 'border-emerald-300 bg-white dark:border-emerald-500/40 dark:bg-[#190C14]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-[#141414] dark:text-[#FFF0F6]">
                              {spec.num}. {spec.label}
                            </span>
                            <span
                              className={`rounded px-1.5 py-0.5 text-[9.5px] font-bold uppercase ${
                                isConflict
                                  ? 'bg-red-600 text-white'
                                  : isStillMissing
                                  ? 'bg-red-100 text-red-700 dark:bg-red-900/50 dark:text-red-200'
                                  : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-200'
                              }`}
                            >
                              {isConflict ? 'Conflict' : isStillMissing ? 'Not Found' : 'Filled'}
                            </span>
                          </div>

                          {isConflict && field?.candidates && field.candidates.length > 0 && (
                            <div className="mt-1.5 flex flex-wrap gap-1.5">
                              {field.candidates.map((cand, idx) => (
                                <button
                                  key={`${cand.source_document}-${idx}`}
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    updateFieldValue(spec.key, cand.value);
                                  }}
                                  className="rounded-lg border border-red-200 bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-[#141414] hover:border-red-400 dark:border-red-500/40 dark:bg-red-950/40 dark:text-white"
                                >
                                  {cand.value}
                                </button>
                              ))}
                            </div>
                          )}

                          <input
                            type="text"
                            value={val}
                            onChange={(e) => updateFieldValue(spec.key, e.target.value)}
                            placeholder={`Enter ${spec.label}...`}
                            className={`font-mono-tabular mt-1.5 w-full rounded-lg px-2.5 py-1 text-xs text-[#1E293B] outline-none dark:text-white ${
                              isStillMissing
                                ? 'border border-red-300 bg-red-50/50 dark:border-red-500/45 dark:bg-red-950/20'
                                : 'neu-inset'
                            }`}
                          />
                        </div>
                      );
                    })}
                  </div>
                )}

                {optionalMajorBlank && (
                  <p className="mt-2.5 text-[11px] text-[#475569] dark:text-[#E3AFC6]">
                    • <strong>15. Subject / Major</strong> is blank (optional for High School).
                  </p>
                )}

                <p className="mt-3 border-t border-slate-300/50 pt-2.5 text-[11px] leading-relaxed text-[#475569] dark:border-white/10 dark:text-[#E3AFC6]">
                  Extra portfolio fields outside Notepad 1–16 that are empty will be highlighted in{' '}
                  <span className="font-bold text-red-600 dark:text-red-400">red boxes</span> inside{' '}
                  <strong>Student Portfolio</strong> so you can edit &amp; save anytime.
                </p>
              </div>
            );
          })()}
        </div>
      </div>

      {/* Save Portfolio Modal */}
      <AnimatePresence>
        {showSaveModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#141414]/65 p-4 backdrop-blur-xs"
          >
            <motion.form
              initial={{ scale: 0.96, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.96, opacity: 0 }}
              onSubmit={handleSavePortfolio}
              className="neu-card max-h-[90vh] w-full max-w-lg space-y-4 overflow-y-auto rounded-3xl p-6"
            >
              <div className="flex items-start justify-between">
                <div>
                  <h3 className="font-serif-display text-xl font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                    Save Student Portfolio
                  </h3>
                  <p className="text-xs text-[#475569] dark:text-[#E3AFC6]">
                    Assign target university, major, and portal login or Offline Form Only mode.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowSaveModal(false)}
                  aria-label="Close modal"
                  className="neu-pill rounded-xl p-1.5 text-[#475569] dark:text-[#E3AFC6]"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {keepPhotoOnlyMode && (
                <div className="flex items-start gap-2 rounded-xl border border-slate-200 bg-slate-50/80 px-3.5 py-2.5 text-[11px] text-[#475569] dark:border-white/15 dark:bg-white/5 dark:text-[#E3AFC6]">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#7F1D1D] dark:text-[#FDA4AF]" />
                  <span>
                    <strong>Photo + Text Only Mode Active:</strong> All extracted student data and the profile portrait photo will be saved; raw PDF/DOC/JPG scan files will be deleted immediately to keep storage clean.
                  </span>
                </div>
              )}

              {checkingDuplicate && (
                <div className="flex items-center gap-2 text-xs text-[#64748B] dark:text-[#E3AFC6]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Checking for existing student with same passport or DOB...</span>
                </div>
              )}

              {duplicateMatch && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-3 text-xs text-amber-950 dark:border-amber-500/45 dark:bg-amber-950/35 dark:text-amber-100">
                  <p className="flex items-center gap-1.5 font-bold">
                    <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" />
                    Duplicate Student Detected ({duplicateMatch.matchReason === 'passport' ? 'Same Passport No.' : 'Same Name & DOB'})
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed">
                    <strong>{duplicateMatch.fullName}</strong> · Passport:{' '}
                    <span className="font-mono font-semibold">{duplicateMatch.passportNumber || 'N/A'}</span>
                    {duplicateMatch.universityName ? ` · ${duplicateMatch.universityName}` : ''}
                  </p>
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void submitPortfolioSave({ mergeStudentId: duplicateMatch.id })}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[#7F1D1D] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#991B1B] disabled:opacity-50"
                    >
                      <GitMerge className="h-3 w-3" />
                      Merge / Update Existing
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowSaveModal(false);
                        onSavedStudent(duplicateMatch.id);
                      }}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-amber-950 hover:bg-amber-100 dark:border-amber-500/40 dark:bg-[#190C14] dark:text-amber-200"
                    >
                      <ExternalLink className="h-3 w-3" />
                      Open Existing
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void submitPortfolioSave({ allowDuplicate: true })}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#475569] hover:text-[#141414] disabled:opacity-50 dark:border-white/20 dark:bg-[#190C14] dark:text-[#E3AFC6]"
                    >
                      Save as New Anyway
                    </button>
                  </div>
                </div>
              )}

              {urgentValidityAlerts.length > 0 && (
                <div className="rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs text-red-900 dark:border-red-500/40 dark:bg-red-950/35 dark:text-red-200">
                  <p className="flex items-center gap-1.5 font-bold">
                    <ShieldAlert className="h-4 w-4 shrink-0" />
                    Medical / Non-Criminal Renewal Needed ({urgentValidityAlerts.length})
                  </p>
                  <ul className="mt-1 space-y-0.5 text-[11px]">
                    {urgentValidityAlerts.map((al, i) => (
                      <li key={i}>• {al.summaryText}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Which University? */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-xs font-semibold uppercase tracking-wider text-[#141414] dark:text-[#FFF0F6]">
                    Which University?
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowQuickAddUni((v) => !v)}
                    className="neu-pill inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-bold text-[#2563EB] dark:text-[#EFE94E]"
                  >
                    <Plus className="h-3 w-3" />
                    <span>{showQuickAddUni ? 'Close' : 'Add New University'}</span>
                  </button>
                </div>
                <input
                  type="text"
                  value={uniQuery}
                  onChange={(e) => setUniQuery(e.target.value)}
                  placeholder="Filter universities..."
                  className="neu-inset w-full rounded-xl px-3 py-1.5 text-xs"
                />
                <select
                  value={selectedUniId}
                  onChange={(e) => {
                    const val = e.target.value ? Number(e.target.value) : '';
                    setSelectedUniId(val);
                    const found = universities.find((u) => u.id === val);
                    if (found?.defaultPortalUrl) {
                      setPortalUrl(found.defaultPortalUrl);
                      setPortalMode('online');
                    } else if (val) {
                      setPortalUrl('');
                      setPortalUsername('');
                      setPortalPassword('');
                    }
                  }}
                  className="neu-inset w-full rounded-xl px-3 py-2 text-sm"
                >
                  <option value="">-- Choose or Type New University Below --</option>
                  {filteredUniversities.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </select>
                {!selectedUniId && (
                  <input
                    type="text"
                    value={newUniName}
                    onChange={(e) => setNewUniName(e.target.value)}
                    placeholder="Or type new university name (saved automatically)..."
                    className="neu-inset w-full rounded-xl px-3 py-2 text-sm"
                  />
                )}
                {showQuickAddUni && (
                  <div className="neu-inset rounded-xl p-3">
                    <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-[#1E293B] dark:text-[#F5EE9D]">
                      Quick Add University to CRM
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <input
                        type="text"
                        value={quickUniName}
                        onChange={(e) => setQuickUniName(e.target.value)}
                        placeholder="University name..."
                        className="neu-inset min-w-[150px] flex-1 rounded-xl px-2.5 py-1.5 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                      />
                      <input
                        type="text"
                        value={quickUniCountry}
                        onChange={(e) => setQuickUniCountry(e.target.value)}
                        placeholder="Country"
                        className="neu-inset w-24 rounded-xl px-2.5 py-1.5 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                      />
                      <button
                        type="button"
                        disabled={savingQuickUni}
                        onClick={() => void handleQuickAddUniversityInModal()}
                        className="inline-flex items-center gap-1 rounded-xl bg-[#0B1F3A] px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50 dark:bg-[#FF8EB4] dark:text-[#141414]"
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

              {/* Which Major? */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-xs font-semibold uppercase tracking-wider text-[#1E293B] dark:text-[#FFF0F6]">
                    Which Major?
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowQuickAddMajor((v) => !v)}
                    className="neu-pill inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-bold text-[#2563EB] dark:text-[#F5EE9D]"
                  >
                    <Plus className="h-3 w-3" />
                    <span>{showQuickAddMajor ? 'Close' : 'Add New Major'}</span>
                  </button>
                </div>
                <input
                  type="text"
                  value={majorQuery}
                  onChange={(e) => setMajorQuery(e.target.value)}
                  placeholder="Filter majors..."
                  className="neu-inset w-full rounded-xl px-3 py-1.5 text-xs"
                />
                <select
                  value={selectedMajorId}
                  onChange={(e) =>
                    setSelectedMajorId(e.target.value ? Number(e.target.value) : '')
                  }
                  className="neu-inset w-full rounded-xl px-3 py-2 text-sm"
                >
                  <option value="">-- Choose or Type New Major Below --</option>
                  {filteredMajors.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.degreeLevel})
                    </option>
                  ))}
                </select>
                {!selectedMajorId && (
                  <input
                    type="text"
                    value={newMajorName}
                    onChange={(e) => setNewMajorName(e.target.value)}
                    placeholder="Or type new major name (saved automatically)..."
                    className="neu-inset w-full rounded-xl px-3 py-2 text-sm"
                  />
                )}
                {showQuickAddMajor && (
                  <div className="neu-inset rounded-xl p-3">
                    <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-[#1E293B] dark:text-[#F5EE9D]">
                      Quick Add Major to CRM
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <input
                        type="text"
                        value={quickMajorName}
                        onChange={(e) => setQuickMajorName(e.target.value)}
                        placeholder="Major name..."
                        className="neu-inset min-w-[150px] flex-1 rounded-xl px-2.5 py-1.5 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                      />
                      <select
                        value={quickMajorDegree}
                        onChange={(e) => setQuickMajorDegree(e.target.value)}
                        className="neu-inset rounded-xl px-2.5 py-1.5 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                      >
                        <option value="Bachelor">Bachelor</option>
                        <option value="Master">Master</option>
                        <option value="PhD">PhD</option>
                        <option value="Diploma">Diploma</option>
                      </select>
                      <button
                        type="button"
                        disabled={savingQuickMajor}
                        onClick={() => void handleQuickAddMajorInModal()}
                        className="inline-flex items-center gap-1 rounded-xl bg-[#0B1F3A] px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50 dark:bg-[#FF8EB4] dark:text-[#141414]"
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

              {/* Application Mode: Online Portal Login vs Offline Form Only */}
              <div className="neu-inset space-y-2.5 rounded-2xl p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-[#1E293B] dark:text-[#EFE94E]">
                  <span className="flex items-center gap-1.5">
                    <Lock className="h-3.5 w-3.5 text-[#2563EB] dark:text-[#EFE94E]" />
                    University Application Mode &amp; Portal Login
                  </span>
                  {loadingUniCreds && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#2563EB]">
                      <Loader2 className="h-3 w-3 animate-spin" /> Checking vault...
                    </span>
                  )}
                </div>

                <div className="neu-tray grid grid-cols-2 gap-1.5 rounded-xl p-1">
                  <button
                    type="button"
                    onClick={() => setPortalMode('online')}
                    className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                      portalMode === 'online'
                        ? 'neu-pill text-[#2563EB] dark:text-[#EFE94E]'
                        : 'text-[#475569] hover:text-[#1E293B] dark:text-[#E3AFC6]'
                    }`}
                  >
                    Online Portal Login
                  </button>
                  <button
                    type="button"
                    onClick={() => setPortalMode('offline_only')}
                    className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                      portalMode === 'offline_only'
                        ? 'neu-pill text-[#2563EB] dark:text-[#EFE94E]'
                        : 'text-[#475569] hover:text-[#1E293B] dark:text-[#E3AFC6]'
                    }`}
                  >
                    Offline Form Only (No Portal)
                  </button>
                </div>

                {portalMode === 'offline_only' ? (
                  <div className="neu-inset rounded-xl bg-amber-50/70 px-3 py-2 text-[11px] leading-relaxed text-[#1E293B] dark:bg-[#3A2210]/40 dark:text-[#F5EE9D]">
                    No online login portal required right now — this student will be saved for{' '}
                    <strong>Offline Form</strong> submission. You can add or update portal login details anytime later from the Student Profile.
                  </div>
                ) : (
                  <>
                    {(() => {
                      const selectedUni = universities.find((u) => u.id === selectedUniId);
                      const hasAnyCreds = Boolean(portalUsername || portalPassword || selectedUni?.hasCredentials);
                      if (!selectedUni && !hasAnyCreds) return null;
                      if (!hasAnyCreds && !selectedUni?.notes) return null;
                      return (
                        <div className="rounded-lg bg-emerald-50 px-2.5 py-1.5 text-[11px] text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
                          {hasAnyCreds && (
                            <p className="font-semibold">
                              {uniCredsLoadedForId === selectedUniId && (portalUsername || portalPassword)
                                ? '✓ Auto-filled User ID & Password from University Excel Vault.'
                                : '✓ Master login found in University Excel Vault.'}
                            </p>
                          )}
                          {selectedUni?.notes && (
                            <p className="mt-0.5 whitespace-pre-line">Note: {selectedUni.notes}</p>
                          )}
                        </div>
                      );
                    })()}

                    {uniExtraAccounts.length > 0 && primaryUniCreds && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-[#2E1320] dark:text-[#E3AFC6]">
                          Excel Logins:
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setActiveAccountIdx(0);
                            setPortalUrl(primaryUniCreds.portalUrl);
                            setPortalUsername(primaryUniCreds.username);
                            setPortalPassword(primaryUniCreds.password);
                          }}
                          className={`rounded-lg px-2.5 py-1 text-[10px] font-semibold transition ${
                            activeAccountIdx === 0
                              ? 'bg-[#2563EB] text-white shadow-[2px_2px_6px_rgba(145,160,185,0.45)] dark:bg-[#FF8EB4] dark:text-[#141414]'
                              : 'neu-pill text-[#1E293B] dark:text-white'
                          }`}
                        >
                          Primary
                        </button>
                        {uniExtraAccounts.map((acc, idx) => (
                          <button
                            key={`${acc.label}-${idx}`}
                            type="button"
                            onClick={() => {
                              setActiveAccountIdx(idx + 1);
                              if (acc.portalUrl) setPortalUrl(acc.portalUrl);
                              setPortalUsername(acc.username || '');
                              setPortalPassword(acc.password || '');
                            }}
                            className={`rounded-lg px-2.5 py-1 text-[10px] font-semibold transition ${
                              activeAccountIdx === idx + 1
                                ? 'bg-[#2563EB] text-white shadow-[2px_2px_6px_rgba(145,160,185,0.45)] dark:bg-[#FF8EB4] dark:text-[#141414]'
                                : 'neu-pill text-[#1E293B] dark:text-white'
                            }`}
                          >
                            {acc.label || `Account #${idx + 2}`}
                          </button>
                        ))}
                      </div>
                    )}

                    <input
                      type="url"
                      value={portalUrl}
                      onChange={(e) => setPortalUrl(e.target.value)}
                      placeholder="Portal URL (e.g. https://apply.university.edu.cn/)"
                      className="neu-inset w-full rounded-xl px-3 py-1.5 text-xs"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={portalUsername}
                        onChange={(e) => setPortalUsername(e.target.value)}
                        placeholder="Portal Username"
                        className="neu-inset rounded-xl px-3 py-1.5 text-xs"
                      />
                      <div className="relative">
                        <input
                          type={showPortalPassword ? 'text' : 'password'}
                          value={portalPassword}
                          onChange={(e) => setPortalPassword(e.target.value)}
                          placeholder="Portal Password"
                          className="neu-inset w-full rounded-xl py-1.5 pl-3 pr-8 text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPortalPassword((v) => !v)}
                          aria-label={showPortalPassword ? 'Hide password' : 'Show password'}
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-[#475569] hover:text-[#1E293B] dark:text-[#E3AFC6]"
                        >
                          {showPortalPassword ? (
                            <EyeOff className="h-3.5 w-3.5" />
                          ) : (
                            <Eye className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowSaveModal(false)}
                  className="neu-pill rounded-xl px-4 py-2 text-sm text-[#1E293B] dark:text-[#FFF2F7]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#0B1F3A] px-5 py-2 text-sm font-semibold text-white shadow-[4px_4px_10px_rgba(145,160,185,0.48)] disabled:opacity-60 dark:bg-[#FF8EB4] dark:text-[#141414]"
                >
                  {saving ? 'Saving...' : 'Save Student Portfolio'}
                </button>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

interface NotepadEntryInfo {
  value: string;
  source: string;
  isFallback?: boolean;
  status?: string;
}

function NotepadExtractionBox({
  mode,
  entriesByKey,
  juniorHighDuration,
  selectedKey,
  onSelectKey,
  onCopy,
}: {
  mode: 'scanning' | 'review';
  entriesByKey: Record<string, NotepadEntryInfo>;
  juniorHighDuration?: string;
  selectedKey?: string;
  onSelectKey?: (key: string) => void;
  onCopy: (text: string) => void;
}) {
  const foundCount = NOTEPAD_SPEC_16.filter((s) => Boolean(entriesByKey[s.key]?.value?.trim())).length;
  const parentExtras = PARENT_EXTRA_SPEC.filter((p) => Boolean(entriesByKey[p.key]?.value?.trim()));
  const cleanJuniorDur = (juniorHighDuration || '')
    .trim()
    .replace(/\s+TO\s+/gi, ' to ');

  const buildPlainNotepadText = (includeRefs: boolean) => {
    if (!includeRefs) {
      return formatScanCopyText({
        valuesByKey: Object.fromEntries(
          Object.entries(entriesByKey).map(([k, v]) => [k, v.value])
        ),
        juniorHighDuration: cleanJuniorDur,
      });
    }
    const lines = NOTEPAD_SPEC_16.map((s) => {
      const entry = entriesByKey[s.key];
      const rawVal = entry?.value?.trim() || '';
      const val = rawVal || (s.key === 'subjectMajor' ? '' : 'ERROR / MISSING');
      return entry?.source ? `${s.label}: ${val}   [Ref: ${entry.source}]` : `${s.label}: ${val}`;
    });
    if (cleanJuniorDur) {
      lines.push(`Junior High Duration: ${cleanJuniorDur}   [Ref: Scholaro Matched]`);
    }
    if (parentExtras.length > 0) {
      lines.push('');
      for (const p of parentExtras) {
        const entry = entriesByKey[p.key];
        const val = entry?.value?.trim();
        if (!val) continue;
        lines.push(
          entry?.source
            ? `${p.label}: ${val}   [Ref: ${entry.source}]`
            : `${p.label}: ${val}`
        );
      }
    }
    return lines.join('\n');
  };

  return (
    <div className="neu-card overflow-hidden rounded-2xl">
      {/* Notepad Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-300/60 px-4 py-3 dark:border-white/10">
        <div className="flex items-center gap-2">
          <ScanLine className="h-4 w-4 text-[#2563EB] dark:text-[#EFE94E]" />
          <span className="text-sm font-semibold text-[#1E293B] dark:text-[#FFF0F6]">
            Notepad Output (1–16)
          </span>
          <span className="font-mono-tabular rounded-md bg-[#0B1F3A]/10 px-2 py-0.5 text-[11px] font-semibold text-[#1E293B] dark:bg-white/10 dark:text-[#EFE94E]">
            {foundCount}/16
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onCopy(buildPlainNotepadText(false))}
            className="neu-pill inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-[11px] font-semibold text-[#1E293B] dark:text-[#EFE94E]"
          >
            <Copy className="h-3 w-3" />
            Copy Data
          </button>
          <button
            type="button"
            onClick={() => onCopy(buildPlainNotepadText(true))}
            className="neu-pill inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-[11px] font-medium text-[#475569] hover:text-[#1E293B] dark:text-[#E3AFC6]"
          >
            Copy w/ Ref
          </button>
        </div>
      </div>

      {/* Column Labels */}
      <div className="flex items-center justify-between border-b border-slate-300/60 px-4 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#475569] dark:border-white/10 dark:text-[#E3AFC6]">
        <span>Extracted Info (Notepad Format)</span>
        <span>Source Doc Reference</span>
      </div>

      {/* 1-16 Notepad Sheet */}
      <div className="divide-y divide-[#0B1F3A]/6 bg-[#FFFEFA] font-mono-tabular text-[12.5px] dark:divide-white/5 dark:bg-[#190C14]">
        {NOTEPAD_SPEC_16.map((spec) => {
          const entry = entriesByKey[spec.key];
          const val = entry?.value?.trim() || '';
          const src = entry?.source?.trim() || '';
          const isOptionalBlank = mode === 'review' && !val && spec.key === 'subjectMajor';
          const isError = mode === 'review' && !val && spec.key !== 'subjectMajor';
          const isSelected = Boolean(onSelectKey && selectedKey === spec.key);

          return (
            <div
              key={spec.key}
              onClick={onSelectKey ? () => onSelectKey(spec.key) : undefined}
              title={`${spec.num}. ${spec.label}`}
              className={`flex items-start justify-between gap-3 px-4 py-2 transition ${
                onSelectKey ? 'cursor-pointer hover:bg-[#F5EE9D]/80' : ''
              } ${isSelected ? 'bg-[#F5EE9D]' : ''}`}
            >
              <div className="min-w-0 flex-1 break-words leading-snug">
                <span className="mr-1.5 font-bold text-[#8F1245] dark:text-[#EFE94E]">
                  {spec.num}.
                </span>
                {val ? (
                  <span className="select-all font-medium text-[#141414] dark:text-[#FFF0F6]">
                    {val}
                  </span>
                ) : isOptionalBlank ? (
                  <span className="font-sans text-[11px] text-[#2E1320]/45 dark:text-[#E3AFC6]/45">
                    —
                  </span>
                ) : isError ? (
                  <span className="font-semibold text-red-600 dark:text-red-400">
                    {entry?.status === 'CONFLICT' ? 'CONFLICT — SELECT BELOW' : 'ERROR / MISSING'}
                  </span>
                ) : (
                  <span className="font-sans text-[11px] italic text-[#2E1320]/60 dark:text-[#E3AFC6]/50">
                    Scanning {spec.label}...
                  </span>
                )}
              </div>

              {/* Right Side Source Document Reference */}
              <div className="shrink-0 pt-0.5 text-right font-sans">
                {src ? (
                  <span
                    className={`inline-flex max-w-[190px] items-center gap-1 truncate rounded px-2 py-0.5 text-[11px] font-medium ${
                      entry?.isFallback
                        ? 'bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-200'
                        : 'bg-[#0B1F3A]/8 text-[#141414] dark:bg-white/10 dark:text-[#EFE94E]'
                    }`}
                    title={`Taken from: ${src}`}
                  >
                    {entry?.isFallback ? 'Fallback: ' : 'Ref: '}
                    {src}
                  </span>
                ) : (
                  <span className="text-[11px] text-[#2E1320]/45 dark:text-[#E3AFC6]/35">
                    —
                  </span>
                )}
              </div>
            </div>
          );
        })}

        {/* Junior High Duration row (automatically matched via Scholaro when Senior High) */}
        {cleanJuniorDur && (
          <div className="flex items-start justify-between gap-3 bg-white px-4 py-2 dark:bg-[#200E18]/20">
            <div className="min-w-0 flex-1 break-words leading-snug">
              <span className="mr-1.5 font-sans text-[11px] font-semibold text-[#8F1245] dark:text-[#EFE94E]">
                Junior High:
              </span>
              <span className="select-all font-medium text-[#141414] dark:text-[#FFF0F6]">
                {cleanJuniorDur}
              </span>
            </div>
            <div className="shrink-0 pt-0.5 text-right font-sans">
              <span className="inline-flex items-center rounded bg-[#EFE94E] px-2 py-0.5 text-[11px] font-medium text-[#141414] dark:text-[#F5EE9D]">
                Scholaro Matched
              </span>
            </div>
          </div>
        )}

        {/* Optional Parent DOB & NID/Passport Numbers if present */}
        {parentExtras.length > 0 && (
          <div className="border-t border-slate-300/60 bg-white/80 px-4 py-2 dark:border-white/10 dark:bg-[#200E18]/30">
            <p className="mb-1 font-sans text-[10px] font-semibold uppercase tracking-wider text-[#8F1245] dark:text-[#EFE94E]">
              Parent NID / Passport Details
            </p>
            <div className="space-y-1">
              {parentExtras.map((p) => {
                const entry = entriesByKey[p.key];
                return (
                  <div
                    key={p.key}
                    onClick={onSelectKey ? () => onSelectKey(p.key) : undefined}
                    className={`flex items-center justify-between gap-3 text-[12px] ${
                      onSelectKey ? 'cursor-pointer hover:underline' : ''
                    }`}
                  >
                    <span className="min-w-0 truncate text-[#141414] dark:text-[#FFF0F6]">
                      <span className="font-semibold text-[#2E1320] dark:text-[#E3AFC6]">
                        {p.label}:{' '}
                      </span>
                      <span className="select-all font-medium">{entry.value}</span>
                    </span>
                    {entry.source && (
                      <span className="shrink-0 rounded bg-[#0B1F3A]/8 px-2 py-0.5 font-sans text-[10.5px] font-medium text-[#141414] dark:bg-white/10 dark:text-[#EFE94E]">
                        Ref: {entry.source}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

