import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  CheckCircle2,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  KeyRound,
  Loader2,
  Lock,
  Save,
  Search,
  Sparkles,
  UploadCloud,
  X,
} from 'lucide-react';
import { useAuth } from '../lib/authContext';

interface UniversityVaultRow {
  id: number;
  name: string;
  country: string;
  city: string;
  defaultPortalUrl: string;
  hasCredentials: boolean;
  notes: string;
  extraMeta: Record<string, string>;
  additionalAccountsCount: number;
  updatedAt: string;
}

interface RevealedUniversityVault {
  id: number;
  name: string;
  portalUrl: string;
  username: string;
  password: string;
  notes: string;
  extraMeta: Record<string, string>;
  additionalAccounts: Array<{
    label: string;
    portalUrl: string;
    username: string;
    password: string;
    notes: string;
  }>;
}

interface ExcelImportSummary {
  fileName: string;
  createdCount: number;
  updatedCount: number;
  totalImported: number;
  totalDataRowsScanned: number;
  skippedRows: number;
  sheetsProcessed: string[];
  detectedMappings: Array<{
    sheetName: string;
    headerRowNumber: number;
    mappedColumns: Record<string, string>;
    extraColumns: string[];
  }>;
  warnings: string[];
}

interface UniversityVaultModalProps {
  open: boolean;
  onClose: () => void;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export function UniversityVaultModal({
  open,
  onClose,
  onNotify,
}: UniversityVaultModalProps) {
  const { apiFetch, staffUser } = useAuth();
  const isAdmin = staffUser?.role === 'admin';
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [rows, setRows] = useState<UniversityVaultRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [search, setSearch] = useState('');
  const [importSummary, setImportSummary] = useState<ExcelImportSummary | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  const [revealedById, setRevealedById] = useState<Record<number, RevealedUniversityVault>>({});
  const [revealingId, setRevealingId] = useState<number | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editForm, setEditForm] = useState({
    portalUrl: '',
    username: '',
    password: '',
    notes: '',
  });
  const [savingEdit, setSavingEdit] = useState(false);

