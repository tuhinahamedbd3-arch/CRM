import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Archive,
  CheckCircle2,
  Download,
  Eye,
  FileCheck2,
  FileText,
  FolderOpen,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  UploadCloud,
  UserCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../lib/authContext';
import type { StudentCardItem } from '../types/crm';
import {
  GUET_DOC_SLOTS,
  GUET_SLOT_MAP,
  assignGuetRenamedFilenames,
  buildGuetZipFilename,
  sanitizePassportForFilename,
  type GuetDocSlotKey,
  type GuetScannedFileItem,
  type GuetSlotAssignment,
} from '../utils/guetFileRename';

interface FileRenameGuetPageProps {
  onNotify: (text: string, tone?: 'success' | 'error' | 'info') => void;
}

function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function parseFilenameFromHeader(headerValue: string | null, fallback: string): string {
  if (!headerValue) return fallback;
  try {
    return decodeURIComponent(headerValue);
  } catch {
    return headerValue || fallback;
  }
}

export function FileRenameGuetPage({ onNotify }: FileRenameGuetPageProps) {
  const { apiFetch, getFreshToken } = useAuth();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [students, setStudents] = useState<StudentCardItem[]>([]);
  const [loadingStudents, setLoadingStudents] = useState(true);
  const [studentQuery, setStudentQuery] = useState('');
  const [selectedStudentId, setSelectedStudentId] = useState<string>('');

  const [passportNumber, setPassportNumber] = useState('');
  const [studentName, setStudentName] = useState('');
  const [majorName, setMajorName] = useState('');

  const [items, setItems] = useState<GuetScannedFileItem[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeStatus, setAnalyzeStatus] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  const [exportingZip, setExportingZip] = useState(false);
  const [downloadingItemId, setDownloadingItemId] = useState<string | null>(null);

  // Authenticated preview modal
  const [previewState, setPreviewState] = useState<{
    title: string;
    mimeType: string;
    objectUrl: string;
  } | null>(null);
  const [loadingPreviewId, setLoadingPreviewId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoadingStudents(true);
    apiFetch<{ students: StudentCardItem[] }>('/api/students?limit=250')
      .then((res) => {
        if (active) setStudents(res?.students || []);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingStudents(false);
      });
    return () => {
      active = false;
    };
  }, [apiFetch]);

  const itemsRef = useRef<GuetScannedFileItem[]>([]);
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  const cleanupServerTempKeys = useCallback(
    async (keys: string[]) => {
      const tempKeys = Array.from(
        new Set(keys.filter((k) => typeof k === 'string' && k.startsWith('guet-rename/')))
      );
      if (tempKeys.length === 0) return;
      try {
        const token = await getFreshToken();
        await fetch('/api/guet-rename/cleanup', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({ storageKeys: tempKeys }),
        });
      } catch {
        // Non-blocking temp cleanup
      }
    },
    [getFreshToken]
  );

  useEffect(() => {
    return () => {
      const leftoverKeys = itemsRef.current.map((i) => i.storageKey);
      if (leftoverKeys.some((k) => k.startsWith('guet-rename/'))) {
        void cleanupServerTempKeys(leftoverKeys);
      }
    };
  }, [cleanupServerTempKeys]);

  useEffect(() => {
    return () => {
      if (previewState?.objectUrl) {
        URL.revokeObjectURL(previewState.objectUrl);
      }
    };
  }, [previewState]);

  const filteredStudents = useMemo(() => {
    const q = studentQuery.trim().toLowerCase();
    if (!q) return students;
    return students.filter(
      (s) =>
        s.fullName.toLowerCase().includes(q) ||
        s.passportNumber.toLowerCase().includes(q) ||
        (s.primaryApplication?.majorName || '').toLowerCase().includes(q)
    );
  }, [students, studentQuery]);

  const applySelectedStudentMetadata = (studentIdStr: string) => {
    setSelectedStudentId(studentIdStr);
    const idNum = Number(studentIdStr);
    const found = students.find((s) => s.id === idNum);
    if (!found) return;
    if (found.passportNumber) setPassportNumber(found.passportNumber.toUpperCase());
    if (found.fullName) setStudentName(found.fullName.toUpperCase());
    if (found.primaryApplication?.majorName) {
      setMajorName(found.primaryApplication.majorName.toUpperCase());
    }
  };

  const mergeAnalyzedBatch = useCallback(
    (res: {
      items: GuetScannedFileItem[];
      detectedPassportNumber?: string;
      detectedStudentName?: string;
      detectedMajor?: string;
    }, replaceExisting: boolean) => {
      setItems((prev) => (replaceExisting ? res.items : [...prev, ...res.items]));
      if (res.detectedPassportNumber) {
        setPassportNumber((cur) => cur.trim() || res.detectedPassportNumber || '');
      }
      if (res.detectedStudentName) {
        setStudentName((cur) => cur.trim() || res.detectedStudentName || '');
      }
      if (res.detectedMajor) {
        setMajorName((cur) => cur.trim() || res.detectedMajor || '');
      }
    },
    []
  );

  const handleUploadAndAnalyze = async (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList || []);
    if (incoming.length === 0) return;

    setErrorMessage('');
    setAnalyzing(true);
    setAnalyzeStatus(
      `Scanning ${incoming.length} file${incoming.length === 1 ? '' : 's'} with AI to identify GUET document categories...`
    );

    try {
      const formData = new FormData();
      for (const file of incoming) {
        formData.append('files', file);
      }

      const token = await getFreshToken();
      const resp = await fetch('/api/guet-rename/analyze', {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: formData,
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(json?.error || `Scan failed (HTTP ${resp.status}).`);
      }

      const analyzedItems: GuetScannedFileItem[] = Array.isArray(json.items) ? json.items : [];
      mergeAnalyzedBatch(
        {
          items: analyzedItems,
          detectedPassportNumber: json.detectedPassportNumber,
          detectedStudentName: json.detectedStudentName,
          detectedMajor: json.detectedMajor,
        },
        false
      );

      const matchedCount = analyzedItems.filter((i) => i.guetCategory !== 'unmatched').length;
      onNotify(
        `Identified ${matchedCount} of ${analyzedItems.length} file(s) for GUET rename.`,
        'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to scan uploaded files.';
      setErrorMessage(msg);
      onNotify(msg, 'error');
    } finally {
      setAnalyzing(false);
      setAnalyzeStatus('');
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleAnalyzeSelectedStudentDocs = async () => {
    const idNum = Number(selectedStudentId);
    if (!Number.isInteger(idNum) || idNum <= 0) {
      onNotify('Select a student portfolio first.', 'error');
      return;
    }

    setErrorMessage('');
    setAnalyzing(true);
    setAnalyzeStatus('Loading saved student documents and classifying into 13 GUET slots...');

    try {
      const json = await apiFetch<{
        items: GuetScannedFileItem[];
        detectedPassportNumber?: string;
        detectedStudentName?: string;
        detectedMajor?: string;
      }>('/api/guet-rename/analyze-student', {
        method: 'POST',
        body: JSON.stringify({ studentId: idNum }),
      });

      const prevTempKeys = itemsRef.current.map((i) => i.storageKey);
      const analyzedItems = Array.isArray(json.items) ? json.items : [];
      mergeAnalyzedBatch(
        {
          items: analyzedItems,
          detectedPassportNumber: json.detectedPassportNumber,
          detectedStudentName: json.detectedStudentName,
          detectedMajor: json.detectedMajor,
        },
        true
      );
      if (prevTempKeys.some((k) => k.startsWith('guet-rename/'))) {
        void cleanupServerTempKeys(prevTempKeys);
      }

      const matchedCount = analyzedItems.filter((i) => i.guetCategory !== 'unmatched').length;
      onNotify(
        `Identified ${matchedCount} of ${analyzedItems.length} saved student document(s) for GUET.`,
        'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to scan student documents.';
      setErrorMessage(msg);
      onNotify(msg, 'error');
    } finally {
      setAnalyzing(false);
      setAnalyzeStatus('');
    }
  };

  const handleChangeCategory = (itemId: string, nextCategory: GuetSlotAssignment) => {
    setItems((prev) =>
      prev.map((item) =>
        item.id === itemId ? { ...item, guetCategory: nextCategory } : item
      )
    );
  };

  const handleRemoveItem = (itemId: string) => {
    const target = items.find((i) => i.id === itemId);
    setItems((prev) => prev.filter((item) => item.id !== itemId));
    if (target) {
      void cleanupServerTempKeys([target.storageKey]);
    }
  };

  const resetBatchState = useCallback(() => {
    setItems([]);
    setPassportNumber('');
    setStudentName('');
    setMajorName('');
    setSelectedStudentId('');
    setStudentQuery('');
    setErrorMessage('');
    setAnalyzeStatus('');
    setPreviewState((prev) => {
      if (prev?.objectUrl) URL.revokeObjectURL(prev.objectUrl);
      return null;
    });
  }, []);

  const handleClearBatch = () => {
    const keysToDelete = items.map((i) => i.storageKey);
    resetBatchState();
    void cleanupServerTempKeys(keysToDelete);
  };

  const cleanPassport = sanitizePassportForFilename(passportNumber);

  const itemsWithNames = useMemo(
    () => assignGuetRenamedFilenames(items, passportNumber, 'PASSPORT'),
    [items, passportNumber]
  );

  // Track duplicateIndex per matched item for single-file download parity
  const duplicateIndexByItemId = useMemo(() => {
    const counts = new Map<GuetDocSlotKey, number>();
    const map = new Map<string, number>();
    for (const it of items) {
      if (it.guetCategory === 'unmatched') continue;
      const next = (counts.get(it.guetCategory) || 0) + 1;
      counts.set(it.guetCategory, next);
      map.set(it.id, next);
    }
    return map;
  }, [items]);

  const matchedItems = useMemo(
    () => itemsWithNames.filter((i) => i.guetCategory !== 'unmatched'),
    [itemsWithNames]
  );

  const unmatchedItems = useMemo(
    () => itemsWithNames.filter((i) => i.guetCategory === 'unmatched'),
    [itemsWithNames]
  );

  const slotCoverageMap = useMemo(() => {
    const map = new Map<GuetDocSlotKey, Array<GuetScannedFileItem & { renamedFileName: string | null }>>();
    for (const item of matchedItems) {
      const key = item.guetCategory as GuetDocSlotKey;
      const list = map.get(key) || [];
      list.push(item);
      map.set(key, list);
    }
    return map;
  }, [matchedItems]);

  const coveredSlotCount = slotCoverageMap.size;

  const zipPreviewName = useMemo(
    () =>
      buildGuetZipFilename({
        passportNumber: cleanPassport || 'PASSPORT',
        studentName,
        majorName,
      }),
    [cleanPassport, studentName, majorName]
  );

  const handlePreviewFile = async (item: GuetScannedFileItem) => {
    setLoadingPreviewId(item.id);
    try {
      const token = await getFreshToken();
      const resp = await fetch(item.previewUrl, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!resp.ok) {
        throw new Error('Unable to load file preview.');
      }
      const blob = await resp.blob();
      const objectUrl = URL.createObjectURL(blob);
      setPreviewState((prev) => {
        if (prev?.objectUrl) URL.revokeObjectURL(prev.objectUrl);
        return {
          title: item.originalFileName,
          mimeType: item.mimeType || blob.type,
          objectUrl,
        };
      });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Preview failed.', 'error');
    } finally {
      setLoadingPreviewId(null);
    }
  };

  const handleDownloadSingleRenamed = async (
    item: GuetScannedFileItem & { renamedFileName: string | null }
  ) => {
    if (!cleanPassport) {
      onNotify('Enter or scan the Passport Number first.', 'error');
      return;
    }
    if (item.guetCategory === 'unmatched') return;

    setDownloadingItemId(item.id);
    try {
      const token = await getFreshToken();
      const resp = await fetch('/api/guet-rename/download-single', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          passportNumber: cleanPassport,
          storageKey: item.storageKey,
          originalFileName: item.originalFileName,
          guetCategory: item.guetCategory,
          duplicateIndex: duplicateIndexByItemId.get(item.id) || 1,
        }),
      });
      if (!resp.ok) {
        const errJson = await resp.json().catch(() => ({}));
        throw new Error(errJson?.error || 'Download failed.');
      }
      const blob = await resp.blob();
      const fileName = parseFilenameFromHeader(
        resp.headers.get('X-Renamed-Filename'),
        item.renamedFileName || item.originalFileName
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to download file.', 'error');
    } finally {
      setDownloadingItemId(null);
    }
  };

  const handleExportZip = async () => {
    if (!cleanPassport) {
      onNotify('Passport Number is required before exporting the GUET ZIP.', 'error');
      return;
    }
    if (matchedItems.length === 0) {
      onNotify('No identified GUET documents found to export.', 'error');
      return;
    }

    setExportingZip(true);
    try {
      const token = await getFreshToken();
      const resp = await fetch('/api/guet-rename/export-zip', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          passportNumber: cleanPassport,
          studentName,
          majorName,
          items: matchedItems.map((it) => ({
            storageKey: it.storageKey,
            originalFileName: it.originalFileName,
            guetCategory: it.guetCategory,
          })),
          cleanupStorageKeys: items.map((it) => it.storageKey),
        }),
      });

      if (!resp.ok) {
        const errJson = await resp.json().catch(() => ({}));
        throw new Error(errJson?.error || `Export failed (HTTP ${resp.status}).`);
      }

      const exportedCount = matchedItems.length;
      const blob = await resp.blob();
      const downloadName = parseFilenameFromHeader(
        resp.headers.get('X-Zip-Filename'),
        zipPreviewName
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = downloadName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      // Subject closed: clear all temporary UI state & server temp files immediately after download
      resetBatchState();
      onNotify(
        `Downloaded ${exportedCount} renamed file(s) in ${downloadName} and cleared temporary data — ready for next student.`,
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to export renamed ZIP.', 'error');
    } finally {
      setExportingZip(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#5C3A4A] dark:text-[#E3AFC6]">
            Guilin University of Electronic Technology · Document Packager
          </p>
          <h1 className="font-serif-display mt-0.5 text-2xl font-bold text-[#141414] sm:text-3xl dark:text-[#FFF0F6]">
            File Rename (GUET)
          </h1>
          <p className="mt-1 text-sm text-[#2E1320] dark:text-[#E3AFC6]">
            Scan messy student files or load an existing portfolio to auto-identify GUET&apos;s 13 Chinese document names, leave missing slots unrenamed, and export a clean ZIP.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {items.length > 0 && (
            <button
              type="button"
              onClick={handleClearBatch}
              disabled={analyzing || exportingZip}
              className="inline-flex min-h-[42px] shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-xl border-2 border-[#141414] bg-white px-4 py-2 text-sm font-semibold text-[#141414] shadow-[2px_2px_0_#141414] transition hover:-translate-y-0.5 hover:bg-[#FEF9D7] disabled:cursor-not-allowed disabled:opacity-50 dark:border-[#FF8EB4]/50 dark:bg-[#2A1421] dark:text-[#FFF0F6] dark:shadow-[2px_2px_0_#09090B]"
            >
              <RefreshCw className="h-4 w-4" />
              <span>Clear Batch</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleExportZip}
            disabled={exportingZip || analyzing || matchedItems.length === 0 || !cleanPassport}
            className="inline-flex min-h-[42px] shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-xl border-2 border-[#141414] bg-white px-5 py-2 text-sm font-semibold text-[#141414] shadow-[3px_3px_0_#141414] transition hover:-translate-y-0.5 hover:bg-[#FEF9D7] disabled:cursor-not-allowed disabled:opacity-50 dark:border-[#EFE94E] dark:bg-[#EFE94E] dark:text-[#141414]"
          >
            {exportingZip ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Archive className="h-4 w-4" />
            )}
            <span>
              {exportingZip
                ? 'Building ZIP...'
                : `Download All Files (ZIP) · ${matchedItems.length}`}
            </span>
          </button>
        </div>
      </div>

      {/* Top Configuration & Student Identity Card */}
      <section className="rounded-2xl border-2 border-[#141414] bg-white p-5 shadow-[4px_4px_0_#141414] dark:border-[#FF8EB4]/55 dark:bg-[#2A1421] dark:shadow-[4px_4px_0_#09090B]">
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Student Portfolio Loader */}
          <div className="lg:col-span-5">
            <label className="mb-1.5 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#141414] dark:text-[#FFE4EF]">
              <UserCheck className="h-3.5 w-3.5" />
              <span>Load From Existing Student Portfolio (Optional)</span>
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#5C3A4A] dark:text-[#E3AFC6]" />
                <input
                  type="text"
                  value={studentQuery}
                  onChange={(e) => setStudentQuery(e.target.value)}
                  placeholder="Filter saved students..."
                  className="mb-1.5 w-full rounded-lg border-2 border-[#141414] bg-white py-1.5 pr-3 pl-8 text-xs font-medium text-[#141414] placeholder:text-slate-400 focus:outline-none dark:border-[#FF8EB4]/40 dark:bg-[#190C14] dark:text-[#FFF0F6]"
                />
                <select
                  value={selectedStudentId}
                  onChange={(e) => applySelectedStudentMetadata(e.target.value)}
                  disabled={loadingStudents || analyzing}
                  aria-label="Select student portfolio"
                  className="w-full rounded-xl border-2 border-[#141414] bg-white px-3 py-2 text-xs font-semibold text-[#141414] focus:outline-none dark:border-[#FF8EB4]/40 dark:bg-[#190C14] dark:text-[#FFF0F6]"
                >
                  <option value="">
                    {loadingStudents
                      ? 'Loading student portfolios...'
                      : `— Select student (${filteredStudents.length}) —`}
                  </option>
                  {filteredStudents.map((s) => (
                    <option key={s.id} value={String(s.id)}>
                      {s.passportNumber ? `${s.passportNumber} · ` : ''}
                      {s.fullName}
                      {s.primaryApplication?.majorName ? ` · ${s.primaryApplication.majorName}` : ''}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                onClick={handleAnalyzeSelectedStudentDocs}
                disabled={!selectedStudentId || analyzing}
                className="inline-flex min-h-[40px] shrink-0 cursor-pointer items-center justify-center gap-1.5 self-end whitespace-nowrap rounded-xl border-2 border-[#141414] bg-[#EFE94E] px-3.5 py-2 text-xs font-bold text-[#141414] shadow-[2px_2px_0_#141414] transition hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {analyzing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                <span>Scan Saved Docs</span>
              </button>
            </div>
          </div>

          {/* Target Rename Fields */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 lg:col-span-7">
            <div>
              <label
                htmlFor="guet-passport-input"
                className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-[#141414] dark:text-[#FFE4EF]"
              >
                Passport No. (Required)
              </label>
              <input
                id="guet-passport-input"
                type="text"
                value={passportNumber}
                onChange={(e) => setPassportNumber(e.target.value.toUpperCase())}
                placeholder="e.g. A078885964"
                className="w-full rounded-xl border-2 border-[#141414] bg-white px-3 py-2 font-mono text-sm font-bold text-[#141414] placeholder:font-sans placeholder:font-normal placeholder:text-slate-400 focus:outline-none dark:border-[#FF8EB4]/45 dark:bg-[#190C14] dark:text-[#FFF0F6]"
              />
            </div>

            <div>
              <label
                htmlFor="guet-name-input"
                className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-[#141414] dark:text-[#FFE4EF]"
              >
                Student Name (ZIP)
              </label>
              <input
                id="guet-name-input"
                type="text"
                value={studentName}
                onChange={(e) => setStudentName(e.target.value.toUpperCase())}
                placeholder="e.g. RAHMAN TANVIR"
                className="w-full rounded-xl border-2 border-[#141414] bg-white px-3 py-2 text-sm font-semibold text-[#141414] placeholder:font-normal placeholder:text-slate-400 focus:outline-none dark:border-[#FF8EB4]/45 dark:bg-[#190C14] dark:text-[#FFF0F6]"
              />
            </div>

            <div>
              <label
                htmlFor="guet-major-input"
                className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-[#141414] dark:text-[#FFE4EF]"
              >
                Major (ZIP)
              </label>
              <input
                id="guet-major-input"
                type="text"
                value={majorName}
                onChange={(e) => setMajorName(e.target.value.toUpperCase())}
                placeholder="e.g. COMPUTER SCIENCE"
                className="w-full rounded-xl border-2 border-[#141414] bg-white px-3 py-2 text-sm font-semibold text-[#141414] placeholder:font-normal placeholder:text-slate-400 focus:outline-none dark:border-[#FF8EB4]/45 dark:bg-[#190C14] dark:text-[#FFF0F6]"
              />
            </div>

            <div className="sm:col-span-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border-2 border-[#141414] bg-[#F5EE9D] px-3.5 py-2 text-xs text-[#141414] dark:border-[#FF8EB4]/35 dark:bg-[#190C14] dark:text-[#F5EE9D]">
              <div className="flex min-w-0 items-center gap-2">
                <Archive className="h-4 w-4 shrink-0" />
                <span className="font-bold uppercase tracking-wide shrink-0">ZIP Name:</span>
                <span className="truncate font-mono font-bold">{zipPreviewName}</span>
              </div>
              {!cleanPassport && (
                <span className="font-semibold text-[#7F1D1D] dark:text-[#FCA5A5]">
                  Auto-filled when passport is scanned, or type Passport No. above
                </span>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Drag & Drop Upload Zone */}
      <section
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          if (e.dataTransfer?.files?.length) {
            void handleUploadAndAnalyze(e.dataTransfer.files);
          }
        }}
        className={`rounded-2xl border-2 border-dashed p-6 text-center transition ${
          dragOver
            ? 'border-[#0B1F3A] bg-[#FEF9D7] dark:border-[#EFE94E] dark:bg-[#2D1724]'
            : 'border-[#141414]/45 bg-white hover:border-[#141414] dark:border-[#FF8EB4]/40 dark:bg-[#23101B]'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.txt,.zip"
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) {
              void handleUploadAndAnalyze(e.target.files);
            }
          }}
        />

        <div className="mx-auto flex max-w-xl flex-col items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl border-2 border-[#141414] bg-[#EFE94E] text-[#141414] shadow-[2px_2px_0_#141414]">
            {analyzing ? (
              <Loader2 className="h-6 w-6 animate-spin" />
            ) : (
              <UploadCloud className="h-6 w-6" />
            )}
          </div>

          <div>
            <h2 className="font-serif-display text-lg font-bold text-[#141414] dark:text-[#FFF0F6]">
              {analyzing
                ? 'Analyzing & Identifying Documents...'
                : 'Drop Student Documents or Student ZIP Here'}
            </h2>
            <p className="mt-1 text-xs text-[#5C3A4A] dark:text-[#E3AFC6]">
              {analyzing
                ? analyzeStatus
                : 'AI reads each document’s content (PDF, JPG, PNG, DOCX, or .zip) to distinguish originals vs English translations, read passport numbers, and map GUET Chinese filenames.'}
            </p>
          </div>

          <button
            type="button"
            disabled={analyzing}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 whitespace-nowrap rounded-xl border-2 border-[#141414] bg-white px-4 py-2 text-xs font-semibold text-[#141414] shadow-[2px_2px_0_#141414] transition hover:-translate-y-0.5 hover:bg-[#FEF9D7] disabled:cursor-not-allowed disabled:opacity-50 dark:border-[#EFE94E] dark:bg-[#EFE94E] dark:text-[#141414]"
          >
            <FolderOpen className="h-4 w-4" />
            <span>{items.length > 0 ? 'Add More Files' : 'Select Student Files'}</span>
          </button>
        </div>
      </section>

      {errorMessage && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border-2 border-red-700 bg-red-50 px-4 py-3 text-xs font-semibold text-red-900 dark:border-red-500/50 dark:bg-red-950/40 dark:text-red-200"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Main Split Workspace: Left = File Mapping Table, Right = 13 GUET Slots Checklist */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Scanned Files & Output Filenames */}
        <section className="space-y-4 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-serif-display text-lg font-bold text-[#141414] dark:text-[#FFF0F6]">
                Identified Files &amp; Rename Mapping
              </h2>
              <p className="text-xs text-[#5C3A4A] dark:text-[#E3AFC6]">
                <span className="tabular-nums font-semibold text-[#141414] dark:text-[#FFF0F6]">
                  {matchedItems.length}
                </span>{' '}
                renamed ·{' '}
                <span className="tabular-nums font-semibold text-[#141414] dark:text-[#FFF0F6]">
                  {unmatchedItems.length}
                </span>{' '}
                unmatched (excluded from ZIP)
              </p>
            </div>

            {matchedItems.length > 0 && (
              <button
                type="button"
                onClick={handleExportZip}
                disabled={exportingZip || analyzing || !cleanPassport}
                className="inline-flex min-h-[38px] shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-xl border-2 border-[#141414] bg-white px-4 py-1.5 text-xs font-semibold text-[#141414] shadow-[2px_2px_0_#141414] transition hover:-translate-y-0.5 hover:bg-[#FEF9D7] disabled:cursor-not-allowed disabled:opacity-50 dark:border-[#EFE94E] dark:bg-[#EFE94E] dark:text-[#141414]"
              >
                {exportingZip ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Archive className="h-3.5 w-3.5" />
                )}
                <span>
                  {exportingZip
                    ? 'Building ZIP...'
                    : `Download All (${matchedItems.length} Files ZIP)`}
                </span>
              </button>
            )}
          </div>

          {itemsWithNames.length === 0 ? (
            <div className="rounded-2xl border-2 border-[#141414]/25 bg-white p-8 text-center dark:border-[#FF8EB4]/25 dark:bg-[#23101B]">
              <FileText className="mx-auto h-8 w-8 text-[#5C3A4A] dark:text-[#E3AFC6]" />
              <p className="mt-3 text-sm font-semibold text-[#141414] dark:text-[#FFF0F6]">
                No files scanned yet
              </p>
              <p className="mt-1 text-xs text-[#5C3A4A] dark:text-[#E3AFC6]">
                Drop a student&apos;s raw PDFs/images/ZIP above or choose a saved student portfolio and click <strong>Scan Saved Docs</strong>.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {itemsWithNames.map((item) => {
                const isMatched = item.guetCategory !== 'unmatched';
                const spec = isMatched
                  ? GUET_SLOT_MAP[item.guetCategory as GuetDocSlotKey]
                  : null;

                return (
                  <div
                    key={item.id}
                    className={`rounded-2xl border-2 p-4 transition ${
                      isMatched
                        ? 'border-[#141414] bg-white shadow-[3px_3px_0_#141414] dark:border-[#FF8EB4]/45 dark:bg-[#23101B] dark:shadow-[3px_3px_0_#09090B]'
                        : 'border-[#141414]/30 bg-slate-50/75 dark:border-white/15 dark:bg-[#1C0D16]'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-[#5C3A4A] dark:text-[#E3AFC6]">
                          <span className="truncate font-semibold text-[#141414] dark:text-[#FFF0F6]">
                            {item.originalFileName}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{formatBytesCompact(item.fileSizeBytes)}</span>
                          <span aria-hidden="true">·</span>
                          <span>{item.documentLanguage}</span>
                          {item.isTranslation && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-semibold text-[#0B1F3A] dark:text-[#EFE94E]">
                                Translation
                              </span>
                            </>
                          )}
                        </div>

                        <p className="text-xs text-[#2E1320] dark:text-[#E3AFC6]">
                          {item.reason}
                        </p>

                        <div className="pt-1">
                          {isMatched && item.renamedFileName ? (
                            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[#141414]/25 bg-[#F5EE9D] px-2.5 py-1.5 text-xs text-[#141414] dark:border-[#EFE94E]/35 dark:bg-[#2D1724] dark:text-[#EFE94E]">
                              <FileCheck2 className="h-3.5 w-3.5 shrink-0" />
                              <span className="font-mono font-bold break-all">
                                {item.renamedFileName}
                              </span>
                              {spec && (
                                <span className="ml-auto text-[11px] font-semibold text-[#5C3A4A] dark:text-[#E3AFC6]">
                                  #{spec.index} {spec.englishLabel}
                                </span>
                              )}
                            </div>
                          ) : (
                            <p className="text-xs font-medium text-[#5C3A4A] dark:text-[#E3AFC6]">
                              Not part of the 13 GUET slots — excluded from rename &amp; ZIP
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handlePreviewFile(item)}
                          disabled={loadingPreviewId === item.id}
                          title="Preview original document"
                          aria-label={`Preview ${item.originalFileName}`}
                          className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg border border-[#141414]/35 bg-white text-[#141414] transition hover:border-[#141414] hover:bg-[#FEF9D7] dark:border-white/20 dark:bg-[#190C14] dark:text-[#FFF0F6]"
                        >
                          {loadingPreviewId === item.id ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <Eye className="h-4 w-4" />
                          )}
                        </button>

                        {isMatched && (
                          <button
                            type="button"
                            onClick={() => void handleDownloadSingleRenamed(item)}
                            disabled={downloadingItemId === item.id || !cleanPassport}
                            title="Download single renamed file"
                            aria-label={`Download renamed ${item.renamedFileName || item.originalFileName}`}
                            className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg border border-[#141414] bg-[#EFE94E] text-[#141414] transition hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-45"
                          >
                            {downloadingItemId === item.id ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <Download className="h-4 w-4" />
                            )}
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => handleRemoveItem(item.id)}
                          title="Remove from batch"
                          aria-label={`Remove ${item.originalFileName}`}
                          className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg border border-[#141414]/30 bg-white text-[#5C3A4A] transition hover:border-red-600 hover:bg-red-50 hover:text-red-700 dark:border-white/20 dark:bg-[#190C14] dark:text-[#E3AFC6]"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    {/* Manual Category Reassignment */}
                    <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[#141414]/10 pt-2.5 dark:border-white/10">
                      <label
                        htmlFor={`guet-cat-${item.id}`}
                        className="text-[11px] font-bold uppercase tracking-wider text-[#5C3A4A] dark:text-[#E3AFC6]"
                      >
                        GUET Slot:
                      </label>
                      <select
                        id={`guet-cat-${item.id}`}
                        value={item.guetCategory}
                        onChange={(e) =>
                          handleChangeCategory(item.id, e.target.value as GuetSlotAssignment)
                        }
                        className="min-w-0 flex-1 rounded-lg border border-[#141414]/40 bg-white px-2.5 py-1.5 text-xs font-semibold text-[#141414] focus:border-[#141414] focus:outline-none dark:border-[#FF8EB4]/35 dark:bg-[#190C14] dark:text-[#FFF0F6]"
                      >
                        <option value="unmatched">Unmatched — Do Not Rename</option>
                        {GUET_DOC_SLOTS.map((s) => (
                          <option key={s.key} value={s.key}>
                            {s.index}. {s.englishLabel}
                            {s.chineseLabel ? ` (${s.chineseLabel})` : ' (Passport only)'}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Right: GUET 13-Document Target Checklist */}
        <aside className="space-y-3 lg:col-span-5 lg:sticky lg:top-6 lg:self-start">
          <div className="rounded-2xl border-2 border-[#141414] bg-white p-4 shadow-[4px_4px_0_#141414] dark:border-[#FF8EB4]/45 dark:bg-[#23101B] dark:shadow-[4px_4px_0_#09090B]">
            <div className="flex items-center justify-between gap-2 border-b border-[#141414]/15 pb-3 dark:border-white/10">
              <div>
                <h2 className="font-serif-display text-base font-bold text-[#141414] dark:text-[#FFF0F6]">
                  GUET 13-File Rename Checklist
                </h2>
                <p className="text-xs text-[#5C3A4A] dark:text-[#E3AFC6]">
                  Missing documents stay blank and are skipped automatically.
                </p>
              </div>
              <span className="tabular-nums shrink-0 rounded-lg border border-[#141414] bg-[#EFE94E] px-2.5 py-1 text-xs font-bold text-[#141414]">
                {coveredSlotCount} / {GUET_DOC_SLOTS.length}
              </span>
            </div>

            <div className="mt-3 divide-y divide-[#141414]/10 dark:divide-white/10">
              {GUET_DOC_SLOTS.map((slot) => {
                const matchedForSlot = slotCoverageMap.get(slot.key) || [];
                const isFound = matchedForSlot.length > 0;
                const displayPassport = cleanPassport || 'PASSPORT';
                const targetSample = slot.chineseLabel
                  ? `${displayPassport}-${slot.chineseLabel}`
                  : displayPassport;

                return (
                  <div
                    key={slot.key}
                    className="flex items-start justify-between gap-2.5 py-2.5 first:pt-1 last:pb-1"
                  >
                    <div className="flex min-w-0 items-start gap-2.5">
                      <span
                        className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border text-[11px] font-bold tabular-nums ${
                          isFound
                            ? 'border-[#141414] bg-[#EFE94E] text-[#141414]'
                            : 'border-[#141414]/25 bg-white text-[#5C3A4A] dark:border-white/20 dark:bg-[#190C14] dark:text-[#E3AFC6]'
                        }`}
                      >
                        {isFound ? <CheckCircle2 className="h-3.5 w-3.5" /> : slot.index}
                      </span>

                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[#141414] dark:text-[#FFF0F6]">
                          {slot.englishLabel}
                        </p>
                        <p className="truncate font-mono text-[11px] text-[#5C3A4A] dark:text-[#E3AFC6]">
                          {isFound
                            ? matchedForSlot.map((m) => m.renamedFileName).join(', ')
                            : targetSample}
                        </p>
                      </div>
                    </div>

                    <span
                      className={`shrink-0 text-[11px] font-semibold tabular-nums ${
                        isFound
                          ? 'text-emerald-700 dark:text-emerald-300'
                          : 'text-[#5C3A4A]/75 dark:text-[#E3AFC6]/65'
                      }`}
                    >
                      {isFound
                        ? matchedForSlot.length > 1
                          ? `${matchedForSlot.length} files`
                          : 'Ready'
                        : 'Missing'}
                    </span>
                  </div>
                );
              })}
            </div>

            <div className="mt-4 border-t border-[#141414]/15 pt-3.5 dark:border-white/10">
              <button
                type="button"
                onClick={handleExportZip}
                disabled={exportingZip || analyzing || matchedItems.length === 0 || !cleanPassport}
                className="flex min-h-[42px] w-full cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-xl border-2 border-[#141414] bg-[#0B1F3A] px-4 py-2.5 text-xs font-bold text-white shadow-[3px_3px_0_#141414] transition hover:-translate-y-0.5 hover:bg-[#16345d] disabled:cursor-not-allowed disabled:opacity-50 dark:border-[#EFE94E] dark:bg-[#EFE94E] dark:text-[#141414]"
              >
                {exportingZip ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Archive className="h-4 w-4" />
                )}
                <span>
                  {exportingZip
                    ? 'Packaging & Cleaning Up...'
                    : `Download All ${matchedItems.length} Renamed Files (ZIP)`}
                </span>
              </button>
              <p className="mt-2 text-center text-[11px] text-[#5C3A4A] dark:text-[#E3AFC6]">
                Temp scanned files are automatically deleted right after download so zero storage is used.
              </p>
            </div>
          </div>
        </aside>
      </div>

      {/* Document Preview Modal */}
      {previewState && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Preview ${previewState.title}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          onClick={() => setPreviewState(null)}
        >
          <div
            className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border-2 border-[#141414] bg-white shadow-[6px_6px_0_#141414] dark:border-[#FF8EB4]/55 dark:bg-[#23101B]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b-2 border-[#141414]/15 bg-white px-4 py-3 dark:border-[#FF8EB4]/25 dark:bg-[#2A1421]">
              <p className="truncate text-sm font-bold text-[#141414] dark:text-[#FFF0F6]">
                {previewState.title}
              </p>
              <button
                type="button"
                onClick={() => setPreviewState(null)}
                aria-label="Close preview"
                className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-[#141414] bg-white text-[#141414] hover:bg-[#FEF9D7]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-auto bg-slate-100 p-4 dark:bg-[#170B12]">
              {previewState.mimeType.startsWith('image/') ? (
                <img
                  src={previewState.objectUrl}
                  alt={previewState.title}
                  className="mx-auto max-h-[75vh] rounded-lg border border-[#141414]/20 object-contain"
                />
              ) : previewState.mimeType === 'application/pdf' ? (
                <iframe
                  title={previewState.title}
                  src={previewState.objectUrl}
                  className="h-[75vh] w-full rounded-lg border border-[#141414]/20 bg-white"
                />
              ) : (
                <div className="flex flex-col items-center justify-center py-16 text-center">
                  <FileText className="h-10 w-10 text-[#5C3A4A] dark:text-[#E3AFC6]" />
                  <p className="mt-3 text-sm font-semibold text-[#141414] dark:text-[#FFF0F6]">
                    Inline preview is available for PDF and image files.
                  </p>
                  <a
                    href={previewState.objectUrl}
                    download={previewState.title}
                    className="mt-4 inline-flex items-center gap-2 rounded-xl border-2 border-[#141414] bg-[#EFE94E] px-4 py-2 text-xs font-bold text-[#141414]"
                  >
                    <Download className="h-4 w-4" />
                    <span>Open / Download Original</span>
                  </a>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
