import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  AlertTriangle,
  ArrowRight,
  Award,
  CalendarClock,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  FileText,
  GitCompare,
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
import {
  classifyDocumentFromFilename,
  formatScanCopyText,
  pickBestStudentPhotoDoc,
} from '../utils/docClassifier';
import {
  evaluateDocumentValidity,
  getTodayIsoDate,
  normalizeCscaScoreReportRecord,
  normalizeEnglishProficiencyRecord,
} from '../utils/docValidity';
import { optimizeDocumentFile } from '../utils/imageOptimizer';
import {
  type CscaScoreReportRecord,
  type DocumentType,
  type DocumentValidityRecord,
  type EnglishProficiencyRecord,
  type EnglishTestType,
  type MajorItem,
  type ResolvedField,
  type ResolvedFieldsMap,
  type ScanJobResult,
  type ScanSSEEvent,
  type UniversityDefaultCredentials,
  type UniversityItem,
} from '../types/crm';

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

const GROUP_META: Array<{
  id: 'passport' | 'contact' | 'parents' | 'education';
  title: string;
  subtitle: string;
}> = [
  { id: 'passport', title: 'Passport Identity (Fields 1–8)', subtitle: 'Cross-validated visual zone & TD3 MRZ' },
  { id: 'contact', title: 'Contact Details (Fields 9–11)', subtitle: 'Application form contact & uppercase address' },
  { id: 'parents', title: 'Parents Information (Fields 12–13)', subtitle: 'Priority: Parent NID/Passport → Application Form → Supporting Docs' },
  { id: 'education', title: 'Education & Scholaro Duration (Fields 14–16)', subtitle: 'Transcript / Certificate + Scholaro country duration lookup' },
];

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
  const [activePassMessage, setActivePassMessage] = useState('Preparing parallel extraction...');
  const [fileStatuses, setFileStatuses] = useState<Record<string, FileScanStatus>>({});
  const [liveFindings, setLiveFindings] = useState<
    Array<{ key: string; label: string; value: string; source: string; isFallback: boolean }>
  >([]);

  // Review state
  const [scanResult, setScanResult] = useState<ScanJobResult | null>(null);
  const [editedFields, setEditedFields] = useState<ResolvedFieldsMap>({});
  const [editedValidityAlerts, setEditedValidityAlerts] = useState<DocumentValidityRecord[]>([]);
  const [editedEnglishProficiency, setEditedEnglishProficiency] =
    useState<EnglishProficiencyRecord | null>(null);
  const [editedCscaScoreReport, setEditedCscaScoreReport] =
    useState<CscaScoreReportRecord | null>(null);
  const [selectedFieldKey, setSelectedFieldKey] = useState<string>('passportNumber');
  const [activePreviewDocName, setActivePreviewDocName] = useState<string>('');
  const [previewBlobUrl, setPreviewBlobUrl] = useState<string>('');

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

  // Elapsed timer during scanning (no countdown / artificial time cap)
  useEffect(() => {
    if (step !== 'scanning') return;
    setElapsedSec(0);
    const timer = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [step]);

  // Load universities & majors for Save Modal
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
  }, [showSaveModal, apiFetch]);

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

  // Load preview blob URL for selected source document in Review panel
  useEffect(() => {
    if (step !== 'review' || !scanResult) return;
    const doc =
      scanResult.documents.find((d) => d.fileName === activePreviewDocName) ||
      scanResult.documents[0];
    if (!doc) return;

    // Prefer local pending object URL if available (instant zero network latency)
    const docBase = doc.fileName.replace(/\.[^.]+$/, '');
    const localMatch = pendingFiles.find(
      (p) =>
        p.isImage &&
        Boolean(p.previewUrl) &&
        (p.file.name === doc.fileName || p.file.name.replace(/\.[^.]+$/, '') === docBase)
    );
    if (localMatch) {
      setPreviewBlobUrl(localMatch.previewUrl);
      return;
    }

    let revoked = false;
    let objectUrl = '';
    const headers: HeadersInit = idToken ? { Authorization: `Bearer ${idToken}` } : {};
    fetch(doc.previewUrl, { headers })
      .then((r) => r.blob())
      .then((blob) => {
        if (revoked) return;
        objectUrl = URL.createObjectURL(blob);
        setPreviewBlobUrl(objectUrl);
      })
      .catch(() => {});

    return () => {
      revoked = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [step, scanResult, activePreviewDocName, idToken, pendingFiles]);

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
    setStep('scanning');
    setLiveFindings([]);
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

      // Upload with automatic 1-time transient network retry
      let startResp: { jobId: string };
      try {
        startResp = await apiFetch<{ jobId: string }>('/api/scan', {
          method: 'POST',
          body: buildFormData(),
        });
      } catch (uploadErr) {
        const msg = uploadErr instanceof Error ? uploadErr.message : '';
        const looksTransient =
          msg === 'Failed to fetch' ||
          msg.includes('NetworkError') ||
          msg.includes('Unexpected response') ||
          msg.includes('(502)') ||
          msg.includes('(503)') ||
          msg.includes('(504)');
        if (!looksTransient || scanRunIdRef.current !== runId) {
          throw uploadErr;
        }
        setActivePassMessage('Re-establishing upload connection...');
        await new Promise((r) => setTimeout(r, 900));
        startResp = await apiFetch<{ jobId: string }>('/api/scan', {
          method: 'POST',
          body: buildFormData(),
        });
      }

      if (scanRunIdRef.current !== runId) return;

      setActivePassMessage('Parallel AI vision scan running...');
      setFileStatuses((prev) => {
        const next: Record<string, FileScanStatus> = {};
        for (const [k, v] of Object.entries(prev)) {
          next[k] = { ...v, progress: Math.max(v.progress, 38), stage: 'AI vision scan running...' };
        }
        return next;
      });

      let settled = false;
      let consecutivePollErrors = 0;

      const completeJob = (result: ScanJobResult) => {
        if (settled || scanRunIdRef.current !== runId) return;
        settled = true;
        stopActiveScanChannels();
        setScanResult(result);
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
        setActivePreviewDocName(result.documents[0]?.fileName || '');
        setStep('review');
        onNotify(
          `Extraction completed in ${(result.elapsedMs / 1000).toFixed(1)}s`,
          'success'
        );
      };

      const failJob = (errMsg: string) => {
        if (settled || scanRunIdRef.current !== runId) return;
        settled = true;
        stopActiveScanChannels();
        setScanError(errMsg);
        onNotify(errMsg, 'error');
        setStep('upload');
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
            result?: ScanJobResult;
            error?: string;
          }>(`/api/scan/${encodeURIComponent(startResp.jobId)}`);

          if (settled || scanRunIdRef.current !== runId) return;
          consecutivePollErrors = 0;

          if (poll.activePassMessage) {
            setActivePassMessage(poll.activePassMessage);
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
            failJob(poll.error || 'Document scan failed.');
          }
        } catch (err) {
          if (settled || scanRunIdRef.current !== runId) return;
          const msg = err instanceof Error ? err.message : '';
          if (msg.includes('Scan job not found')) {
            failJob('Server restarted while scanning — please click Scan again.');
            return;
          }
          consecutivePollErrors += 1;
          // Only fail if polling fails 12 consecutive times (~24 seconds of outage)
          if (consecutivePollErrors >= 12) {
            failJob('Connection to scan server was lost. Please retry the scan.');
          }
        }
      };

      // Fast resilient background poller alongside SSE so results & Save Portfolio appear immediately
      pollTimerRef.current = window.setInterval(() => {
        void pollJobStatus();
      }, 800);

      // Subscribe via SSE with a fresh Firebase token for instant streaming updates
      const freshToken = (await getFreshToken()) || idToken || '';
      if (settled || scanRunIdRef.current !== runId) return;

      const streamUrl = `/api/scan/${encodeURIComponent(startResp.jobId)}/stream?token=${encodeURIComponent(
        freshToken
      )}`;
      const es = new EventSource(streamUrl);
      eventSourceRef.current = es;

      es.onmessage = (msg) => {
        if (settled || scanRunIdRef.current !== runId) return;
        try {
          const evt = JSON.parse(msg.data) as ScanSSEEvent;
          if (evt.type === 'pass_started' && evt.message) {
            setActivePassMessage(evt.message);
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
            failJob(evt.error || 'Document scan failed.');
          }
        } catch {
          // Ignore keepalive / malformed lines
        }
      };

      es.onerror = () => {
        // Close SSE silently; background poller continues seamlessly without interrupting the scan
        es.close();
        if (eventSourceRef.current === es) {
          eventSourceRef.current = null;
        }
        void pollJobStatus();
      };
    } catch (err) {
      if (scanRunIdRef.current !== runId) return;
      stopActiveScanChannels();
      const errMsg = err instanceof Error ? err.message : 'Unable to start scan.';
      setScanError(errMsg);
      onNotify(errMsg, 'error');
      setStep('upload');
    }
  }

  function updateFieldValue(key: string, nextValue: string) {
    setEditedFields((prev) => {
      const existing = prev[key];
      if (!existing) return prev;
      return {
        ...prev,
        [key]: {
          ...existing,
          value: nextValue,
          status: nextValue.trim() ? 'OK' : 'ERROR',
          reason: nextValue.trim() ? undefined : existing.reason || 'Manually cleared',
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

  function updateEnglishField<K extends keyof EnglishProficiencyRecord>(
    key: K,
    value: EnglishProficiencyRecord[K]
  ) {
    setEditedEnglishProficiency((prev) => (prev ? { ...prev, [key]: value } : prev));
  }

  function updateEnglishSubscore(
    key: keyof EnglishProficiencyRecord['subscores'],
    value: string
  ) {
    setEditedEnglishProficiency((prev) =>
      prev
        ? {
            ...prev,
            subscores: {
              ...prev.subscores,
              [key]: value,
            },
          }
        : prev
    );
  }

  function updateCscaField<K extends keyof CscaScoreReportRecord>(
    key: K,
    value: CscaScoreReportRecord[K]
  ) {
    setEditedCscaScoreReport((prev) => (prev ? { ...prev, [key]: value } : prev));
  }

  function updateCscaSubjectRow(
    idx: number,
    key: 'subject' | 'language' | 'score',
    value: string
  ) {
    setEditedCscaScoreReport((prev) =>
      prev
        ? {
            ...prev,
            subjects: prev.subjects.map((row, i) =>
              i === idx ? { ...row, [key]: value } : row
            ),
          }
        : prev
    );
  }

  function addCscaSubjectRow() {
    setEditedCscaScoreReport((prev) =>
      prev
        ? {
            ...prev,
            subjects: [...prev.subjects, { subject: '', language: '', score: '' }],
          }
        : prev
    );
  }

  function removeCscaSubjectRow(idx: number) {
    setEditedCscaScoreReport((prev) =>
      prev
        ? {
            ...prev,
            subjects: prev.subjects.filter((_, i) => i !== idx),
          }
        : prev
    );
  }

  function selectFieldForPreview(field: ResolvedField) {
    setSelectedFieldKey(field.key);
    if (field.source_document) {
      const firstDoc = field.source_document.split(',')[0].trim();
      if (firstDoc) setActivePreviewDocName(firstDoc);
    }
  }

  // Attention fields (ERROR and CONFLICT sorted first!)
  const attentionFields = useMemo(() => {
    return Object.values(editedFields).filter(
      (f) => f.status === 'ERROR' || f.status === 'CONFLICT'
    );
  }, [editedFields]);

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

  async function handleSavePortfolio(e: React.FormEvent) {
    e.preventDefault();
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
            educationHistory: [
              {
                ...baseProfile.educationHistory[0],
                universityName:
                  editedFields.institutionName?.value ||
                  baseProfile.educationHistory[0]?.universityName ||
                  '',
                studyDuration:
                  (editedFields.duration?.value ||
                    baseProfile.educationHistory[0]?.studyDuration ||
                    '').toUpperCase(),
                major:
                  editedFields.subjectMajor?.value ||
                  baseProfile.educationHistory[0]?.major ||
                  '',
                educationStatus:
                  baseProfile.educationHistory[0]?.educationStatus || 'SENIOR HIGH',
                diplomaReceived:
                  baseProfile.educationHistory[0]?.diplomaReceived ||
                  ((baseProfile.educationHistory[0]?.educationStatus || 'SENIOR HIGH') === 'SENIOR HIGH'
                    ? 'HIGH SCHOOL DIPLOMA'
                    : ''),
              },
              {
                ...(baseProfile.educationHistory[1] || {
                  universityName: '',
                  studyDuration: '',
                  major: '',
                  educationStatus: 'JUNIOR HIGH',
                }),
                diplomaReceived:
                  baseProfile.educationHistory[1]?.diplomaReceived ||
                  (baseProfile.educationHistory[1]?.universityName
                    ? 'JUNIOR HIGH DIPLOMA'
                    : ''),
              },
            ],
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
      };

      const saved = await apiFetch<{ studentId: number }>('/api/students', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      onNotify(
        portalMode === 'offline_only'
          ? 'Student portfolio saved (Offline Form Only — you can add portal credentials anytime later)!'
          : 'Student portfolio & encrypted portal credentials saved!',
        'success'
      );
      setShowSaveModal(false);
      onSavedStudent(saved.studentId);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save portfolio.', 'error');
    } finally {
      setSaving(false);
    }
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

  const activeField = editedFields[selectedFieldKey];
  const activePreviewDoc = scanResult?.documents.find(
    (d) => d.fileName === activePreviewDocName
  );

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
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#C9A24B]">
              Parallel Multimodal OCR + Field Resolution
            </p>
            <h1 className="font-serif-display text-2xl font-bold text-[#0B1F3A] dark:text-[#FAF7F0]">
              Scan File — Student Document Intake
            </h1>
            <p className="text-sm text-[#526075] dark:text-[#9CB0C9]">
              Drop Passport, Application Form, Parents&apos; NIDs, and Transcripts together. Results and Save Portfolio appear immediately as extraction finishes.
            </p>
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
          className={`flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed p-12 text-center transition ${
            dragActive
              ? 'border-[#C9A24B] bg-[#C9A24B]/10'
              : 'border-[#0B1F3A]/20 bg-white/85 hover:border-[#C9A24B] dark:border-white/20 dark:bg-[#0E223D]/80'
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
          <div className="rounded-2xl bg-[#0B1F3A] p-4 text-[#C9A24B] shadow">
            <UploadCloud className="h-8 w-8" />
          </div>
          <h2 className="font-serif-display mt-4 text-xl font-semibold text-[#0B1F3A] dark:text-[#FAF7F0]">
            Drag &amp; Drop Student File Bundle
          </h2>
          <p className="mt-1 text-sm text-[#526075] dark:text-[#9CB0C9]">
            Supports PDF, JPG/JPEG, PNG, DOC, DOCX, and TXT (renamed email file, up to 20 MB per file)
          </p>
          <span className="mt-4 rounded-lg border border-[#0B1F3A]/15 bg-[#FAF7F0] px-4 py-1.5 text-xs font-semibold text-[#0B1F3A] dark:border-white/15 dark:bg-[#071324] dark:text-[#D4AF5A]">
            Browse Files
          </span>
        </div>

        {/* Staged Files List with Document-Type Override */}
        {pendingFiles.length > 0 && (
          <div className="space-y-3 rounded-2xl border border-[#0B1F3A]/10 bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#0E223D]">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#0B1F3A] dark:text-[#FAF7F0]">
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
                  className="flex items-center justify-between gap-3 rounded-xl border border-[#0B1F3A]/10 bg-[#FAF7F0]/60 p-3 dark:border-white/10 dark:bg-[#071324]/80"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    {item.isImage && item.previewUrl ? (
                      <img
                        src={item.previewUrl}
                        alt={item.file.name}
                        className="h-12 w-12 shrink-0 rounded-lg object-cover border border-[#0B1F3A]/10"
                      />
                    ) : (
                      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-[#0B1F3A] text-[#C9A24B]">
                        <FileText className="h-5 w-5" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-[#0B1F3A] dark:text-[#FAF7F0]">
                        {item.file.name}
                      </p>
                      <p className="font-mono-tabular text-xs text-[#526075] dark:text-[#9CB0C9]">
                        {(item.file.size / 1024).toFixed(0)} KB
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="rounded-lg border border-[#C9A24B]/40 bg-[#FAF7F0] px-2.5 py-1 text-xs font-semibold text-[#0B1F3A] dark:border-[#C9A24B]/30 dark:bg-[#0E223D] dark:text-[#D4AF5A]">
                      {item.documentType === 'Auto-detect' ? 'AI Auto-detect' : item.documentType}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setPendingFiles((prev) => prev.filter((p) => p.id !== item.id))
                      }
                      aria-label={`Remove ${item.file.name}`}
                      className="rounded-lg p-1.5 text-[#526075] hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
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
              className="inline-flex items-center gap-2.5 rounded-xl bg-[#0B1F3A] px-7 py-3.5 text-sm font-semibold text-[#FAF7F0] shadow-lg transition hover:bg-[#16345d] dark:bg-[#C9A24B] dark:text-[#0B1F3A]"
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
        <div className="flex flex-col justify-between gap-4 rounded-2xl border border-[#C9A24B]/40 bg-[#0B1F3A] px-5 py-4 text-[#FAF7F0] shadow-md sm:flex-row sm:items-center">
          <div className="flex min-w-0 items-center gap-4">
            <div className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-[#C9A24B]/40 bg-[#122C52] text-[#C9A24B]">
              <ScanLine className="h-6 w-6 animate-pulse" />
              <span className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-emerald-400 ring-2 ring-[#0B1F3A]" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#C9A24B]">
                  Instant Parallel Extraction
                </p>
                <span className="font-mono-tabular rounded border border-white/15 bg-white/10 px-2 py-0.5 text-[10px] font-semibold text-slate-200">
                  {doneCount}/{totalCount} Files
                </span>
                <span className="font-mono-tabular rounded border border-[#C9A24B]/35 bg-[#C9A24B]/15 px-2 py-0.5 text-[10px] font-semibold text-[#F3D283]">
                  {capturedFieldsCount} Fields Live
                </span>
              </div>
              <h2 className="font-serif-display truncate text-lg font-bold sm:text-xl">
                {activePassMessage}
              </h2>
              <p className="mt-0.5 text-xs text-slate-300">
                Elapsed: <span className="font-mono-tabular">{elapsedSec}s</span> · Save Portfolio unlocks immediately once extraction completes
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-3">
            <button
              type="button"
              onClick={() => {
                scanRunIdRef.current += 1;
                stopActiveScanChannels();
                setStep('upload');
              }}
              className="rounded-lg border border-white/25 px-3.5 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-white/10"
            >
              Cancel
            </button>
            <Loader2 className="h-6 w-6 animate-spin text-[#C9A24B]" />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Compact Unique Document Scanner Dock */}
          <div className="lg:col-span-7">
            <div className="rounded-2xl border border-[#0B1F3A]/10 bg-white p-4 shadow-xs dark:border-white/10 dark:bg-[#0E223D]">
              <div className="mb-3.5 flex items-center justify-between gap-3 border-b border-[#0B1F3A]/10 pb-3 dark:border-white/10">
                <div>
                  <h3 className="text-sm font-bold text-[#0B1F3A] dark:text-[#FAF7F0]">
                    Document Intake Matrix ({doneCount}/{totalCount} Ready)
                  </h3>
                  <p className="text-[11px] text-[#526075] dark:text-[#9CB0C9]">
                    All files scan simultaneously in one compact console
                  </p>
                </div>
                <span className="font-mono-tabular rounded-lg bg-[#0B1F3A] px-2.5 py-1 text-xs font-bold text-[#FAF7F0] dark:bg-[#C9A24B] dark:text-[#0B1F3A]">
                  {overallPct}%
                </span>
              </div>

              {/* Overall Scan Progress Bar */}
              <div className="mb-4 h-1.5 w-full overflow-hidden rounded-full bg-[#0B1F3A]/10 dark:bg-white/10">
                <motion.div
                  initial={false}
                  animate={{ width: `${overallPct}%` }}
                  transition={{ duration: 0.35 }}
                  className={`h-full rounded-full ${
                    overallPct >= 100 ? 'bg-emerald-500' : 'bg-[#C9A24B]'
                  }`}
                />
              </div>

              {/* Compact 3-Column Horizontal Micro-Tiles (Fits cleanly above the fold) */}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                {fileList.map((fs) => {
                  const done = fs.progress >= 100;
                  const shortStage = done
                    ? fs.detectedType || 'Extracted'
                    : fs.stage;
                  return (
                    <div
                      key={fs.fileName}
                      className={`group relative overflow-hidden rounded-xl border p-2.5 transition ${
                        done
                          ? 'border-emerald-300/80 bg-emerald-50/45 dark:border-emerald-500/35 dark:bg-emerald-950/20'
                          : 'border-[#0B1F3A]/10 bg-[#FAF7F0]/60 dark:border-white/10 dark:bg-[#071324]/70'
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <div className="relative h-10 w-10 shrink-0 overflow-hidden rounded-lg border border-[#0B1F3A]/10 bg-[#0B1F3A] dark:border-white/15">
                          {fs.isImage && fs.previewUrl ? (
                            <img
                              src={fs.previewUrl}
                              alt={fs.fileName}
                              className="h-full w-full object-cover opacity-90"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-[#C9A24B]">
                              <FileText className="h-4 w-4" />
                            </div>
                          )}
                          {!done && (
                            <div className="animate-scan-sweep pointer-events-none absolute inset-x-0 top-0 h-4 bg-gradient-to-b from-transparent via-[#C9A24B]/80 to-transparent" />
                          )}
                          {done && (
                            <span className="absolute bottom-0.5 right-0.5 rounded-full bg-emerald-600 p-0.5 text-white shadow">
                              <Check className="h-2.5 w-2.5" />
                            </span>
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1.5">
                            <p
                              title={fs.fileName}
                              className="truncate text-xs font-semibold text-[#0B1F3A] dark:text-[#FAF7F0]"
                            >
                              {fs.fileName}
                            </p>
                            <span
                              className={`font-mono-tabular shrink-0 text-[10px] font-bold ${
                                done
                                  ? 'text-emerald-700 dark:text-emerald-300'
                                  : 'text-[#9A7422] dark:text-[#C9A24B]'
                              }`}
                            >
                              {fs.progress}%
                            </span>
                          </div>
                          <p className="mt-0.5 truncate text-[10px] font-medium text-[#526075] dark:text-[#9CB0C9]">
                            {shortStage}
                          </p>
                          <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-[#0B1F3A]/10 dark:bg-white/10">
                            <motion.div
                              initial={false}
                              animate={{ width: `${Math.min(100, Math.max(0, fs.progress))}%` }}
                              transition={{ duration: 0.3 }}
                              className={`h-full rounded-full ${
                                done ? 'bg-emerald-500' : 'bg-[#C9A24B]'
                              }`}
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Live Notepad (1–16) + Right-Side Source Reference Panel */}
          <div className="lg:col-span-5">
            <NotepadExtractionBox
              mode="scanning"
              entriesByKey={Object.fromEntries(
                liveFindings.map((f) => [
                  f.key,
                  {
                    value: f.value,
                    source: f.source,
                    isFallback: f.isFallback,
                  },
                ])
              )}
              onCopy={(text) => {
                void navigator.clipboard?.writeText(text);
                onNotify('Copied Notepad 1–16 list to clipboard', 'success');
              }}
            />
          </div>
        </div>
      </motion.div>
    );
  }

  // --- STEP 3: REVIEW EXTRACTED DATA + SIDE PREVIEW + SAVE MODAL ---
  return (
    <div className="space-y-6">
      {/* Review Top Bar */}
      <div className="flex flex-col justify-between gap-4 rounded-2xl border border-[#0B1F3A]/10 bg-white p-5 shadow-xs md:flex-row md:items-center dark:border-white/10 dark:bg-[#0E223D]">
        <div className="flex items-center gap-4">
          {(() => {
            const photoDoc = pickBestStudentPhotoDoc(scanResult?.documents || []);
            if (!photoDoc) return null;
            return (
              <div className="relative h-16 w-14 shrink-0 overflow-hidden rounded-xl border-2 border-[#C9A24B] bg-[#FAF7F0] shadow-xs dark:bg-[#071324]">
                <img
                  src={`${photoDoc.previewUrl}${idToken ? `&token=${encodeURIComponent(idToken)}` : ''}`}
                  alt="Scanned Profile Photo"
                  className="h-full w-full object-cover"
                />
              </div>
            );
          })()}
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#C9A24B]">
              <CheckCircle2 className="h-4 w-4" />
              Scan Completed in {((scanResult?.elapsedMs || 0) / 1000).toFixed(1)}s
            </div>
            <h1 className="font-serif-display mt-1 text-2xl font-bold text-[#0B1F3A] dark:text-[#FAF7F0]">
              Review Extracted Data
            </h1>
            <p className="text-xs text-[#526075] dark:text-[#9CB0C9]">
              Click any field to inspect its source document on the right. Resolve any red errors or conflicts before saving.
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
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#C9A24B]/60 bg-[#FAF7F0] px-3.5 py-2.5 text-sm font-semibold text-[#0B1F3A] hover:bg-[#C9A24B]/20 dark:bg-[#071324] dark:text-[#D4AF5A]"
          >
            <Copy className="h-4 w-4" />
            Copy Data
          </button>
          <button
            type="button"
            onClick={() => setStep('upload')}
            className="rounded-lg border border-[#0B1F3A]/15 px-4 py-2.5 text-sm font-medium text-[#0B1F3A] hover:bg-[#FAF7F0] dark:border-white/15 dark:text-white dark:hover:bg-white/10"
          >
            Re-Upload Files
          </button>
          <button
            type="button"
            onClick={() => setShowSaveModal(true)}
            className="inline-flex items-center gap-2 rounded-lg bg-[#0B1F3A] px-5 py-2.5 text-sm font-semibold text-[#FAF7F0] shadow transition hover:bg-[#16345d] dark:bg-[#C9A24B] dark:text-[#0B1F3A]"
          >
            <Save className="h-4 w-4" />
            Save Portfolio
          </button>
        </div>
      </div>

      {/* Scholaro Lookup Banner */}
      {scanResult?.scholaroInfo && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#C9A24B]/40 bg-[#FAF7F0] px-4 py-3 text-xs dark:border-[#C9A24B]/30 dark:bg-[#0E223D]">
          <div className="flex items-center gap-2 text-[#0B1F3A] dark:text-[#FAF7F0]">
            <GraduationCap className="h-4 w-4 text-[#C9A24B]" />
            <span>
              <strong>Scholaro Duration Engine:</strong> {scanResult.scholaroInfo.note}
            </span>
          </div>
          <a
            href={scanResult.scholaroInfo.sourceUrl || 'https://www.scholaro.com/'}
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold text-[#9A7422] underline dark:text-[#D4AF5A]"
          >
            scholaro.com reference
          </a>
        </div>
      )}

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
                <p className="text-xs text-[#526075] dark:text-[#9CB0C9]">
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
                  className={`rounded-xl border bg-white p-3.5 dark:bg-[#071324] ${
                    isDanger
                      ? 'border-red-300 dark:border-red-500/40'
                      : isWarn
                      ? 'border-amber-300 dark:border-amber-500/40'
                      : 'border-emerald-300 dark:border-emerald-500/35'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[#0B1F3A] dark:text-[#FAF7F0]">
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

                  <p className="mt-1.5 text-xs font-medium text-[#0B1F3A] dark:text-[#FAF7F0]">
                    {alert.summaryText}
                  </p>

                  {alert.fileName && (
                    <button
                      type="button"
                      onClick={() => setActivePreviewDocName(alert.fileName)}
                      className="mt-1 text-[11px] font-semibold text-[#9A7422] underline hover:text-[#0B1F3A] dark:text-[#D4AF5A]"
                    >
                      Inspect scan: {alert.fileName}
                    </button>
                  )}

                  <div className="mt-2.5 grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] font-semibold uppercase tracking-wider text-[#526075] dark:text-[#9CB0C9]">
                        Exam / Issue Date
                      </label>
                      <input
                        type="text"
                        value={alert.issueDate}
                        placeholder="YYYY-MM-DD"
                        onChange={(e) => updateValidityDateField(idx, 'issueDate', e.target.value)}
                        className="font-mono-tabular mt-1 w-full rounded-lg border border-[#0B1F3A]/15 bg-[#FAF7F0]/50 px-2.5 py-1 text-xs text-[#0B1F3A] dark:border-white/15 dark:bg-[#0E223D] dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold uppercase tracking-wider text-[#526075] dark:text-[#9CB0C9]">
                        Valid Until / Expiry
                      </label>
                      <input
                        type="text"
                        value={alert.expiryDate}
                        placeholder="YYYY-MM-DD"
                        onChange={(e) => updateValidityDateField(idx, 'expiryDate', e.target.value)}
                        className="font-mono-tabular mt-1 w-full rounded-lg border border-[#0B1F3A]/15 bg-[#FAF7F0]/50 px-2.5 py-1 text-xs text-[#0B1F3A] dark:border-white/15 dark:bg-[#0E223D] dark:text-white"
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Notepad 1–16 + Right-Side Source Reference Sheet */}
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
        onSelectKey={(key) => {
          const field = editedFields[key];
          if (field) selectFieldForPreview(field);
        }}
        onCopy={(text) => {
          void navigator.clipboard?.writeText(text);
          onNotify('Copied clean extracted data to clipboard', 'success');
        }}
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Grouped Editable Cards (ERROR & CONFLICT sorted first!) */}
        <div className="space-y-6 lg:col-span-7">
          {attentionFields.length > 0 && (
            <div className="rounded-2xl border-2 border-red-300 bg-red-50/80 p-5 dark:border-red-500/40 dark:bg-red-950/25">
              <div className="flex items-center gap-2 text-sm font-bold text-red-800 dark:text-red-300">
                <ShieldAlert className="h-4 w-4" />
                Action Required: {attentionFields.length} Unresolved / Conflicting Field
                {attentionFields.length > 1 ? 's' : ''}
              </div>
              <div className="mt-3 space-y-3">
                {attentionFields.map((field) => (
                  <FieldReviewRow
                    key={`attn-${field.key}`}
                    field={field}
                    isSelected={selectedFieldKey === field.key}
                    onSelect={() => selectFieldForPreview(field)}
                    onChange={(val) => updateFieldValue(field.key, val)}
                  />
                ))}
              </div>
            </div>
          )}

          {GROUP_META.map((group) => {
            const groupFields = Object.values(editedFields).filter(
              (f) => f.group === group.id
            );
            return (
              <div
                key={group.id}
                className="rounded-2xl border border-[#0B1F3A]/10 bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#0E223D]"
              >
                <h2 className="font-serif-display text-lg font-bold text-[#0B1F3A] dark:text-[#FAF7F0]">
                  {group.title}
                </h2>
                <p className="mb-4 text-xs text-[#526075] dark:text-[#9CB0C9]">
                  {group.subtitle}
                </p>
                <div className="space-y-3">
                  {groupFields.map((field) => (
                    <FieldReviewRow
                      key={field.key}
                      field={field}
                      isSelected={selectedFieldKey === field.key}
                      onSelect={() => selectFieldForPreview(field)}
                      onChange={(val) => updateFieldValue(field.key, val)}
                    />
                  ))}
                </div>
              </div>
            );
          })}

          {/* English Proficiency Certificate Extraction Card */}
          {editedEnglishProficiency && (
            <div className="rounded-2xl border border-[#C9A24B]/45 bg-white p-5 shadow-xs dark:border-[#C9A24B]/35 dark:bg-[#0E223D]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#0B1F3A]/10 pb-3 dark:border-white/10">
                <div className="flex items-center gap-2">
                  <Award className="h-5 w-5 text-[#C9A24B]" />
                  <div>
                    <h2 className="font-serif-display text-lg font-bold text-[#0B1F3A] dark:text-[#FAF7F0]">
                      English Proficiency Certificate ({editedEnglishProficiency.testType || 'DETECTED'})
                    </h2>
                    <p className="text-xs text-[#526075] dark:text-[#9CB0C9]">
                      Extracted score breakdown &amp; test date — saved directly to Student Portfolio.
                    </p>
                  </div>
                </div>
                {editedEnglishProficiency.sourceFileName && (
                  <button
                    type="button"
                    onClick={() =>
                      setActivePreviewDocName(editedEnglishProficiency.sourceFileName || '')
                    }
                    className="rounded-md border border-[#C9A24B]/50 bg-[#FAF7F0] px-2.5 py-1 text-[11px] font-semibold text-[#8B6615] hover:bg-[#C9A24B]/20 dark:bg-[#071324] dark:text-[#F3D283]"
                  >
                    Inspect: {editedEnglishProficiency.sourceFileName}
                  </button>
                )}
              </div>

              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#526075] dark:text-[#9CB0C9]">
                    Test Type
                  </label>
                  <select
                    value={editedEnglishProficiency.testType}
                    onChange={(e) =>
                      updateEnglishField('testType', e.target.value as EnglishTestType)
                    }
                    className="mt-1 w-full rounded-lg border border-[#0B1F3A]/15 bg-[#FAF7F0]/50 px-2.5 py-1.5 text-sm font-semibold text-[#0B1F3A] dark:border-white/15 dark:bg-[#071324] dark:text-white"
                  >
                    <option value="DUOLINGO">Duolingo English Test</option>
                    <option value="IELTS">IELTS</option>
                    <option value="TOEFL">TOEFL</option>
                    <option value="PTE">PTE Academic</option>
                    <option value="MOI">Medium of Instruction (MOI)</option>
                    <option value="OTHER">Other English Certificate</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#526075] dark:text-[#9CB0C9]">
                    Overall Score
                  </label>
                  <input
                    type="text"
                    value={editedEnglishProficiency.overallScore}
                    onChange={(e) => updateEnglishField('overallScore', e.target.value)}
                    placeholder="e.g. 125 or 7.0"
                    className="font-mono-tabular mt-1 w-full rounded-lg border border-[#0B1F3A]/15 bg-[#FAF7F0]/50 px-2.5 py-1.5 text-sm font-bold text-[#0B1F3A] dark:border-white/15 dark:bg-[#071324] dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#526075] dark:text-[#9CB0C9]">
                    Test / Issue Date
                  </label>
                  <input
                    type="text"
                    value={editedEnglishProficiency.testDate}
                    onChange={(e) => updateEnglishField('testDate', e.target.value)}
                    placeholder="YYYY-MM-DD"
                    className="font-mono-tabular mt-1 w-full rounded-lg border border-[#0B1F3A]/15 bg-[#FAF7F0]/50 px-2.5 py-1.5 text-sm text-[#0B1F3A] dark:border-white/15 dark:bg-[#071324] dark:text-white"
                  />
                </div>
              </div>

              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#526075] dark:text-[#9CB0C9]">
                    Certificate Name
                  </label>
                  <input
                    type="text"
                    value={editedEnglishProficiency.testName}
                    onChange={(e) => updateEnglishField('testName', e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#0B1F3A]/15 bg-[#FAF7F0]/50 px-2.5 py-1.5 text-xs text-[#0B1F3A] dark:border-white/15 dark:bg-[#071324] dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#526075] dark:text-[#9CB0C9]">
                    Certificate / TRF No.
                  </label>
                  <input
                    type="text"
                    value={editedEnglishProficiency.certificateNumber || ''}
                    onChange={(e) => updateEnglishField('certificateNumber', e.target.value)}
                    className="font-mono-tabular mt-1 w-full rounded-lg border border-[#0B1F3A]/15 bg-[#FAF7F0]/50 px-2.5 py-1.5 text-xs text-[#0B1F3A] dark:border-white/15 dark:bg-[#071324] dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#526075] dark:text-[#9CB0C9]">
                    Valid Until / CEFR
                  </label>
                  <div className="mt-1 grid grid-cols-2 gap-1.5">
                    <input
                      type="text"
                      value={editedEnglishProficiency.expiryDate || ''}
                      onChange={(e) => updateEnglishField('expiryDate', e.target.value)}
                      placeholder="YYYY-MM-DD"
                      className="font-mono-tabular rounded-lg border border-[#0B1F3A]/15 bg-[#FAF7F0]/50 px-2 py-1.5 text-xs text-[#0B1F3A] dark:border-white/15 dark:bg-[#071324] dark:text-white"
                    />
                    <input
                      type="text"
                      value={editedEnglishProficiency.cefrLevel || ''}
                      onChange={(e) => updateEnglishField('cefrLevel', e.target.value)}
                      placeholder="CEFR e.g. C1"
                      className="font-mono-tabular rounded-lg border border-[#0B1F3A]/15 bg-[#FAF7F0]/50 px-2 py-1.5 text-xs uppercase text-[#0B1F3A] dark:border-white/15 dark:bg-[#071324] dark:text-white"
                    />
                  </div>
                </div>
              </div>

              <div className="mt-3 border-t border-[#0B1F3A]/10 pt-3 dark:border-white/10">
                <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[#9A7422] dark:text-[#D4AF5A]">
                  Separate Section Scores
                </p>
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  {(editedEnglishProficiency.testType === 'DUOLINGO'
                    ? ([
                        { key: 'literacy', label: 'Literacy' },
                        { key: 'comprehension', label: 'Comprehension' },
                        { key: 'conversation', label: 'Conversation' },
                        { key: 'production', label: 'Production' },
                      ] as const)
                    : ([
                        { key: 'listening', label: 'Listening' },
                        { key: 'reading', label: 'Reading' },
                        { key: 'writing', label: 'Writing' },
                        { key: 'speaking', label: 'Speaking' },
                      ] as const)
                  ).map((sub) => (
                    <div key={sub.key}>
                      <label className="block text-[10px] font-semibold uppercase tracking-wider text-[#526075] dark:text-[#9CB0C9]">
                        {sub.label}
                      </label>
                      <input
                        type="text"
                        value={editedEnglishProficiency.subscores[sub.key] || ''}
                        onChange={(e) => updateEnglishSubscore(sub.key, e.target.value)}
                        placeholder="—"
                        className="font-mono-tabular mt-1 w-full rounded-lg border border-[#0B1F3A]/15 bg-[#FAF7F0]/50 px-2.5 py-1 text-sm font-semibold text-[#0B1F3A] dark:border-white/15 dark:bg-[#071324] dark:text-white"
                      />
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* CSCA Score Report Extraction Card (right below English Proficiency Certificate) */}
          {editedCscaScoreReport && (
            <div className="rounded-2xl border border-[#C9A24B]/45 bg-white p-5 shadow-xs dark:border-[#C9A24B]/35 dark:bg-[#0E223D]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#0B1F3A]/10 pb-3 dark:border-white/10">
                <div className="flex items-center gap-2">
                  <Award className="h-5 w-5 text-[#C9A24B]" />
                  <div>
                    <h2 className="font-serif-display text-lg font-bold text-[#0B1F3A] dark:text-[#FAF7F0]">
                      CSCA Score Report{' '}
                      {editedCscaScoreReport.certificateNumber
                        ? `(${editedCscaScoreReport.certificateNumber})`
                        : ''}
                    </h2>
                    <p className="text-xs text-[#526075] dark:text-[#9CB0C9]">
                      Extracted CSCA certificate metadata &amp; subject scores — saved directly to Student Portfolio.
                    </p>
                  </div>
                </div>
                {editedCscaScoreReport.sourceFileName && (
                  <button
                    type="button"
                    onClick={() =>
                      setActivePreviewDocName(editedCscaScoreReport.sourceFileName || '')
                    }
                    className="rounded-md border border-[#C9A24B]/50 bg-[#FAF7F0] px-2.5 py-1 text-[11px] font-semibold text-[#8B6615] hover:bg-[#C9A24B]/20 dark:bg-[#071324] dark:text-[#F3D283]"
                  >
                    Inspect: {editedCscaScoreReport.sourceFileName}
                  </button>
                )}
              </div>

              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#526075] dark:text-[#9CB0C9]">
                    Certificate Number
                  </label>
                  <input
                    type="text"
                    value={editedCscaScoreReport.certificateNumber}
                    onChange={(e) => updateCscaField('certificateNumber', e.target.value)}
                    placeholder="e.g. CSCA100071727"
                    className="font-mono-tabular mt-1 w-full rounded-lg border border-[#0B1F3A]/15 bg-[#FAF7F0]/50 px-2.5 py-1.5 text-sm font-bold text-[#0B1F3A] dark:border-white/15 dark:bg-[#071324] dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#526075] dark:text-[#9CB0C9]">
                    Test Date
                  </label>
                  <input
                    type="text"
                    value={editedCscaScoreReport.testDate}
                    onChange={(e) => updateCscaField('testDate', e.target.value)}
                    placeholder="YYYY-MM-DD"
                    className="font-mono-tabular mt-1 w-full rounded-lg border border-[#0B1F3A]/15 bg-[#FAF7F0]/50 px-2.5 py-1.5 text-sm text-[#0B1F3A] dark:border-white/15 dark:bg-[#071324] dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#526075] dark:text-[#9CB0C9]">
                    Date of Issue
                  </label>
                  <input
                    type="text"
                    value={editedCscaScoreReport.issueDate || ''}
                    onChange={(e) => updateCscaField('issueDate', e.target.value)}
                    placeholder="YYYY-MM-DD"
                    className="font-mono-tabular mt-1 w-full rounded-lg border border-[#0B1F3A]/15 bg-[#FAF7F0]/50 px-2.5 py-1.5 text-sm text-[#0B1F3A] dark:border-white/15 dark:bg-[#071324] dark:text-white"
                  />
                </div>
              </div>

              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-4">
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#526075] dark:text-[#9CB0C9]">
                    Test Center Code
                  </label>
                  <input
                    type="text"
                    value={editedCscaScoreReport.testCenterCode || ''}
                    onChange={(e) => updateCscaField('testCenterCode', e.target.value)}
                    placeholder="e.g. G91001"
                    className="font-mono-tabular mt-1 w-full rounded-lg border border-[#0B1F3A]/15 bg-[#FAF7F0]/50 px-2.5 py-1.5 text-xs text-[#0B1F3A] dark:border-white/15 dark:bg-[#071324] dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#526075] dark:text-[#9CB0C9]">
                    Test Format
                  </label>
                  <input
                    type="text"
                    value={editedCscaScoreReport.testFormat || ''}
                    onChange={(e) => updateCscaField('testFormat', e.target.value)}
                    placeholder="e.g. RHT"
                    className="mt-1 w-full rounded-lg border border-[#0B1F3A]/15 bg-[#FAF7F0]/50 px-2.5 py-1.5 text-xs text-[#0B1F3A] dark:border-white/15 dark:bg-[#071324] dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#526075] dark:text-[#9CB0C9]">
                    Verification Code
                  </label>
                  <input
                    type="text"
                    value={editedCscaScoreReport.verificationCode || ''}
                    onChange={(e) => updateCscaField('verificationCode', e.target.value)}
                    placeholder="e.g. 954852"
                    className="font-mono-tabular mt-1 w-full rounded-lg border border-[#0B1F3A]/15 bg-[#FAF7F0]/50 px-2.5 py-1.5 text-xs text-[#0B1F3A] dark:border-white/15 dark:bg-[#071324] dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#526075] dark:text-[#9CB0C9]">
                    Issuing Authority
                  </label>
                  <input
                    type="text"
                    value={editedCscaScoreReport.issuingAuthority || ''}
                    onChange={(e) => updateCscaField('issuingAuthority', e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#0B1F3A]/15 bg-[#FAF7F0]/50 px-2.5 py-1.5 text-xs text-[#0B1F3A] dark:border-white/15 dark:bg-[#071324] dark:text-white"
                  />
                </div>
              </div>

              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#526075] dark:text-[#9CB0C9]">
                    Student Name (Printed)
                  </label>
                  <input
                    type="text"
                    value={editedCscaScoreReport.fullName || ''}
                    onChange={(e) => updateCscaField('fullName', e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#0B1F3A]/15 bg-[#FAF7F0]/50 px-2.5 py-1.5 text-xs text-[#0B1F3A] dark:border-white/15 dark:bg-[#071324] dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#526075] dark:text-[#9CB0C9]">
                    Passport No. / DOB
                  </label>
                  <div className="mt-1 grid grid-cols-2 gap-1.5">
                    <input
                      type="text"
                      value={editedCscaScoreReport.passportNumber || ''}
                      onChange={(e) => updateCscaField('passportNumber', e.target.value)}
                      placeholder="Passport No."
                      className="font-mono-tabular rounded-lg border border-[#0B1F3A]/15 bg-[#FAF7F0]/50 px-2 py-1.5 text-xs uppercase text-[#0B1F3A] dark:border-white/15 dark:bg-[#071324] dark:text-white"
                    />
                    <input
                      type="text"
                      value={editedCscaScoreReport.dateOfBirth || ''}
                      onChange={(e) => updateCscaField('dateOfBirth', e.target.value)}
                      placeholder="YYYY-MM-DD"
                      className="font-mono-tabular rounded-lg border border-[#0B1F3A]/15 bg-[#FAF7F0]/50 px-2 py-1.5 text-xs text-[#0B1F3A] dark:border-white/15 dark:bg-[#071324] dark:text-white"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#526075] dark:text-[#9CB0C9]">
                    Gender &amp; Nationality
                  </label>
                  <div className="mt-1 grid grid-cols-2 gap-1.5">
                    <input
                      type="text"
                      value={editedCscaScoreReport.gender || ''}
                      onChange={(e) => updateCscaField('gender', e.target.value)}
                      placeholder="Gender"
                      className="rounded-lg border border-[#0B1F3A]/15 bg-[#FAF7F0]/50 px-2 py-1.5 text-xs text-[#0B1F3A] dark:border-white/15 dark:bg-[#071324] dark:text-white"
                    />
                    <input
                      type="text"
                      value={editedCscaScoreReport.nationality || ''}
                      onChange={(e) => updateCscaField('nationality', e.target.value)}
                      placeholder="Nationality"
                      className="rounded-lg border border-[#0B1F3A]/15 bg-[#FAF7F0]/50 px-2 py-1.5 text-xs text-[#0B1F3A] dark:border-white/15 dark:bg-[#071324] dark:text-white"
                    />
                  </div>
                </div>
              </div>

              <div className="mt-3 border-t border-[#0B1F3A]/10 pt-3 dark:border-white/10">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#9A7422] dark:text-[#D4AF5A]">
                    CSCA Subject Scores
                  </p>
                  <button
                    type="button"
                    onClick={addCscaSubjectRow}
                    className="inline-flex items-center gap-1 rounded border border-[#C9A24B]/45 px-2 py-0.5 text-[10px] font-semibold text-[#8B6615] hover:bg-[#C9A24B]/15 dark:text-[#F3D283]"
                  >
                    <Plus className="h-3 w-3" /> Add Subject
                  </button>
                </div>
                <div className="space-y-2">
                  {editedCscaScoreReport.subjects.length === 0 ? (
                    <p className="text-xs text-[#526075] dark:text-[#9CB0C9]">
                      No subject rows detected — click &ldquo;Add Subject&rdquo; to enter scores manually.
                    </p>
                  ) : (
                    editedCscaScoreReport.subjects.map((row, idx) => (
                      <div key={idx} className="grid grid-cols-12 items-center gap-2">
                        <input
                          type="text"
                          value={row.subject}
                          onChange={(e) => updateCscaSubjectRow(idx, 'subject', e.target.value)}
                          placeholder="Subject (e.g. Math)"
                          className="col-span-5 rounded-lg border border-[#0B1F3A]/15 bg-[#FAF7F0]/50 px-2.5 py-1 text-xs font-semibold text-[#0B1F3A] dark:border-white/15 dark:bg-[#071324] dark:text-white"
                        />
                        <input
                          type="text"
                          value={row.language || ''}
                          onChange={(e) => updateCscaSubjectRow(idx, 'language', e.target.value)}
                          placeholder="Language (e.g. English)"
                          className="col-span-3 rounded-lg border border-[#0B1F3A]/15 bg-[#FAF7F0]/50 px-2.5 py-1 text-xs text-[#0B1F3A] dark:border-white/15 dark:bg-[#071324] dark:text-white"
                        />
                        <input
                          type="text"
                          value={row.score}
                          onChange={(e) => updateCscaSubjectRow(idx, 'score', e.target.value)}
                          placeholder="Score (e.g. 82.5/100)"
                          className="font-mono-tabular col-span-3 rounded-lg border border-[#0B1F3A]/15 bg-[#FAF7F0]/50 px-2.5 py-1 text-xs font-bold text-[#0B1F3A] dark:border-white/15 dark:bg-[#071324] dark:text-white"
                        />
                        <button
                          type="button"
                          onClick={() => removeCscaSubjectRow(idx)}
                          aria-label="Remove subject row"
                          className="col-span-1 flex items-center justify-center rounded-lg border border-red-200 py-1 text-red-600 hover:bg-red-50 dark:border-red-500/30 dark:text-red-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Right: Sticky Source Document Preview Side Panel */}
        <div className="lg:col-span-5">
          <div className="sticky top-20 space-y-4 rounded-2xl border border-[#0B1F3A]/10 bg-white p-4 shadow-xs dark:border-white/10 dark:bg-[#0E223D]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#0B1F3A]/10 pb-3 dark:border-white/10">
              <span className="text-xs font-semibold uppercase tracking-wider text-[#526075] dark:text-[#9CB0C9]">
                Source Document Preview
              </span>
              <select
                value={activePreviewDocName}
                onChange={(e) => setActivePreviewDocName(e.target.value)}
                aria-label="Select source document preview"
                className="max-w-[230px] truncate rounded-lg border border-[#0B1F3A]/15 bg-[#FAF7F0] px-2.5 py-1 text-xs font-medium text-[#0B1F3A] dark:border-white/15 dark:bg-[#071324] dark:text-white"
              >
                {scanResult?.documents.map((d) => (
                  <option key={d.tempId} value={d.fileName}>
                    {d.fileName} ({d.detectedType})
                  </option>
                ))}
              </select>
            </div>

            {activeField && (
              <div className="rounded-xl border border-[#C9A24B]/40 bg-[#FAF7F0] p-3 text-xs dark:border-[#C9A24B]/30 dark:bg-[#071324]">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[#0B1F3A] dark:text-[#FAF7F0]">
                    Inspecting: {activeField.numberLabel ? `${activeField.numberLabel}. ` : ''}
                    {activeField.label}
                  </span>
                  <span className="font-mono-tabular text-[#9A7422] dark:text-[#D4AF5A]">
                    {Math.round(activeField.confidence * 100)}% conf
                  </span>
                </div>
                {activeField.contextSnippet && (
                  <p className="mt-1.5 rounded bg-yellow-100/80 px-2 py-1 font-mono-tabular text-[11px] text-[#0B1F3A] dark:bg-yellow-900/40 dark:text-yellow-100">
                    Matched snippet: &ldquo;{activeField.contextSnippet}&rdquo;
                  </p>
                )}
              </div>
            )}

            <div className="flex min-h-[420px] items-center justify-center overflow-hidden rounded-xl border border-[#0B1F3A]/10 bg-[#FAF7F0]/70 dark:border-white/10 dark:bg-[#071324]">
              {!activePreviewDoc || !previewBlobUrl ? (
                <div className="p-8 text-center text-xs text-[#526075] dark:text-[#9CB0C9]">
                  Preview loading or unavailable for this file format.
                </div>
              ) : activePreviewDoc.mimeType.startsWith('image/') ? (
                <img
                  src={previewBlobUrl}
                  alt={activePreviewDoc.fileName}
                  className="max-h-[540px] w-full object-contain"
                />
              ) : activePreviewDoc.mimeType === 'application/pdf' ? (
                <iframe
                  src={previewBlobUrl}
                  title={activePreviewDoc.fileName}
                  className="h-[520px] w-full border-0"
                />
              ) : (
                <div className="p-8 text-center text-xs text-[#526075] dark:text-[#9CB0C9]">
                  <FileText className="mx-auto mb-2 h-8 w-8 text-[#C9A24B]" />
                  {activePreviewDoc.fileName.toLowerCase().endsWith('.txt')
                    ? `Text file (.txt) — email resolved from filename (${activePreviewDoc.fileName}).`
                    : `Word / text document extracted directly on server (${activePreviewDoc.fileName}).`}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Save Portfolio Modal */}
      <AnimatePresence>
        {showSaveModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1F3A]/60 p-4 backdrop-blur-xs"
          >
            <motion.form
              initial={{ scale: 0.96, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.96, opacity: 0 }}
              onSubmit={handleSavePortfolio}
              className="max-h-[90vh] w-full max-w-lg space-y-4 overflow-y-auto rounded-2xl border border-[#C9A24B]/40 bg-white p-6 shadow-xl dark:bg-[#0E223D]"
            >
              <div className="flex items-start justify-between">
                <div>
                  <h3 className="font-serif-display text-xl font-bold text-[#0B1F3A] dark:text-[#FAF7F0]">
                    Save Student Portfolio
                  </h3>
                  <p className="text-xs text-[#526075] dark:text-[#9CB0C9]">
                    Assign target university, major, and portal login or Offline Form Only mode.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowSaveModal(false)}
                  aria-label="Close modal"
                  className="rounded-lg p-1 text-[#526075] hover:bg-slate-100 dark:hover:bg-white/10"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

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
                  <label className="block text-xs font-semibold uppercase tracking-wider text-[#0B1F3A] dark:text-[#FAF7F0]">
                    Which University?
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowQuickAddUni((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-md bg-[#C9A24B]/15 px-2 py-0.5 text-[11px] font-bold text-[#8B6615] transition hover:bg-[#C9A24B]/30 dark:text-[#F3D283]"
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
                  className="w-full rounded-lg border border-[#0B1F3A]/15 bg-[#FAF7F0]/60 px-3 py-1.5 text-xs dark:border-white/15 dark:bg-[#071324]"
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
                  className="w-full rounded-lg border border-[#0B1F3A]/15 bg-white px-3 py-2 text-sm dark:border-white/15 dark:bg-[#071324]"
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
                    className="w-full rounded-lg border border-[#C9A24B]/50 bg-[#FAF7F0]/60 px-3 py-2 text-sm dark:bg-[#071324]"
                  />
                )}
                {showQuickAddUni && (
                  <div className="rounded-xl border border-[#C9A24B]/45 bg-[#FAF7F0] p-3 dark:border-[#C9A24B]/30 dark:bg-[#071324]">
                    <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-[#8B6615] dark:text-[#F3D283]">
                      Quick Add University to CRM
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <input
                        type="text"
                        value={quickUniName}
                        onChange={(e) => setQuickUniName(e.target.value)}
                        placeholder="University name..."
                        className="min-w-[150px] flex-1 rounded-lg border border-[#0B1F3A]/15 bg-white px-2.5 py-1.5 text-xs text-[#0B1F3A] outline-none focus:border-[#C9A24B] dark:border-white/15 dark:bg-[#0E223D] dark:text-[#FAF7F0]"
                      />
                      <input
                        type="text"
                        value={quickUniCountry}
                        onChange={(e) => setQuickUniCountry(e.target.value)}
                        placeholder="Country"
                        className="w-24 rounded-lg border border-[#0B1F3A]/15 bg-white px-2.5 py-1.5 text-xs text-[#0B1F3A] outline-none focus:border-[#C9A24B] dark:border-white/15 dark:bg-[#0E223D] dark:text-[#FAF7F0]"
                      />
                      <button
                        type="button"
                        disabled={savingQuickUni}
                        onClick={() => void handleQuickAddUniversityInModal()}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#0B1F3A] px-3 py-1.5 text-xs font-bold text-[#FAF7F0] disabled:opacity-50 dark:bg-[#C9A24B] dark:text-[#0B1F3A]"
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
                  <label className="block text-xs font-semibold uppercase tracking-wider text-[#0B1F3A] dark:text-[#FAF7F0]">
                    Which Major?
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowQuickAddMajor((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-md bg-[#C9A24B]/15 px-2 py-0.5 text-[11px] font-bold text-[#8B6615] transition hover:bg-[#C9A24B]/30 dark:text-[#F3D283]"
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
                  className="w-full rounded-lg border border-[#0B1F3A]/15 bg-[#FAF7F0]/60 px-3 py-1.5 text-xs dark:border-white/15 dark:bg-[#071324]"
                />
                <select
                  value={selectedMajorId}
                  onChange={(e) =>
                    setSelectedMajorId(e.target.value ? Number(e.target.value) : '')
                  }
                  className="w-full rounded-lg border border-[#0B1F3A]/15 bg-white px-3 py-2 text-sm dark:border-white/15 dark:bg-[#071324]"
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
                    className="w-full rounded-lg border border-[#C9A24B]/50 bg-[#FAF7F0]/60 px-3 py-2 text-sm dark:bg-[#071324]"
                  />
                )}
                {showQuickAddMajor && (
                  <div className="rounded-xl border border-[#C9A24B]/45 bg-[#FAF7F0] p-3 dark:border-[#C9A24B]/30 dark:bg-[#071324]">
                    <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-[#8B6615] dark:text-[#F3D283]">
                      Quick Add Major to CRM
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <input
                        type="text"
                        value={quickMajorName}
                        onChange={(e) => setQuickMajorName(e.target.value)}
                        placeholder="Major name..."
                        className="min-w-[150px] flex-1 rounded-lg border border-[#0B1F3A]/15 bg-white px-2.5 py-1.5 text-xs text-[#0B1F3A] outline-none focus:border-[#C9A24B] dark:border-white/15 dark:bg-[#0E223D] dark:text-[#FAF7F0]"
                      />
                      <select
                        value={quickMajorDegree}
                        onChange={(e) => setQuickMajorDegree(e.target.value)}
                        className="rounded-lg border border-[#0B1F3A]/15 bg-white px-2.5 py-1.5 text-xs text-[#0B1F3A] outline-none focus:border-[#C9A24B] dark:border-white/15 dark:bg-[#0E223D] dark:text-[#FAF7F0]"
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
                        className="inline-flex items-center gap-1 rounded-lg bg-[#0B1F3A] px-3 py-1.5 text-xs font-bold text-[#FAF7F0] disabled:opacity-50 dark:bg-[#C9A24B] dark:text-[#0B1F3A]"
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
              <div className="space-y-2.5 rounded-xl border border-[#0B1F3A]/10 bg-[#FAF7F0]/60 p-3.5 dark:border-white/10 dark:bg-[#071324]">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-[#0B1F3A] dark:text-[#D4AF5A]">
                  <span className="flex items-center gap-1.5">
                    <Lock className="h-3.5 w-3.5 text-[#C9A24B]" />
                    University Application Mode &amp; Portal Login
                  </span>
                  {loadingUniCreds && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#9A7422]">
                      <Loader2 className="h-3 w-3 animate-spin" /> Checking vault...
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-[#0B1F3A]/10 bg-white p-1 dark:border-white/10 dark:bg-[#0E223D]">
                  <button
                    type="button"
                    onClick={() => setPortalMode('online')}
                    className={`rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
                      portalMode === 'online'
                        ? 'bg-[#0B1F3A] text-white dark:bg-[#C9A24B] dark:text-[#0B1F3A]'
                        : 'text-[#526075] hover:text-[#0B1F3A] dark:text-[#9CB0C9]'
                    }`}
                  >
                    Online Portal Login
                  </button>
                  <button
                    type="button"
                    onClick={() => setPortalMode('offline_only')}
                    className={`rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
                      portalMode === 'offline_only'
                        ? 'bg-[#0B1F3A] text-white dark:bg-[#C9A24B] dark:text-[#0B1F3A]'
                        : 'text-[#526075] hover:text-[#0B1F3A] dark:text-[#9CB0C9]'
                    }`}
                  >
                    Offline Form Only (No Portal)
                  </button>
                </div>

                {portalMode === 'offline_only' ? (
                  <div className="rounded-lg border border-[#C9A24B]/35 bg-[#C9A24B]/10 px-3 py-2 text-[11px] leading-relaxed text-[#0B1F3A] dark:text-[#F3D283]">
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
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-[#526075] dark:text-[#9CB0C9]">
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
                          className={`rounded px-2 py-0.5 text-[10px] font-semibold transition ${
                            activeAccountIdx === 0
                              ? 'bg-[#0B1F3A] text-white dark:bg-[#C9A24B] dark:text-[#0B1F3A]'
                              : 'bg-white text-[#0B1F3A] border border-[#0B1F3A]/15 dark:bg-[#0E223D] dark:text-white'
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
                            className={`rounded px-2 py-0.5 text-[10px] font-semibold transition ${
                              activeAccountIdx === idx + 1
                                ? 'bg-[#0B1F3A] text-white dark:bg-[#C9A24B] dark:text-[#0B1F3A]'
                                : 'bg-white text-[#0B1F3A] border border-[#0B1F3A]/15 dark:bg-[#0E223D] dark:text-white'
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
                      className="w-full rounded-lg border border-[#0B1F3A]/15 bg-white px-3 py-1.5 text-xs dark:border-white/15 dark:bg-[#0E223D]"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={portalUsername}
                        onChange={(e) => setPortalUsername(e.target.value)}
                        placeholder="Portal Username"
                        className="rounded-lg border border-[#0B1F3A]/15 bg-white px-3 py-1.5 text-xs dark:border-white/15 dark:bg-[#0E223D]"
                      />
                      <div className="relative">
                        <input
                          type={showPortalPassword ? 'text' : 'password'}
                          value={portalPassword}
                          onChange={(e) => setPortalPassword(e.target.value)}
                          placeholder="Portal Password"
                          className="w-full rounded-lg border border-[#0B1F3A]/15 bg-white py-1.5 pl-3 pr-8 text-xs dark:border-white/15 dark:bg-[#0E223D]"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPortalPassword((v) => !v)}
                          aria-label={showPortalPassword ? 'Hide password' : 'Show password'}
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-[#526075] hover:text-[#0B1F3A] dark:text-[#9CB0C9]"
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
                  className="rounded-lg border border-[#0B1F3A]/15 px-4 py-2 text-sm dark:border-white/15"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#0B1F3A] px-5 py-2 text-sm font-semibold text-white disabled:opacity-60 dark:bg-[#C9A24B] dark:text-[#0B1F3A]"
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

function FieldReviewRow({
  field,
  isSelected,
  onSelect,
  onChange,
}: {
  field: ResolvedField;
  isSelected: boolean;
  onSelect: () => void;
  onChange: (val: string) => void;
}) {
  const isError = field.status === 'ERROR';
  const isConflict = field.status === 'CONFLICT';
  const isLow = field.status === 'LOW_CONFIDENCE' || (field.value && field.confidence < 0.8);

  const borderClass = isError || isConflict
    ? 'border-red-400 bg-red-50/40 dark:border-red-500/50 dark:bg-red-950/20'
    : isLow || field.identityCriticalFallback || field.durationCalculatedVerify
    ? 'border-amber-400 bg-amber-50/40 dark:border-amber-500/40 dark:bg-amber-950/20'
    : isSelected
    ? 'border-[#C9A24B] bg-[#FAF7F0]/70 dark:bg-[#071324]'
    : 'border-[#0B1F3A]/10 bg-white dark:border-white/10 dark:bg-[#071324]/50';

  return (
    <div
      onClick={onSelect}
      className={`cursor-pointer rounded-xl border p-3 transition ${borderClass}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="text-xs font-semibold text-[#0B1F3A] dark:text-[#FAF7F0]">
          {field.numberLabel ? `${field.numberLabel}. ` : ''}
          {field.label}
        </label>

        <div className="flex flex-wrap items-center gap-1.5">
          {field.source_type === 'fallback' && field.source_document && (
            <span className="inline-flex items-center gap-1 rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-semibold text-blue-800 dark:bg-blue-900/50 dark:text-blue-200">
              <Info className="h-3 w-3" />
              Found in: {field.source_document}
            </span>
          )}

          {field.identityCriticalFallback && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900 dark:bg-amber-900/50 dark:text-amber-200">
              <AlertTriangle className="h-3 w-3" />
              Taken from non-passport document - please verify
            </span>
          )}

          {field.durationCalculatedVerify && (
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900 dark:bg-amber-900/50 dark:text-amber-200">
              Calculated - verify
            </span>
          )}

          {field.parentSourceTag && (
            <span className="rounded bg-[#0B1F3A]/10 px-1.5 py-0.5 text-[10px] font-medium text-[#0B1F3A] dark:bg-white/10 dark:text-[#CBD5E1]">
              source: {field.parentSourceTag}
            </span>
          )}

          {isError && (
            <span className="rounded bg-red-600 px-2 py-0.5 text-[10px] font-bold text-white">
              ERROR
            </span>
          )}

          {isConflict && (
            <span className="inline-flex items-center gap-1 rounded bg-red-600 px-2 py-0.5 text-[10px] font-bold text-white">
              <GitCompare className="h-3 w-3" />
              CONFLICT
            </span>
          )}
        </div>
      </div>

      {/* Conflict Candidate Chips */}
      {isConflict && field.candidates && field.candidates.length > 0 && (
        <div className="mt-2 space-y-1.5">
          <p className="text-[11px] font-medium text-red-700 dark:text-red-300">
            Select the correct value or type manually below:
          </p>
          <div className="flex flex-wrap gap-2">
            {field.candidates.map((cand, idx) => (
              <button
                key={`${cand.source_document}-${idx}`}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onChange(cand.value);
                }}
                className="rounded-lg border border-red-300 bg-white px-2.5 py-1 text-left text-xs shadow-2xs hover:border-[#C9A24B] dark:border-red-500/40 dark:bg-[#0E223D]"
              >
                <span className="font-mono-tabular font-semibold text-[#0B1F3A] dark:text-white">
                  {cand.value}
                </span>
                <span className="ml-1.5 text-[10px] text-[#526075] dark:text-[#9CB0C9]">
                  ({cand.source_document} • {Math.round(cand.confidence * 100)}%)
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      <input
        type="text"
        value={field.value ?? ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder={
          field.reason || 'Enter value manually...'
        }
        className="font-mono-tabular mt-2 w-full rounded-lg border border-[#0B1F3A]/15 bg-white px-3 py-1.5 text-sm text-[#0B1F3A] dark:border-white/15 dark:bg-[#0E223D] dark:text-white"
      />

      {field.reason && (
        <p
          className={`mt-1 text-[11px] ${
            isError || isConflict
              ? 'font-medium text-red-700 dark:text-red-300'
              : 'text-amber-800 dark:text-amber-300'
          }`}
        >
          {field.reason}
        </p>
      )}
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
      const val = entry?.value?.trim() || 'ERROR / MISSING';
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
    <div className="overflow-hidden rounded-xl border border-[#0B1F3A]/15 bg-white shadow-xs dark:border-white/15 dark:bg-[#0E223D]">
      {/* Notepad Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#0B1F3A]/10 bg-[#FAF7F0] px-4 py-3 dark:border-white/10 dark:bg-[#071324]">
        <div className="flex items-center gap-2">
          <ScanLine className="h-4 w-4 text-[#C9A24B]" />
          <span className="text-sm font-semibold text-[#0B1F3A] dark:text-[#FAF7F0]">
            Notepad Output (1–16)
          </span>
          <span className="font-mono-tabular rounded-md bg-[#0B1F3A]/10 px-2 py-0.5 text-[11px] font-semibold text-[#0B1F3A] dark:bg-white/10 dark:text-[#D4AF5A]">
            {foundCount}/16
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onCopy(buildPlainNotepadText(false))}
            className="inline-flex items-center gap-1 rounded-md border border-[#C9A24B]/50 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#0B1F3A] transition hover:bg-[#C9A24B]/15 dark:bg-[#0E223D] dark:text-[#D4AF5A]"
          >
            <Copy className="h-3 w-3" />
            Copy Data
          </button>
          <button
            type="button"
            onClick={() => onCopy(buildPlainNotepadText(true))}
            className="inline-flex items-center gap-1 rounded-md border border-[#0B1F3A]/15 bg-white px-2.5 py-1 text-[11px] font-medium text-[#526075] transition hover:border-[#C9A24B] hover:text-[#0B1F3A] dark:border-white/15 dark:bg-[#0E223D] dark:text-[#9CB0C9]"
          >
            Copy w/ Ref
          </button>
        </div>
      </div>

      {/* Column Labels */}
      <div className="flex items-center justify-between border-b border-[#0B1F3A]/10 bg-[#FAF7F0]/50 px-4 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#526075] dark:border-white/10 dark:bg-[#071324]/60 dark:text-[#9CB0C9]">
        <span>Extracted Info (Notepad Format)</span>
        <span>Source Doc Reference</span>
      </div>

      {/* 1-16 Notepad Sheet */}
      <div className="divide-y divide-[#0B1F3A]/6 bg-[#FFFEFA] font-mono-tabular text-[12.5px] dark:divide-white/5 dark:bg-[#071324]">
        {NOTEPAD_SPEC_16.map((spec) => {
          const entry = entriesByKey[spec.key];
          const val = entry?.value?.trim() || '';
          const src = entry?.source?.trim() || '';
          const isError = mode === 'review' && !val;
          const isSelected = Boolean(onSelectKey && selectedKey === spec.key);

          return (
            <div
              key={spec.key}
              onClick={onSelectKey ? () => onSelectKey(spec.key) : undefined}
              title={`${spec.num}. ${spec.label}`}
              className={`flex items-start justify-between gap-3 px-4 py-2 transition ${
                onSelectKey ? 'cursor-pointer hover:bg-[#C9A24B]/10' : ''
              } ${isSelected ? 'bg-[#C9A24B]/15' : ''}`}
            >
              <div className="min-w-0 flex-1 break-words leading-snug">
                <span className="mr-1.5 font-bold text-[#9A7422] dark:text-[#D4AF5A]">
                  {spec.num}.
                </span>
                {val ? (
                  <span className="select-all font-medium text-[#0B1F3A] dark:text-[#FAF7F0]">
                    {val}
                  </span>
                ) : isError ? (
                  <span className="font-semibold text-red-600 dark:text-red-400">
                    {entry?.status === 'CONFLICT' ? 'CONFLICT — SELECT BELOW' : 'ERROR / MISSING'}
                  </span>
                ) : (
                  <span className="font-sans text-[11px] italic text-[#526075]/60 dark:text-[#9CB0C9]/50">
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
                        : 'bg-[#0B1F3A]/8 text-[#0B1F3A] dark:bg-white/10 dark:text-[#D4AF5A]'
                    }`}
                    title={`Taken from: ${src}`}
                  >
                    {entry?.isFallback ? 'Fallback: ' : 'Ref: '}
                    {src}
                  </span>
                ) : (
                  <span className="text-[11px] text-[#526075]/45 dark:text-[#9CB0C9]/35">
                    —
                  </span>
                )}
              </div>
            </div>
          );
        })}

        {/* Junior High Duration row (automatically matched via Scholaro when Senior High) */}
        {cleanJuniorDur && (
          <div className="flex items-start justify-between gap-3 bg-[#FAF7F0]/40 px-4 py-2 dark:bg-[#0B1F3A]/20">
            <div className="min-w-0 flex-1 break-words leading-snug">
              <span className="mr-1.5 font-sans text-[11px] font-semibold text-[#9A7422] dark:text-[#D4AF5A]">
                Junior High:
              </span>
              <span className="select-all font-medium text-[#0B1F3A] dark:text-[#FAF7F0]">
                {cleanJuniorDur}
              </span>
            </div>
            <div className="shrink-0 pt-0.5 text-right font-sans">
              <span className="inline-flex items-center rounded bg-[#C9A24B]/20 px-2 py-0.5 text-[11px] font-medium text-[#8B6615] dark:text-[#F3D283]">
                Scholaro Matched
              </span>
            </div>
          </div>
        )}

        {/* Optional Parent DOB & NID/Passport Numbers if present */}
        {parentExtras.length > 0 && (
          <div className="border-t border-[#C9A24B]/25 bg-[#FAF7F0]/60 px-4 py-2 dark:bg-[#0B1F3A]/30">
            <p className="mb-1 font-sans text-[10px] font-semibold uppercase tracking-wider text-[#9A7422] dark:text-[#D4AF5A]">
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
                    <span className="min-w-0 truncate text-[#0B1F3A] dark:text-[#FAF7F0]">
                      <span className="font-semibold text-[#526075] dark:text-[#9CB0C9]">
                        {p.label}:{' '}
                      </span>
                      <span className="select-all font-medium">{entry.value}</span>
                    </span>
                    {entry.source && (
                      <span className="shrink-0 rounded bg-[#0B1F3A]/8 px-2 py-0.5 font-sans text-[10.5px] font-medium text-[#0B1F3A] dark:bg-white/10 dark:text-[#D4AF5A]">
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