  const loadVault = useCallback(async () => {
    if (!open || !isAdmin) return;
    setLoading(true);
    try {
      const res = await apiFetch<{ universities: UniversityVaultRow[] }>(
        '/api/admin/universities/vault'
      );
      setRows(res.universities);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Unable to load university portal vault.',
        'error'
      );
    } finally {
      setLoading(false);
    }
  }, [open, isAdmin, apiFetch, onNotify]);

  useEffect(() => {
    if (open) {
      void loadVault();
    }
  }, [open, loadVault]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const sorted = [...rows].sort((a, b) => {
      if (a.hasCredentials !== b.hasCredentials) return a.hasCredentials ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    if (!q) return sorted;
    return sorted.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.defaultPortalUrl.toLowerCase().includes(q) ||
        r.notes.toLowerCase().includes(q)
    );
  }, [rows, search]);

  async function handleExcelFile(file: File) {
    setImportError(null);
    setImportSummary(null);
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('file', file, file.name);
      const res = await apiFetch<ExcelImportSummary>(
        '/api/admin/universities/import-excel',
        {
          method: 'POST',
          body: formData,
        }
      );
      setImportSummary(res);
      setRevealedById({});
      onNotify(
        `Excel analyzed: ${res.totalImported} universities synced (${res.createdCount} new, ${res.updatedCount} updated)`,
        'success'
      );
      await loadVault();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Excel import failed.';
      setImportError(msg);
      onNotify(msg, 'error');
    } finally {
      setUploading(false);
    }
  }

  async function handleToggleReveal(id: number) {
    if (revealedById[id]) {
      setRevealedById((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      return;
    }

    setRevealingId(id);
    try {
      const res = await apiFetch<RevealedUniversityVault>(
        `/api/admin/universities/${id}/reveal-vault`,
        { method: 'POST' }
      );
      setRevealedById((prev) => ({ ...prev, [id]: res }));
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Unable to reveal credentials.',
        'error'
      );
    } finally {
      setRevealingId(null);
    }
  }

  async function handleStartEdit(row: UniversityVaultRow) {
    setEditingId(row.id);
    let current = revealedById[row.id];
    if (!current) {
      try {
        current = await apiFetch<RevealedUniversityVault>(
          `/api/admin/universities/${row.id}/reveal-vault`,
          { method: 'POST' }
        );
        setRevealedById((prev) => ({ ...prev, [row.id]: current! }));
      } catch {
        // Fallback to blank password if reveal failed
      }
    }
    setEditForm({
      portalUrl: current?.portalUrl || row.defaultPortalUrl || '',
      username: current?.username || '',
      password: current?.password || '',
      notes: current?.notes || row.notes || '',
    });
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingId) return;
    setSavingEdit(true);
    try {
      await apiFetch(`/api/admin/universities/${editingId}/vault`, {
        method: 'PUT',
        body: JSON.stringify(editForm),
      });
      onNotify('University portal entry updated.', 'success');
      setEditingId(null);
      setRevealedById((prev) => {
        const next = { ...prev };
        delete next[editingId];
        return next;
      });
      await loadVault();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update entry.', 'error');
    } finally {
      setSavingEdit(false);
    }
  }

  function downloadSampleCsv() {
    const csv = [
      'University Name,Portal Link,User ID,Password,Note,Intake',
      'Jiangsu University,http://admission.ujs.edu.cn,agency_ujs@example.com,Ujs@2026,Keep passport PDF under 2MB; enter CAPTCHA manually,September 2026',
      'Zhejiang University,https://isadmissions.zju.edu.cn/,agency_zju@example.com,Zju#2026,CSC & Self-funded portal,September 2026',
      'Tsinghua University,https://gradadmission.tsinghua.edu.cn/,agency_thu@example.com,Thu!2026,Upload notarized transcript,September 2026',
    ].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'university-portals-template.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function copyText(label: string, val: string) {
    if (!val) return;
    void navigator.clipboard?.writeText(val);
    onNotify(`${label} copied`, 'info');
  }

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#141414]/65 p-4 backdrop-blur-xs"
        >
          <motion.div
            initial={{ scale: 0.96, opacity: 0, y: 10 }}
            animate={{ scale: 1, opacity: 1, y: 0 }}
            exit={{ scale: 0.96, opacity: 0, y: 10 }}
            className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border-2 border-[#141414] bg-white shadow-[6px_6px_0_#141414] dark:border-[#FF8EB4]/55 dark:bg-[#2A1421]"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-4 border-b-2 border-[#141414] bg-white px-6 py-4 text-[#141414] dark:border-[#FF8EB4]/40">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl border-2 border-[#141414] bg-[#EFE94E] text-[#141414]">
                  <Lock className="h-5 w-5" />
                </div>
                <div>
                  <p className="inline-block rounded border border-[#141414] bg-[#EFE94E] px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.16em] text-[#141414]">
                    Hidden Agency Vault • Shortcut: Ctrl+Shift+U
                  </p>
                  <h2 className="font-serif-display mt-0.5 text-lg font-bold">
                    University Portal Credentials Excel Importer
                  </h2>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close hidden university vault"
                className="rounded-lg border border-[#141414] bg-white p-1.5 text-[#141414] hover:bg-[#FEF9D7]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {!isAdmin ? (
              <div className="p-8 text-center text-sm text-[#2E1320] dark:text-[#E3AFC6]">
                Admin privileges are required to view or upload the master university Excel vault.
              </div>
            ) : (
              <div className="flex-1 space-y-5 overflow-y-auto p-6">
                {/* Upload Drop Zone */}
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragActive(true);
                  }}
                  onDragLeave={() => setDragActive(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragActive(false);
                    const f = e.dataTransfer.files?.[0];
                    if (f) void handleExcelFile(f);
                  }}
                  className={`rounded-2xl border-2 border-dashed p-6 transition ${
                    dragActive
                      ? 'border-[#141414] bg-[#F5EE9D]/80'
                      : 'border-[#141414]/35 bg-white dark:border-white/20 dark:bg-[#190C14]'
                  }`}
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".xlsx,.csv,.txt"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleExcelFile(f);
                      e.target.value = '';
                    }}
                  />

                  <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
                    <div className="flex items-start gap-3">
                      <div className="rounded-xl bg-[#0B1F3A] p-3 text-[#EFE94E]">
                        {uploading ? (
                          <Loader2 className="h-6 w-6 animate-spin" />
                        ) : (
                          <FileSpreadsheet className="h-6 w-6" />
                        )}
                      </div>
                      <div>
                        <h3 className="text-sm font-bold text-[#141414] dark:text-[#FFF0F6]">
                          Upload University Portal Excel (.xlsx or .csv)
                        </h3>
                        <p className="mt-0.5 text-xs text-[#2E1320] dark:text-[#E3AFC6]">
                          Columns are analyzed automatically: University Name, Portal Link (including embedded hyperlinks), User ID, Password, Notes, and extra columns. All logins are encrypted with AES-256-GCM and auto-applied whenever you click Apply.
                        </p>
                      </div>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={downloadSampleCsv}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#141414]/30 bg-white px-3 py-2 text-xs font-semibold text-[#141414] hover:bg-slate-50 dark:border-white/15 dark:bg-[#2A1421] dark:text-white"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Sample CSV
                      </button>
                      <button
                        type="button"
                        disabled={uploading}
                        onClick={() => fileInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B1F3A] px-4 py-2 text-xs font-semibold text-white shadow hover:bg-[#16345d] disabled:opacity-60 dark:bg-[#FF8EB4] dark:text-[#141414]"
                      >
                        <UploadCloud className="h-4 w-4" />
                        {uploading ? 'Analyzing Excel...' : 'Upload Excel'}
                      </button>
                    </div>
                  </div>
                </div>

                {importError && (
                  <div className="rounded-xl border border-red-300 bg-red-50 p-3 text-xs text-red-800 dark:border-red-500/40 dark:bg-red-950/30 dark:text-red-200">
                    {importError}
                  </div>
                )}

                {importSummary && (
                  <div className="space-y-2 rounded-xl border border-emerald-300 bg-emerald-50/80 p-4 text-xs text-emerald-950 dark:border-emerald-500/40 dark:bg-emerald-950/25 dark:text-emerald-100">
                    <div className="flex items-center gap-2 font-bold">
                      <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                      Analyzed &ldquo;{importSummary.fileName}&rdquo; — {importSummary.totalImported}{' '}
                      universities saved ({importSummary.createdCount} new, {importSummary.updatedCount}{' '}
                      updated)
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {importSummary.detectedMappings.map((m) => (
                        <div
                          key={m.sheetName}
                          className="rounded-lg bg-white shadow-[3px_3px_0_#141414] px-2.5 py-1.5 text-[11px] dark:bg-[#2A1421]"
                        >
                          <span className="font-semibold">Sheet: {m.sheetName}</span> • Mapped:{' '}
                          {Object.entries(m.mappedColumns)
                            .map(([k, v]) => `${k}←"${v}"`)
                            .join(', ')}
                          {m.extraColumns.length > 0 && (
                            <span className="text-[#2E1320] dark:text-[#E3AFC6]">
                              {' '}
                              • Extra: {m.extraColumns.join(', ')}
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Quick Edit Form */}
                {editingId !== null && (
                  <form
                    onSubmit={handleSaveEdit}
                    className="grid grid-cols-1 gap-3 rounded-xl border border-[#141414] bg-white p-4 sm:grid-cols-2 dark:bg-[#190C14]"
                  >
                    <div className="sm:col-span-2 flex items-center justify-between">
                      <span className="text-xs font-bold text-[#141414] dark:text-[#EFE94E]">
                        Edit University Vault Entry
                      </span>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="text-xs text-[#2E1320] hover:underline"
                      >
                        Cancel
                      </button>
                    </div>
                    <input
                      type="text"
                      value={editForm.portalUrl}
                      onChange={(e) =>
                        setEditForm((p) => ({ ...p, portalUrl: e.target.value }))
                      }
                      placeholder="Portal Link (http://...)"
                      className="rounded-lg border border-[#141414]/30 bg-white px-3 py-1.5 text-xs sm:col-span-2 dark:border-white/15 dark:bg-[#2A1421]"
                    />
                    <input
                      type="text"
                      value={editForm.username}
                      onChange={(e) =>
                        setEditForm((p) => ({ ...p, username: e.target.value }))
                      }
                      placeholder="User ID / Email"
                      className="rounded-lg border border-[#141414]/30 bg-white px-3 py-1.5 text-xs dark:border-white/15 dark:bg-[#2A1421]"
                    />
                    <input
                      type="text"
                      value={editForm.password}
                      onChange={(e) =>
                        setEditForm((p) => ({ ...p, password: e.target.value }))
                      }
                      placeholder="Password"
                      className="rounded-lg border border-[#141414]/30 bg-white px-3 py-1.5 text-xs dark:border-white/15 dark:bg-[#2A1421]"
                    />
                    <input
                      type="text"
                      value={editForm.notes}
                      onChange={(e) =>
                        setEditForm((p) => ({ ...p, notes: e.target.value }))
                      }
                      placeholder="Portal Notes / Remarks"
                      className="rounded-lg border border-[#141414]/30 bg-white px-3 py-1.5 text-xs sm:col-span-2 dark:border-white/15 dark:bg-[#2A1421]"
                    />
                    <div className="sm:col-span-2 flex justify-end">
                      <button
                        type="submit"
                        disabled={savingEdit}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B1F3A] px-4 py-1.5 text-xs font-semibold text-white dark:bg-[#FF8EB4] dark:text-[#141414]"
                      >
                        <Save className="h-3.5 w-3.5" />
                        {savingEdit ? 'Saving...' : 'Save Changes'}
                      </button>
                    </div>
                  </form>
                )}

                {/* Search + Vault Table */}
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-xs font-semibold text-[#141414] dark:text-[#FFF0F6]">
                      <Sparkles className="h-4 w-4 text-[#141414]" />
                      Stored Universities ({rows.length}) •{' '}
                      <span className="text-emerald-700 dark:text-emerald-300">
                        {rows.filter((r) => r.hasCredentials).length} with encrypted credentials
                      </span>
                    </div>
                    <div className="relative w-full sm:w-64">
                      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#2E1320]" />
                      <input
                        type="text"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="Search university, link, note..."
                        className="w-full rounded-lg border border-[#141414]/30 bg-white py-1.5 pl-8 pr-3 text-xs dark:border-white/15 dark:bg-[#190C14]"
                      />
                    </div>
                  </div>

                  {loading ? (
                    <div className="h-40 animate-pulse rounded-xl bg-slate-100 dark:bg-white/10" />
                  ) : (
                    <div className="max-h-72 overflow-y-auto rounded-xl border border-[#141414]/20 dark:border-white/10">
                      <table className="w-full text-left text-xs">
                        <thead className="sticky top-0 bg-[#F5EE9D] text-[11px] font-semibold uppercase tracking-wider text-[#2E1320] dark:bg-[#190C14] dark:text-[#E3AFC6]">
                          <tr>
                            <th className="px-3 py-2.5">University</th>
                            <th className="px-3 py-2.5">Portal Link</th>
                            <th className="px-3 py-2.5">Credentials &amp; Notes</th>
                            <th className="px-3 py-2.5 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#141414]/15 dark:divide-white/10">
                          {filteredRows.map((u) => {
                            const rev = revealedById[u.id];
                            return (
                              <tr key={u.id} className="align-top hover:bg-white dark:hover:bg-white/5">
                                <td className="px-3 py-2.5">
                                  <p className="font-semibold text-[#141414] dark:text-[#FFF0F6]">
                                    {u.name}
                                  </p>
                                  <p className="text-[10px] text-[#2E1320] dark:text-[#E3AFC6]">
                                    {[u.city, u.country].filter(Boolean).join(', ')}
                                  </p>
                                </td>
                                <td className="px-3 py-2.5 max-w-[200px]">
                                  {u.defaultPortalUrl ? (
                                    <a
                                      href={u.defaultPortalUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1 break-all text-[#8F1245] hover:underline dark:text-[#EFE94E]"
                                    >
                                      <span className="truncate max-w-[175px]">
                                        {u.defaultPortalUrl}
                                      </span>
                                      <ExternalLink className="h-3 w-3 shrink-0" />
                                    </a>
                                  ) : (
                                    <span className="text-slate-400">No link</span>
                                  )}
                                </td>
                                <td className="px-3 py-2.5 space-y-1">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    {u.hasCredentials ? (
                                      <span className="inline-flex items-center gap-1 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200">
                                        <KeyRound className="h-2.5 w-2.5" />
                                        Encrypted Login Ready
                                      </span>
                                    ) : (
                                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600 dark:bg-white/10 dark:text-slate-300">
                                        No login stored
                                      </span>
                                    )}
                                    {u.additionalAccountsCount > 0 && (
                                      <span className="rounded bg-[#EFE94E] px-1.5 py-0.5 text-[10px] font-semibold text-[#141414] dark:text-[#F5EE9D]">
                                        +{u.additionalAccountsCount} extra account
                                      </span>
                                    )}
                                  </div>
                                  {u.notes && (
                                    <p className="text-[11px] text-[#2E1320] dark:text-[#E3AFC6]">
                                      Note: {u.notes}
                                    </p>
                                  )}
                                  {u.extraMeta && Object.keys(u.extraMeta).length > 0 && (
                                    <div className="flex flex-wrap gap-1">
                                      {Object.entries(u.extraMeta).map(([k, v]) => (
                                        <span
                                          key={k}
                                          className="rounded border border-[#141414]/20 bg-[#F5EE9D] px-1.5 py-0.5 text-[10px] dark:border-white/10 dark:bg-[#190C14]"
                                        >
                                          {k}: {v}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                  {rev && (
                                    <div className="mt-1.5 space-y-1 rounded-lg border border-[#141414] bg-[#0B1F3A] p-2 text-[11px] text-white">
                                      <div className="flex items-center justify-between gap-2">
                                        <span>
                                          ID:{' '}
                                          <strong className="font-mono-tabular">
                                            {rev.username || '—'}
                                          </strong>
                                        </span>
                                        {rev.username && (
                                          <button
                                            type="button"
                                            onClick={() => copyText('User ID', rev.username)}
                                            className="text-[#EFE94E] hover:text-white"
                                          >
                                            <Copy className="h-3 w-3" />
                                          </button>
                                        )}
                                      </div>
                                      <div className="flex items-center justify-between gap-2">
                                        <span>
                                          Pass:{' '}
                                          <strong className="font-mono-tabular">
                                            {rev.password || '—'}
                                          </strong>
                                        </span>
                                        {rev.password && (
                                          <button
                                            type="button"
                                            onClick={() => copyText('Password', rev.password)}
                                            className="text-[#EFE94E] hover:text-white"
                                          >
                                            <Copy className="h-3 w-3" />
                                          </button>
                                        )}
                                      </div>
                                      {rev.additionalAccounts.map((acc, idx) => (
                                        <div
                                          key={idx}
                                          className="border-t border-white/15 pt-1 text-[10px] text-[#F5EE9D]"
                                        >
                                          {acc.label}: <span className="font-mono-tabular">{acc.username}</span> /{' '}
                                          <span className="font-mono-tabular">{acc.password}</span>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </td>
                                <td className="px-3 py-2.5 text-right">
                                  <div className="inline-flex items-center gap-1">
                                    <button
                                      type="button"
                                      disabled={revealingId === u.id}
                                      onClick={() => handleToggleReveal(u.id)}
                                      aria-label={rev ? 'Hide login' : 'Reveal login'}
                                      className="rounded-md border border-[#141414]/30 p-1.5 text-[#141414] hover:bg-[#F5EE9D] dark:border-white/15 dark:text-white dark:hover:bg-white/10"
                                    >
                                      {rev ? (
                                        <EyeOff className="h-3.5 w-3.5" />
                                      ) : (
                                        <Eye className="h-3.5 w-3.5" />
                                      )}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleStartEdit(u)}
                                      aria-label={`Edit ${u.name}`}
                                      className="rounded-md border border-[#141414]/30 p-1.5 text-[#141414] hover:bg-[#F5EE9D] dark:border-white/15 dark:text-white dark:hover:bg-white/10"
                                    >
                                      <Edit3 className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
