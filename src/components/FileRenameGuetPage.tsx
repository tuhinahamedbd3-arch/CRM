import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Archive,
  Download,
  Eye,
  FileCheck2,
  FileText,
  FolderArchive,
  FolderOpen,
  Loader2,
  RefreshCw,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { useAuth } from '../lib/authContext';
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
import {
  NORMAL_DOC_SLOTS,
  NORMAL_SLOT_MAP,
  assignNormalRenamedFilenames,
  buildNormalZipFilename,
  sanitizeNormalFolderName,
  type NormalDocSlotKey,
  type NormalScannedFileItem,
  type NormalSlotAssignment,
} from '../utils/normalFileRename';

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
  const { getFreshToken } = useAuth();

  // ================= BOX 1: GUET RENAME STATE =================
  const guetFileInputRef = useRef<HTMLInputElement | null>(null);

  const [passportNumber, setPassportNumber] = useState('');
  const [studentName, setStudentName] = useState('');
  const [majorName, setMajorName] = useState('');
  const [showGuetDownloadModal, setShowGuetDownloadModal] = useState(false);

  const [guetItems, setGuetItems] = useState<GuetScannedFileItem[]>([]);
  const [guetDragOver, setGuetDragOver] = useState(false);
  const [guetAnalyzing, setGuetAnalyzing] = useState(false);
  const [guetAnalyzeStatus, setGuetAnalyzeStatus] = useState('');
  const [guetError, setGuetError] = useState('');
  const [guetExportingZip, setGuetExportingZip] = useState(false);
  const [guetDownloadingId, setGuetDownloadingId] = useState<string | null>(null);

  // ================= BOX 2: NORMAL RENAME STATE (ZERO DB SAVE) =================
  const normalFileInputRef = useRef<HTMLInputElement | null>(null);
  const [normalFolderName, setNormalFolderName] = useState('');
  const [normalItems, setNormalItems] = useState<NormalScannedFileItem[]>([]);
  const [normalDragOver, setNormalDragOver] = useState(false);
  const [normalAnalyzing, setNormalAnalyzing] = useState(false);
  const [normalAnalyzeStatus, setNormalAnalyzeStatus] = useState('');
  const [normalError, setNormalError] = useState('');
  const [normalExportingZip, setNormalExportingZip] = useState(false);
  const [normalDownloadingId, setNormalDownloadingId] = useState<string | null>(null);

  // Shared Authenticated Preview Modal
  const [previewState, setPreviewState] = useState<{
    title: string;
    mimeType: string;
    objectUrl: string;
  } | null>(null);
  const [loadingPreviewId, setLoadingPreviewId] = useState<string | null>(null);

  const guetItemsRef = useRef<GuetScannedFileItem[]>([]);
  useEffect(() => {
    guetItemsRef.current = guetItems;
  }, [guetItems]);

  const normalItemsRef = useRef<NormalScannedFileItem[]>([]);
  useEffect(() => {
    normalItemsRef.current = normalItems;
  }, [normalItems]);

  const cleanupGuetTempKeys = useCallback(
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
        // Non-blocking cleanup
      }
    },
    [getFreshToken]
  );

  const cleanupNormalTempKeys = useCallback(
    async (keys: string[]) => {
      const tempKeys = Array.from(
        new Set(keys.filter((k) => typeof k === 'string' && k.startsWith('normal-rename/')))
      );
      if (tempKeys.length === 0) return;
      try {
        const token = await getFreshToken();
        await fetch('/api/normal-rename/cleanup', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({ storageKeys: tempKeys }),
        });
      } catch {
        // Non-blocking cleanup
      }
    },
    [getFreshToken]
  );

  useEffect(() => {
    return () => {
      const leftoverGuet = guetItemsRef.current.map((i) => i.storageKey);
      if (leftoverGuet.some((k) => k.startsWith('guet-rename/'))) {
        void cleanupGuetTempKeys(leftoverGuet);
      }
      const leftoverNormal = normalItemsRef.current.map((i) => i.storageKey);
      if (leftoverNormal.some((k) => k.startsWith('normal-rename/'))) {
        void cleanupNormalTempKeys(leftoverNormal);
      }
    };
  }, [cleanupGuetTempKeys, cleanupNormalTempKeys]);

  useEffect(() => {
    return () => {
      if (previewState?.objectUrl) {
        URL.revokeObjectURL(previewState.objectUrl);
      }
    };
  }, [previewState]);

  // ================= SHARED PREVIEW HANDLER =================
  const handlePreviewFile = async (item: {
    id: string;
    originalFileName: string;
    mimeType: string;
    previewUrl: string;
  }) => {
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

  // ================= GUET LOGIC =================

  const mergeGuetAnalyzedBatch = useCallback(
    (
      res: {
        items: GuetScannedFileItem[];
        detectedPassportNumber?: string;
        detectedStudentName?: string;
        detectedMajor?: string;
      },
      replaceExisting: boolean
    ) => {
      setGuetItems((prev) => (replaceExisting ? res.items : [...prev, ...res.items]));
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

  const handleGuetUploadAndAnalyze = async (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList || []);
    if (incoming.length === 0) return;

    setGuetError('');
    setGuetAnalyzing(true);
    setGuetAnalyzeStatus(
      `Scanning ${incoming.length} file${incoming.length === 1 ? '' : 's'} for GUET slots...`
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
      mergeGuetAnalyzedBatch(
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
        `GUET: Identified ${matchedCount} of ${analyzedItems.length} file(s).`,
        'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to scan uploaded files.';
      setGuetError(msg);
      onNotify(msg, 'error');
    } finally {
      setGuetAnalyzing(false);
      setGuetAnalyzeStatus('');
      if (guetFileInputRef.current) guetFileInputRef.current.value = '';
    }
  };

  const resetGuetBatch = useCallback(() => {
    setGuetItems([]);
    setPassportNumber('');
    setStudentName('');
    setMajorName('');
    setShowGuetDownloadModal(false);
    setGuetError('');
    setGuetAnalyzeStatus('');
  }, []);

  const handleClearGuetBatch = () => {
    const keys = guetItems.map((i) => i.storageKey);
    resetGuetBatch();
    void cleanupGuetTempKeys(keys);
  };

  const cleanPassport = sanitizePassportForFilename(passportNumber);
  const guetItemsWithNames = useMemo(
    () => assignGuetRenamedFilenames(guetItems, passportNumber, 'PASSPORT'),
    [guetItems, passportNumber]
  );

  const guetDuplicateIndexById = useMemo(() => {
    const counts = new Map<GuetDocSlotKey, number>();
    const map = new Map<string, number>();
    for (const it of guetItems) {
      if (it.guetCategory === 'unmatched') continue;
      const next = (counts.get(it.guetCategory) || 0) + 1;
      counts.set(it.guetCategory, next);
      map.set(it.id, next);
    }
    return map;
  }, [guetItems]);

  const guetMatchedItems = useMemo(
    () => guetItemsWithNames.filter((i) => i.guetCategory !== 'unmatched'),
    [guetItemsWithNames]
  );

  const guetZipPreviewName = useMemo(
    () =>
      buildGuetZipFilename({
        passportNumber: cleanPassport || 'PASSPORT',
        studentName,
        majorName,
      }),
    [cleanPassport, studentName, majorName]
  );

  const handleGuetDownloadSingle = async (
    item: GuetScannedFileItem & { renamedFileName: string | null }
  ) => {
    if (!cleanPassport) {
      onNotify('Enter or scan the Passport Number first.', 'error');
      return;
    }
    if (item.guetCategory === 'unmatched') return;

    setGuetDownloadingId(item.id);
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
          duplicateIndex: guetDuplicateIndexById.get(item.id) || 1,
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
      setGuetDownloadingId(null);
    }
  };

  const handleGuetExportZip = async () => {
    if (!cleanPassport) {
      onNotify('Passport Number is required before exporting the GUET ZIP.', 'error');
      return;
    }
    if (guetMatchedItems.length === 0) {
      onNotify('No identified GUET documents found to export.', 'error');
      return;
    }

    setGuetExportingZip(true);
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
          items: guetMatchedItems.map((it) => ({
            storageKey: it.storageKey,
            originalFileName: it.originalFileName,
            guetCategory: it.guetCategory,
          })),
          cleanupStorageKeys: guetItems.map((it) => it.storageKey),
        }),
      });

      if (!resp.ok) {
        const errJson = await resp.json().catch(() => ({}));
        throw new Error(errJson?.error || `Export failed (HTTP ${resp.status}).`);
      }

      const exportedCount = guetMatchedItems.length;
      const blob = await resp.blob();
      const downloadName = parseFilenameFromHeader(
        resp.headers.get('X-Zip-Filename'),
        guetZipPreviewName
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = downloadName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      resetGuetBatch();
      onNotify(
        `Downloaded ${exportedCount} GUET renamed file(s) in ${downloadName}.`,
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to export GUET ZIP.', 'error');
    } finally {
      setGuetExportingZip(false);
    }
  };

  // ================= NORMAL RENAME LOGIC (NO DB SAVE) =================
  const handleNormalUploadAndAnalyze = async (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList || []);
    if (incoming.length === 0) return;

    setNormalError('');
    setNormalAnalyzing(true);
    setNormalAnalyzeStatus(
      `Scanning ${incoming.length} file${incoming.length === 1 ? '' : 's'} to identify document types...`
    );

    try {
      const formData = new FormData();
      for (const file of incoming) {
        formData.append('files', file);
      }

      const token = await getFreshToken();
      const resp = await fetch('/api/normal-rename/analyze', {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: formData,
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(json?.error || `Scan failed (HTTP ${resp.status}).`);
      }

      const analyzedItems: NormalScannedFileItem[] = Array.isArray(json.items) ? json.items : [];
      setNormalItems((prev) => [...prev, ...analyzedItems]);
      if (json.detectedStudentName) {
        setNormalFolderName((cur) => cur.trim() || json.detectedStudentName || '');
      }

      const matchedCount = analyzedItems.filter((i) => i.normalCategory !== 'unmatched').length;
      onNotify(
        `Normal Rename: Identified ${matchedCount} of ${analyzedItems.length} file(s).`,
        'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to scan uploaded files.';
      setNormalError(msg);
      onNotify(msg, 'error');
    } finally {
      setNormalAnalyzing(false);
      setNormalAnalyzeStatus('');
      if (normalFileInputRef.current) normalFileInputRef.current.value = '';
    }
  };

  const resetNormalBatch = useCallback(() => {
    setNormalItems([]);
    setNormalFolderName('');
    setNormalError('');
    setNormalAnalyzeStatus('');
  }, []);

  const handleClearNormalBatch = () => {
    const keys = normalItems.map((i) => i.storageKey);
    resetNormalBatch();
    void cleanupNormalTempKeys(keys);
  };

  const normalItemsWithNames = useMemo(
    () => assignNormalRenamedFilenames(normalItems),
    [normalItems]
  );

  const normalMatchedItems = useMemo(
    () => normalItemsWithNames.filter((i) => i.normalCategory !== 'unmatched'),
    [normalItemsWithNames]
  );

  const effectiveNormalFolder = sanitizeNormalFolderName(normalFolderName);
  const normalZipPreviewName = useMemo(
    () => buildNormalZipFilename(normalFolderName),
    [normalFolderName]
  );

  const handleNormalDownloadSingle = async (
    item: NormalScannedFileItem & { renamedFileName: string | null }
  ) => {
    if (item.normalCategory === 'unmatched') return;
    setNormalDownloadingId(item.id);
    try {
      const token = await getFreshToken();
      const resp = await fetch('/api/normal-rename/download-single', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          storageKey: item.storageKey,
          originalFileName: item.originalFileName,
          normalCategory: item.normalCategory,
          renamedFileName: item.renamedFileName,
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
      setNormalDownloadingId(null);
    }
  };

  const handleNormalExportZip = async () => {
    if (normalMatchedItems.length === 0) {
      onNotify('No identified documents found to download.', 'error');
      return;
    }

    setNormalExportingZip(true);
    try {
      const token = await getFreshToken();
      const resp = await fetch('/api/normal-rename/export-zip', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          folderName: normalFolderName,
          items: normalMatchedItems.map((it) => ({
            storageKey: it.storageKey,
            originalFileName: it.originalFileName,
            normalCategory: it.normalCategory,
          })),
          cleanupStorageKeys: normalItems.map((it) => it.storageKey),
        }),
      });

      if (!resp.ok) {
        const errJson = await resp.json().catch(() => ({}));
        throw new Error(errJson?.error || `Download failed (HTTP ${resp.status}).`);
      }

      const exportedCount = normalMatchedItems.length;
      const blob = await resp.blob();
      const downloadName = parseFilenameFromHeader(
        resp.headers.get('X-Zip-Filename'),
        normalZipPreviewName
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = downloadName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      resetNormalBatch();
      onNotify(
        `Downloaded ${exportedCount} numbered file(s) inside folder "${effectiveNormalFolder}" (${downloadName}).`,
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to download renamed folder.', 'error');
    } finally {
      setNormalExportingZip(false);
    }
  };

  const handleOpenGuetDownloadModal = () => {
    if (guetMatchedItems.length === 0) {
      onNotify('No identified GUET documents found to export.', 'error');
      return;
    }
    setShowGuetDownloadModal(true);
  };

  return (
    <div className="space-y-5">
      {/* Minimal Page Header */}
      <div>
        <h1 className="font-serif-display text-2xl font-bold text-[#1E293B] sm:text-3xl dark:text-[#FFF0F6]">
          File Rename Workspace
        </h1>
      </div>

      {/* Clean Side-by-Side 2-Box Workspace */}
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
        {/* ================= BOX 1: GUET FILE RENAME ================= */}
        <section className="neu-card space-y-4 rounded-3xl p-5">
          {/* Box 1 Header */}
          <div className="flex items-center justify-between gap-3 border-b border-[#CBD5E1]/70 pb-3.5 dark:border-white/10">
            <h2 className="font-serif-display truncate text-lg font-bold text-[#1E293B] sm:text-xl dark:text-[#FFF0F6]">
              GUET File Rename
            </h2>

            <div className="flex shrink-0 items-center gap-2">
              {guetItems.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearGuetBatch}
                  disabled={guetAnalyzing || guetExportingZip}
                  className="neu-pill inline-flex min-h-[36px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-1.5 text-xs font-semibold text-[#1E293B] transition hover:text-[#2563EB] disabled:cursor-not-allowed disabled:opacity-50 dark:text-[#FFF0F6]"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Clear</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleOpenGuetDownloadModal}
                disabled={guetExportingZip || guetAnalyzing || guetMatchedItems.length === 0}
                className="inline-flex min-h-[36px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl border border-white/60 bg-[#EFE94E] px-3.5 py-1.5 text-xs font-bold text-[#141414] shadow-[3px_3px_8px_rgba(145,160,185,0.42)] transition hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50 dark:border-white/15"
              >
                {guetExportingZip ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Archive className="h-3.5 w-3.5" />
                )}
                <span>
                  {guetExportingZip ? 'Building...' : `Download ZIP (${guetMatchedItems.length})`}
                </span>
              </button>
            </div>
          </div>

          {/* Box 1 Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setGuetDragOver(true);
            }}
            onDragLeave={() => setGuetDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setGuetDragOver(false);
              if (e.dataTransfer?.files?.length) {
                void handleGuetUploadAndAnalyze(e.dataTransfer.files);
              }
            }}
            className={`flex flex-col items-center gap-2.5 rounded-2xl border-2 border-dashed p-5 text-center transition ${
              guetDragOver
                ? 'border-[#2563EB] bg-[#2563EB]/5 dark:border-[#EFE94E]'
                : 'border-[#94A3B8]/55 dark:border-[#FF8EB4]/35'
            }`}
          >
            <input
              ref={guetFileInputRef}
              type="file"
              multiple
              accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.txt,.zip"
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) {
                  void handleGuetUploadAndAnalyze(e.target.files);
                }
              }}
            />
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#EFE94E] text-[#141414] shadow-xs">
                {guetAnalyzing ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <UploadCloud className="h-4 w-4" />
                )}
              </div>
              <div className="text-left">
                <p className="text-xs font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                  {guetAnalyzing
                    ? 'Scanning & Classifying GUET Files...'
                    : 'Drop GUET Student Files or ZIP Here'}
                </p>
                <p className="text-[11px] text-[#475569] dark:text-[#E3AFC6]">
                  {guetAnalyzing
                    ? guetAnalyzeStatus
                    : 'PDF, JPG, PNG, DOCX, or .zip'}
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={guetAnalyzing}
              onClick={() => guetFileInputRef.current?.click()}
              className="neu-pill inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 py-1.5 text-xs font-bold text-[#2563EB] transition hover:brightness-98 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-[#EFE94E] dark:text-[#141414]"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              <span>{guetItems.length > 0 ? 'Add More GUET Files' : 'Select GUET Files'}</span>
            </button>
          </div>

          {guetError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-red-300 bg-red-50/90 px-3 py-2 text-xs font-semibold text-red-900 dark:border-red-500/50 dark:bg-red-950/40 dark:text-red-200"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{guetError}</span>
            </div>
          )}

          {/* Box 1 Scanned Files Mapping (hidden when empty) */}
          {guetItemsWithNames.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-[#1E293B] dark:text-[#FFE4EF]">
                  Identified GUET Files ({guetItemsWithNames.length})
                </span>
                <span className="text-[11px] font-medium text-[#475569] dark:text-[#E3AFC6]">
                  <b className="tabular-nums text-[#1E293B] dark:text-[#FFF0F6]">
                    {guetMatchedItems.length}
                  </b>{' '}
                  ready for ZIP
                </span>
              </div>

              <div className="max-h-[460px] space-y-2.5 overflow-y-auto pr-1">
                {guetItemsWithNames.map((item) => {
                  const isMatched = item.guetCategory !== 'unmatched';
                  const spec = isMatched
                    ? GUET_SLOT_MAP[item.guetCategory as GuetDocSlotKey]
                    : null;

                  return (
                    <div
                      key={item.id}
                      className={`rounded-2xl p-3 transition ${
                        isMatched ? 'neu-inset' : 'neu-inset opacity-75'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#475569] dark:text-[#E3AFC6]">
                            <span className="truncate font-semibold text-[#1E293B] dark:text-[#FFF0F6]">
                              {item.originalFileName}
                            </span>
                            <span>·</span>
                            <span className="tabular-nums">
                              {formatBytesCompact(item.fileSizeBytes)}
                            </span>
                            {item.isTranslation && (
                              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
                                Translation
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-[#475569] dark:text-[#E3AFC6]">
                            {item.reason}
                          </p>
                          {isMatched && item.renamedFileName ? (
                            <div className="flex flex-wrap items-center gap-1.5 rounded-xl bg-white/90 px-2.5 py-1 text-[11px] text-[#1E293B] dark:bg-[#24111C] dark:text-[#EFE94E]">
                              <FileCheck2 className="h-3.5 w-3.5 shrink-0 text-[#2563EB] dark:text-[#EFE94E]" />
                              <span className="font-mono font-bold break-all">
                                {item.renamedFileName}
                              </span>
                              {spec && (
                                <span className="ml-auto text-[10px] font-semibold text-[#475569] dark:text-[#E3AFC6]">
                                  #{spec.index}
                                </span>
                              )}
                            </div>
                          ) : (
                            <p className="text-[11px] font-medium text-[#475569] dark:text-[#E3AFC6]">
                              Unmatched — skipped from GUET ZIP
                            </p>
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handlePreviewFile(item)}
                            disabled={loadingPreviewId === item.id}
                            title="Preview original file"
                            className="neu-pill inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl text-[#1E293B] hover:text-[#2563EB] dark:text-[#FFF0F6]"
                          >
                            {loadingPreviewId === item.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Eye className="h-3.5 w-3.5" />
                            )}
                          </button>
                          {isMatched && (
                            <button
                              type="button"
                              onClick={() => {
                                if (!cleanPassport) {
                                  setShowGuetDownloadModal(true);
                                  return;
                                }
                                void handleGuetDownloadSingle(item);
                              }}
                              disabled={guetDownloadingId === item.id}
                              title="Download single renamed file"
                              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl bg-[#EFE94E] text-[#141414] shadow-xs hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-45"
                            >
                              {guetDownloadingId === item.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Download className="h-3.5 w-3.5" />
                              )}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setGuetItems((prev) => prev.filter((x) => x.id !== item.id));
                              void cleanupGuetTempKeys([item.storageKey]);
                            }}
                            title="Remove file"
                            className="neu-pill inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl text-[#475569] hover:text-red-600 dark:text-[#E3AFC6]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="mt-2 flex items-center gap-2 border-t border-[#CBD5E1]/50 pt-2 dark:border-white/10">
                        <label
                          htmlFor={`guet-slot-${item.id}`}
                          className="shrink-0 text-[10px] font-bold uppercase tracking-wider text-[#475569] dark:text-[#E3AFC6]"
                        >
                          Slot:
                        </label>
                        <select
                          id={`guet-slot-${item.id}`}
                          value={item.guetCategory}
                          onChange={(e) => {
                            const next = e.target.value as GuetSlotAssignment;
                            setGuetItems((prev) =>
                              prev.map((x) => (x.id === item.id ? { ...x, guetCategory: next } : x))
                            );
                          }}
                          className="min-w-0 flex-1 rounded-xl bg-white px-2.5 py-1 text-xs font-semibold text-[#1E293B] focus:outline-none dark:bg-[#24111C] dark:text-[#FFF0F6]"
                        >
                          <option value="unmatched">Unmatched — Skip</option>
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
            </div>
          )}
        </section>

        {/* ================= BOX 2: NORMAL FILE RENAME ================= */}
        <section className="neu-card space-y-4 rounded-3xl p-5">
          {/* Box 2 Header */}
          <div className="flex items-center justify-between gap-3 border-b border-[#CBD5E1]/70 pb-3.5 dark:border-white/10">
            <h2 className="font-serif-display truncate text-lg font-bold text-[#1E293B] sm:text-xl dark:text-[#FFF0F6]">
              Normal File Rename
            </h2>

            <div className="flex shrink-0 items-center gap-2">
              {normalItems.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearNormalBatch}
                  disabled={normalAnalyzing || normalExportingZip}
                  className="neu-pill inline-flex min-h-[36px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-1.5 text-xs font-semibold text-[#1E293B] transition hover:text-[#2563EB] disabled:cursor-not-allowed disabled:opacity-50 dark:text-[#FFF0F6]"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Clear</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleNormalExportZip}
                disabled={
                  normalExportingZip || normalAnalyzing || normalMatchedItems.length === 0
                }
                className="inline-flex min-h-[36px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl border border-white/60 bg-[#2563EB] px-3.5 py-1.5 text-xs font-bold text-white shadow-[3px_3px_8px_rgba(145,160,185,0.42)] transition hover:bg-[#1d4ed8] disabled:cursor-not-allowed disabled:opacity-50 dark:border-transparent dark:bg-[#EFE94E] dark:text-[#141414]"
              >
                {normalExportingZip ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FolderArchive className="h-3.5 w-3.5" />
                )}
                <span>
                  {normalExportingZip
                    ? 'Packing Folder...'
                    : `Download Folder (${normalMatchedItems.length})`}
                </span>
              </button>
            </div>
          </div>

          {/* Box 2 Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setNormalDragOver(true);
            }}
            onDragLeave={() => setNormalDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setNormalDragOver(false);
              if (e.dataTransfer?.files?.length) {
                void handleNormalUploadAndAnalyze(e.dataTransfer.files);
              }
            }}
            className={`flex flex-col items-center gap-2.5 rounded-2xl border-2 border-dashed p-5 text-center transition ${
              normalDragOver
                ? 'border-[#2563EB] bg-[#2563EB]/5 dark:border-[#EFE94E]'
                : 'border-[#94A3B8]/55 dark:border-[#FF8EB4]/35'
            }`}
          >
            <input
              ref={normalFileInputRef}
              type="file"
              multiple
              accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.txt,.mp4,.mov,.webm,.mkv,.avi,.m4v,.zip"
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) {
                  void handleNormalUploadAndAnalyze(e.target.files);
                }
              }}
            />
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#2563EB] text-white shadow-xs dark:bg-[#EFE94E] dark:text-[#141414]">
                {normalAnalyzing ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <UploadCloud className="h-4 w-4" />
                )}
              </div>
              <div className="text-left">
                <p className="text-xs font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                  {normalAnalyzing
                    ? 'AI Identifying All Documents...'
                    : 'Drop Documents, Videos, or ZIP Here'}
                </p>
                <p className="text-[11px] text-[#475569] dark:text-[#E3AFC6]">
                  {normalAnalyzing
                    ? normalAnalyzeStatus
                    : 'PDF, JPG, PNG, DOCX, MP4/MOV, or .zip'}
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={normalAnalyzing}
              onClick={() => normalFileInputRef.current?.click()}
              className="neu-pill inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 py-1.5 text-xs font-bold text-[#2563EB] transition hover:brightness-98 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-[#EFE94E] dark:text-[#141414]"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              <span>
                {normalItems.length > 0 ? 'Add More Documents' : 'Select Documents / Videos'}
              </span>
            </button>
          </div>

          {normalError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-red-300 bg-red-50/90 px-3 py-2 text-xs font-semibold text-red-900 dark:border-red-500/50 dark:bg-red-950/40 dark:text-red-200"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{normalError}</span>
            </div>
          )}

          {/* Box 2 Scanned Files Mapping (hidden when empty) */}
          {normalItemsWithNames.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-[#1E293B] dark:text-[#FFE4EF]">
                  Identified Numbered Files ({normalItemsWithNames.length})
                </span>
                <span className="text-[11px] font-medium text-[#475569] dark:text-[#E3AFC6]">
                  <b className="tabular-nums text-[#1E293B] dark:text-[#FFF0F6]">
                    {normalMatchedItems.length}
                  </b>{' '}
                  ready in folder
                </span>
              </div>

              <div className="max-h-[460px] space-y-2.5 overflow-y-auto pr-1">
                {normalItemsWithNames.map((item) => {
                  const isMatched = item.normalCategory !== 'unmatched';
                  const spec = isMatched
                    ? NORMAL_SLOT_MAP[item.normalCategory as NormalDocSlotKey]
                    : null;

                  return (
                    <div
                      key={item.id}
                      className={`rounded-2xl p-3 transition ${
                        isMatched ? 'neu-inset' : 'neu-inset opacity-75'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#475569] dark:text-[#E3AFC6]">
                            <span className="truncate font-semibold text-[#1E293B] dark:text-[#FFF0F6]">
                              {item.originalFileName}
                            </span>
                            <span>·</span>
                            <span className="tabular-nums">
                              {formatBytesCompact(item.fileSizeBytes)}
                            </span>
                            {item.isTranslation && (
                              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
                                Translated
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-[#475569] dark:text-[#E3AFC6]">
                            {item.reason}
                          </p>
                          {isMatched && item.renamedFileName ? (
                            <div className="flex flex-wrap items-center gap-1.5 rounded-xl bg-white/90 px-2.5 py-1 text-[11px] text-[#1E293B] dark:bg-[#24111C] dark:text-[#EFE94E]">
                              <FileCheck2 className="h-3.5 w-3.5 shrink-0 text-[#2563EB] dark:text-[#EFE94E]" />
                              <span className="font-mono font-bold break-all">
                                {item.renamedFileName}
                              </span>
                              {spec && (
                                <span className="ml-auto text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                                  Matched
                                </span>
                              )}
                            </div>
                          ) : (
                            <p className="text-[11px] font-medium text-[#475569] dark:text-[#E3AFC6]">
                              Unmatched — choose a document type below or leave skipped
                            </p>
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handlePreviewFile(item)}
                            disabled={loadingPreviewId === item.id}
                            title="Preview original file"
                            className="neu-pill inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl text-[#1E293B] hover:text-[#2563EB] dark:text-[#FFF0F6]"
                          >
                            {loadingPreviewId === item.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Eye className="h-3.5 w-3.5" />
                            )}
                          </button>
                          {isMatched && (
                            <button
                              type="button"
                              onClick={() => void handleNormalDownloadSingle(item)}
                              disabled={normalDownloadingId === item.id}
                              title="Download single renamed file"
                              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl bg-[#2563EB] text-white shadow-xs hover:bg-[#1d4ed8] dark:bg-[#EFE94E] dark:text-[#141414]"
                            >
                              {normalDownloadingId === item.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Download className="h-3.5 w-3.5" />
                              )}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setNormalItems((prev) => prev.filter((x) => x.id !== item.id));
                              void cleanupNormalTempKeys([item.storageKey]);
                            }}
                            title="Remove file"
                            className="neu-pill inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl text-[#475569] hover:text-red-600 dark:text-[#E3AFC6]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="mt-2 flex items-center gap-2 border-t border-[#CBD5E1]/50 pt-2 dark:border-white/10">
                        <label
                          htmlFor={`normal-slot-${item.id}`}
                          className="shrink-0 text-[10px] font-bold uppercase tracking-wider text-[#475569] dark:text-[#E3AFC6]"
                        >
                          Doc Type:
                        </label>
                        <select
                          id={`normal-slot-${item.id}`}
                          value={item.normalCategory}
                          onChange={(e) => {
                            const next = e.target.value as NormalSlotAssignment;
                            setNormalItems((prev) =>
                              prev.map((x) =>
                                x.id === item.id ? { ...x, normalCategory: next } : x
                              )
                            );
                          }}
                          className="min-w-0 flex-1 rounded-xl bg-white px-2.5 py-1 text-xs font-semibold text-[#1E293B] focus:outline-none dark:bg-[#24111C] dark:text-[#FFF0F6]"
                        >
                          <option value="unmatched">Unmatched — Skip</option>
                          {NORMAL_DOC_SLOTS.map((s) => (
                            <option key={s.key} value={s.key}>
                              {s.targetName}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* GUET Download ZIP Modal (Passport No., Student Name, Major) */}
      {showGuetDownloadModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Download GUET ZIP"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => {
            if (!guetExportingZip) setShowGuetDownloadModal(false);
          }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleGuetExportZip();
            }}
            onClick={(e) => e.stopPropagation()}
            className="neu-card w-full max-w-md space-y-4 rounded-3xl p-5"
          >
            <div className="flex items-center justify-between gap-3 border-b border-[#CBD5E1]/70 pb-3 dark:border-white/10">
              <h3 className="font-serif-display text-lg font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                Download GUET ZIP
              </h3>
              <button
                type="button"
                disabled={guetExportingZip}
                onClick={() => setShowGuetDownloadModal(false)}
                aria-label="Close download dialog"
                className="neu-pill flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-xl text-[#1E293B] hover:text-[#2563EB] disabled:opacity-50 dark:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label
                  htmlFor="guet-modal-passport"
                  className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-[#475569] dark:text-[#E3AFC6]"
                >
                  Passport No. *
                </label>
                <input
                  id="guet-modal-passport"
                  type="text"
                  required
                  autoFocus
                  value={passportNumber}
                  onChange={(e) => setPassportNumber(e.target.value.toUpperCase())}
                  placeholder="A078885964"
                  className="neu-inset w-full rounded-xl px-3 py-2 font-mono text-xs font-bold text-[#1E293B] placeholder:font-sans placeholder:font-normal placeholder:text-slate-400 focus:outline-none dark:text-[#FFF0F6]"
                />
              </div>
              <div>
                <label
                  htmlFor="guet-modal-name"
                  className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-[#475569] dark:text-[#E3AFC6]"
                >
                  Student Name
                </label>
                <input
                  id="guet-modal-name"
                  type="text"
                  value={studentName}
                  onChange={(e) => setStudentName(e.target.value.toUpperCase())}
                  placeholder="RAHMAN TANVIR"
                  className="neu-inset w-full rounded-xl px-3 py-2 text-xs font-semibold text-[#1E293B] placeholder:font-normal placeholder:text-slate-400 focus:outline-none dark:text-[#FFF0F6]"
                />
              </div>
              <div>
                <label
                  htmlFor="guet-modal-major"
                  className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-[#475569] dark:text-[#E3AFC6]"
                >
                  Major
                </label>
                <input
                  id="guet-modal-major"
                  type="text"
                  value={majorName}
                  onChange={(e) => setMajorName(e.target.value.toUpperCase())}
                  placeholder="COMPUTER SCIENCE"
                  className="neu-inset w-full rounded-xl px-3 py-2 text-xs font-semibold text-[#1E293B] placeholder:font-normal placeholder:text-slate-400 focus:outline-none dark:text-[#FFF0F6]"
                />
              </div>

              <div className="flex items-center gap-2 rounded-xl bg-white/80 px-3 py-2 text-[11px] text-[#1E293B] dark:bg-[#24111C] dark:text-[#F5EE9D]">
                <Archive className="h-3.5 w-3.5 shrink-0 text-[#2563EB] dark:text-[#EFE94E]" />
                <span className="truncate font-mono font-bold">{guetZipPreviewName}</span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={guetExportingZip}
                onClick={() => setShowGuetDownloadModal(false)}
                className="neu-pill inline-flex min-h-[38px] cursor-pointer items-center justify-center rounded-xl px-4 py-2 text-xs font-semibold text-[#1E293B] disabled:opacity-50 dark:text-[#FFF0F6]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={guetExportingZip || !cleanPassport || guetMatchedItems.length === 0}
                className="inline-flex min-h-[38px] cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-white/60 bg-[#EFE94E] px-4 py-2 text-xs font-bold text-[#141414] shadow-[3px_3px_8px_rgba(145,160,185,0.42)] transition hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50 dark:border-white/15"
              >
                {guetExportingZip ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                <span>{guetExportingZip ? 'Building ZIP...' : 'Download ZIP'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Shared Document / Video Preview Modal */}
      {previewState && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Preview ${previewState.title}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setPreviewState(null)}
        >
          <div
            className="neu-card flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-[#CBD5E1]/70 px-5 py-3.5 dark:border-white/10">
              <p className="truncate text-sm font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                {previewState.title}
              </p>
              <button
                type="button"
                onClick={() => setPreviewState(null)}
                aria-label="Close preview"
                className="neu-pill flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-xl text-[#1E293B] hover:text-[#2563EB] dark:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-auto bg-white p-4 dark:bg-[#170B12]">
              {previewState.mimeType.startsWith('image/') ? (
                <img
                  src={previewState.objectUrl}
                  alt={previewState.title}
                  className="mx-auto max-h-[75vh] rounded-xl object-contain shadow-md"
                />
              ) : previewState.mimeType === 'application/pdf' ? (
                <iframe
                  title={previewState.title}
                  src={previewState.objectUrl}
                  className="h-[75vh] w-full rounded-xl bg-white shadow-md"
                />
              ) : previewState.mimeType.startsWith('video/') ? (
                <video
                  src={previewState.objectUrl}
                  controls
                  className="mx-auto max-h-[75vh] w-full rounded-xl bg-black shadow-md"
                />
              ) : (
                <div className="flex flex-col items-center justify-center py-16 text-center">
                  <FileText className="h-10 w-10 text-[#475569] dark:text-[#E3AFC6]" />
                  <p className="mt-3 text-sm font-semibold text-[#1E293B] dark:text-[#FFF0F6]">
                    Inline preview is available for PDF, image, and video files.
                  </p>
                  <a
                    href={previewState.objectUrl}
                    download={previewState.title}
                    className="mt-4 inline-flex items-center gap-2 rounded-xl border border-white/60 bg-[#EFE94E] px-4 py-2 text-xs font-bold text-[#141414] shadow-[4px_4px_10px_rgba(145,160,185,0.45)]"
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
