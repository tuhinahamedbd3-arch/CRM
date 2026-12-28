import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  ArrowLeft,
  ArrowRight,
  Bot,
  Building2,
  Check,
  Copy,
  Cpu,
  Database,
  Download,
  Eye,
  EyeOff,
  FilePenLine,
  FileSpreadsheet,
  Globe2,
  GraduationCap,
  KeyRound,
  Layers,
  LayoutDashboard,
  Pencil,
  PenTool,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  ScanLine,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../lib/authContext';
import { downloadCrmExtensionZip } from '../utils/portalUrl';
import {
  DEFAULT_CRM_CONTROL_CONFIG,
  DEFAULT_HERO_FLAG_COUNTRIES,
  type AuditLogItem,
  type ControlPanelStaffUser,
  type ControlPanelSummary,
  type CrmControlConfig,
  type DurationCacheEntry,
  type HeroAnimationTheme,
  type MajorItem,
  type OfflineFormTemplate,
  type ScanAnimationMode,
  type StudentCardItem,
  type UniversityItem,
} from '../types/crm';
import {
  HERO_FLAG_CATALOG,
  getFlagCatalogItem,
  normalizeFlagCountryCode,
} from '../utils/flagBallRenderer';

import { OfflineFormPage } from './OfflineFormPage';
import { OfflineRulesManager } from './OfflineRulesManager';
import { OfflineFormReviewModal } from './OfflineFormReviewModal';

interface AdminSettingsPageProps {
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
  onConfigSaved?: (config: CrmControlConfig) => void;
  onOfflineFormsChanged?: () => void;
}

type ControlModule =
  | 'dashboard'
  | 'scan'
  | 'students'
  | 'offline-forms'
  | 'crm-admin';

const GEMINI_MODEL_PRESETS = [
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
  'gemini-4-neon',
  'gemini-4-argon',
  'gemini-4-carbon',
];

const OPENAI_MODEL_PRESETS = ['gpt-4.1', 'gpt-4o', 'gpt-4o-mini'];

const DEGREE_LEVEL_OPTIONS = [
  'Bachelor',
  'Master',
  'PhD',
  'Non-Degree / Language',
  'Associate / Diploma',
];

export function AdminSettingsPage({
  onNotify,
  onConfigSaved,
  onOfflineFormsChanged,
}: AdminSettingsPageProps) {
  const { apiFetch, getFreshToken, staffUser } = useAuth();
  const isAdmin = staffUser?.role === 'admin';

  const [activeModule, setActiveModule] = useState<ControlModule | null>(null);
  const [scanSubTab, setScanSubTab] = useState<'ai' | 'durations'>('ai');
  const [studentsSubTab, setStudentsSubTab] = useState<'portfolios' | 'validity' | 'extension'>(
    isAdmin ? 'portfolios' : 'validity'
  );
  const [formsSubTab, setFormsSubTab] = useState<'manager' | 'rules' | 'templates' | 'referee'>(
    'manager'
  );
  const [adminSubTab, setAdminSubTab] = useState<
    'branding' | 'universities' | 'majors' | 'staff' | 'logs'
  >('branding');
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Core config & summary
  const [config, setConfig] = useState<CrmControlConfig>(DEFAULT_CRM_CONTROL_CONFIG);
  const [summary, setSummary] = useState<ControlPanelSummary | null>(null);
  const [customFlagInput, setCustomFlagInput] = useState('');

  // Directories & entities
  const [universities, setUniversities] = useState<UniversityItem[]>([]);
  const [majors, setMajors] = useState<MajorItem[]>([]);
  const [offlineForms, setOfflineForms] = useState<OfflineFormTemplate[]>([]);
  const [durations, setDurations] = useState<DurationCacheEntry[]>([]);
  const [students, setStudents] = useState<StudentCardItem[]>([]);
  const [staffUsers, setStaffUsers] = useState<ControlPanelStaffUser[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [extToken, setExtToken] = useState('');

  // Inline confirmation tracking (never window.confirm / window.alert)
  const [confirmKey, setConfirmKey] = useState<string | null>(null);

  // --- Universities state ---
  const [uniSearch, setUniSearch] = useState('');
  const [ratingSearch, setRatingSearch] = useState('');
  const [showAddUni, setShowAddUni] = useState(false);
  const [newUni, setNewUni] = useState({
    name: '',
    country: 'China',
    city: '',
    portalUrl: '',
    username: '',
    password: '',
    notes: '',
  });
  const [editingUniId, setEditingUniId] = useState<number | null>(null);
  const [editUniDraft, setEditUniDraft] = useState({
    name: '',
    country: 'China',
    city: '',
    portalUrl: '',
    username: '',
    password: '',
    notes: '',
  });
  const [revealedUniIds, setRevealedUniIds] = useState<
    Record<number, { username: string; password: string; portalUrl: string; notes: string }>
  >({});
  const excelInputRef = useRef<HTMLInputElement | null>(null);

  // --- Majors state ---
  const [majorSearch, setMajorSearch] = useState('');
  const [newMajorName, setNewMajorName] = useState('');
  const [newMajorDegree, setNewMajorDegree] = useState('Bachelor');
  const [editingMajorId, setEditingMajorId] = useState<number | null>(null);
  const [editMajorName, setEditMajorName] = useState('');
  const [editMajorDegree, setEditMajorDegree] = useState('Bachelor');

  // --- Offline Forms & Rules state ---
  const [formSearch, setFormSearch] = useState('');
  const [editingFormId, setEditingFormId] = useState<number | null>(null);
  const [editFormDraft, setEditFormDraft] = useState({
    formTitle: '',
    universityName: '',
    majorName: '',
    fillPrompt: '',
  });
  const [showUploadForm, setShowUploadForm] = useState(false);
  const [reviewFormTarget, setReviewFormTarget] = useState<{
    id: number;
    formTitle: string;
    universityName: string;
  } | null>(null);
  const [uploadFormMeta, setUploadFormMeta] = useState({
    universityName: '',
    formTitle: '',
    majorName: '',
    fillPrompt: '',
  });
  const formFileInputRef = useRef<HTMLInputElement | null>(null);

  // --- Durations state ---
  const [durSearch, setDurSearch] = useState('');
  const [countryKey, setCountryKey] = useState('');
  const [levelKey, setLevelKey] = useState<'junior_high' | 'senior_high' | 'bachelor' | 'master'>(
    'bachelor'
  );
  const [durationYears, setDurationYears] = useState(4);
  const [durNotes, setDurNotes] = useState('');
  const [editingDurId, setEditingDurId] = useState<number | null>(null);
  const [editDurDraft, setEditDurDraft] = useState({ durationYears: 4, notes: '' });

  // --- Students quick manager state ---
  const [studentSearch, setStudentSearch] = useState('');
  const [selectedStudentIds, setSelectedStudentIds] = useState<number[]>([]);
  const [editingStudentId, setEditingStudentId] = useState<number | null>(null);
  const [editStudentDraft, setEditStudentDraft] = useState({
    fullName: '',
    passportNumber: '',
    nationality: '',
    email: '',
    phone: '',
  });

  // --- Staff Users & Logs state ---
  const [newStaff, setNewStaff] = useState({
    email: '',
    displayName: '',
    role: 'staff' as 'admin' | 'staff',
  });
  const [editingStaffId, setEditingStaffId] = useState<number | null>(null);
  const [editStaffDraft, setEditStaffDraft] = useState({
    displayName: '',
    role: 'staff' as 'admin' | 'staff',
  });
  const [logSearch, setLogSearch] = useState('');

  const loadAllData = useCallback(async () => {
    setLoading(true);
    try {
      const baseReqs = [
        apiFetch<{ config: CrmControlConfig; summary: ControlPanelSummary | null }>(
          '/api/control-panel/config'
        ),
        apiFetch<{ durations: DurationCacheEntry[] }>('/api/admin/durations'),
      ] as const;

      if (!isAdmin) {
        const [cfgRes, durRes] = await Promise.all(baseReqs);
        if (cfgRes?.config) setConfig(cfgRes.config);
        setSummary(cfgRes?.summary ?? null);
        setDurations(durRes.durations || []);
        return;
      }

      const [cfgRes, durRes, uniRes, majRes, formRes, studRes, usrRes, logRes] = await Promise.all([
        ...baseReqs,
        apiFetch<{ universities: UniversityItem[] }>('/api/admin/universities/vault'),
        apiFetch<{ majors: MajorItem[] }>('/api/majors'),
        apiFetch<{ forms: OfflineFormTemplate[] }>('/api/offline-forms'),
        apiFetch<{ students: StudentCardItem[] }>('/api/students'),
        apiFetch<{ users: ControlPanelStaffUser[] }>('/api/admin/users'),
        apiFetch<{ auditLogs: AuditLogItem[] }>('/api/admin/audit-logs'),
      ]);

      if (cfgRes?.config) setConfig(cfgRes.config);
      setSummary(cfgRes?.summary ?? null);
      setDurations(durRes.durations || []);
      setUniversities(uniRes.universities || []);
      setMajors(majRes.majors || []);
      setOfflineForms(formRes.forms || []);
      setStudents(studRes.students || []);
      setStaffUsers(usrRes.users || []);
      setAuditLogs(logRes.auditLogs || []);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load Control Panel.', 'error');
    } finally {
      setLoading(false);
    }
  }, [apiFetch, isAdmin, onNotify]);

  useEffect(() => {
    void loadAllData();
  }, [loadAllData]);

  // --- Config Handlers ---
  async function persistConfig(nextConfig: CrmControlConfig, successMsg = 'Control Panel settings saved & active.') {
    setBusyKey('save-config');
    try {
      const res = await apiFetch<{ ok: boolean; config: CrmControlConfig }>(
        '/api/control-panel/config',
        {
          method: 'PUT',
          body: JSON.stringify(nextConfig),
        }
      );
      setConfig(res.config);
      onConfigSaved?.(res.config);
      window.dispatchEvent(new CustomEvent('crm-config-updated', { detail: res.config }));
      onNotify(successMsg, 'success');
      void loadAllData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save configuration.', 'error');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleResetConfig() {
    setBusyKey('reset-config');
    try {
      const res = await apiFetch<{ ok: boolean; config: CrmControlConfig }>(
        '/api/control-panel/config/reset',
        { method: 'POST' }
      );
      setConfig(res.config);
      setConfirmKey(null);
      onConfigSaved?.(res.config);
      window.dispatchEvent(new CustomEvent('crm-config-updated', { detail: res.config }));
      onNotify('Control Panel restored to factory defaults.', 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to reset configuration.', 'error');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleExportBackup() {
    setBusyKey('export-backup');
    try {
      const data = await apiFetch<Record<string, unknown>>('/api/control-panel/backup');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `crm-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onNotify('Full CRM JSON backup downloaded.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Backup export failed.', 'error');
    } finally {
      setBusyKey(null);
    }
  }

  // --- Universities CRUD ---
  async function handleCreateUniversity(e: React.FormEvent) {
    e.preventDefault();
    if (!newUni.name.trim()) {
      onNotify('University name is required.', 'error');
      return;
    }
    setBusyKey('create-uni');
    try {
      await apiFetch('/api/admin/universities', {
        method: 'POST',
        body: JSON.stringify(newUni),
      });
      setNewUni({
        name: '',
        country: 'China',
        city: '',
        portalUrl: '',
        username: '',
        password: '',
        notes: '',
      });
      setShowAddUni(false);
      onNotify('University added to directory & vault.', 'success');
      await loadAllData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add university.', 'error');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleRevealUni(uni: UniversityItem) {
    if (revealedUniIds[uni.id]) {
      setRevealedUniIds((prev) => {
        const next = { ...prev };
        delete next[uni.id];
        return next;
      });
      return;
    }
    try {
      const res = await apiFetch<{
        portalUrl: string;
        username: string;
        password: string;
        notes: string;
      }>(`/api/admin/universities/${uni.id}/reveal-vault`, { method: 'POST' });
      setRevealedUniIds((prev) => ({
        ...prev,
        [uni.id]: {
          portalUrl: res.portalUrl || '',
          username: res.username || '',
          password: res.password || '',
          notes: res.notes || '',
        },
      }));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to reveal credentials.', 'error');
    }
  }

  async function startEditUniversity(uni: UniversityItem) {
    let creds = revealedUniIds[uni.id];
    if (!creds && uni.hasCredentials) {
      try {
        const res = await apiFetch<{
          portalUrl: string;
          username: string;
          password: string;
          notes: string;
        }>(`/api/admin/universities/${uni.id}/reveal-vault`, { method: 'POST' });
        creds = {
          portalUrl: res.portalUrl || '',
          username: res.username || '',
          password: res.password || '',
          notes: res.notes || '',
        };
      } catch {
        // Proceed with blank secrets if decrypt fails
      }
    }
    setEditingUniId(uni.id);
    setEditUniDraft({
      name: uni.name,
      country: uni.country || 'China',
      city: uni.city || '',
      portalUrl: creds?.portalUrl || uni.defaultPortalUrl || '',
      username: creds?.username || '',
      password: creds?.password || '',
      notes: creds?.notes || uni.notes || '',
    });
  }

  async function handleSaveUniversityEdit(uniId: number) {
    if (!editUniDraft.name.trim()) {
      onNotify('University name cannot be empty.', 'error');
      return;
    }
    setBusyKey(`save-uni-${uniId}`);
    try {
      await apiFetch(`/api/admin/universities/${uniId}/vault`, {
        method: 'PUT',
        body: JSON.stringify(editUniDraft),
      });
      setEditingUniId(null);
      setRevealedUniIds((prev) => {
        const next = { ...prev };
        delete next[uniId];
        return next;
      });
      onNotify('University upgraded & saved.', 'success');
      await loadAllData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update university.', 'error');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleDeleteUniversity(uniId: number) {
    setBusyKey(`del-uni-${uniId}`);
    try {
      await apiFetch(`/api/admin/universities/${uniId}`, { method: 'DELETE' });
      setConfirmKey(null);
      onNotify('University removed from CRM.', 'info');
      await loadAllData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete university.', 'error');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleImportExcelVault(file: File) {
    setBusyKey('import-excel');
    try {
      const token = await getFreshToken();
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch('/api/admin/universities/import-excel', {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: fd,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Spreadsheet import failed.');
      onNotify(
        `Synced Excel Vault: ${json.createdCount} added, ${json.updatedCount} upgraded.`,
        'success'
      );
      await loadAllData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Spreadsheet import failed.', 'error');
    } finally {
      setBusyKey(null);
      if (excelInputRef.current) excelInputRef.current.value = '';
    }
  }

  // --- Majors CRUD ---
  async function handleAddMajor(e: React.FormEvent) {
    e.preventDefault();
    if (!newMajorName.trim()) {
      onNotify('Enter a major name.', 'error');
      return;
    }
    setBusyKey('add-major');
    try {
      await apiFetch('/api/majors', {
        method: 'POST',
        body: JSON.stringify({ name: newMajorName.trim(), degreeLevel: newMajorDegree }),
      });
      setNewMajorName('');
      onNotify('Major added to directory.', 'success');
      await loadAllData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add major.', 'error');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleSaveMajorEdit(majorId: number) {
    if (!editMajorName.trim()) {
      onNotify('Major name cannot be empty.', 'error');
      return;
    }
    setBusyKey(`save-major-${majorId}`);
    try {
      await apiFetch(`/api/majors/${majorId}`, {
        method: 'PUT',
        body: JSON.stringify({ name: editMajorName.trim(), degreeLevel: editMajorDegree }),
      });
      setEditingMajorId(null);
      onNotify('Major updated.', 'success');
      await loadAllData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update major.', 'error');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleDeleteMajor(majorId: number) {
    setBusyKey(`del-major-${majorId}`);
    try {
      await apiFetch(`/api/majors/${majorId}`, { method: 'DELETE' });
      setConfirmKey(null);
      onNotify('Major deleted.', 'info');
      await loadAllData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete major.', 'error');
    } finally {
      setBusyKey(null);
    }
  }

  // --- Offline Forms CRUD ---
  async function handleUploadOfflineForm(e: React.FormEvent) {
    e.preventDefault();
    const file = formFileInputRef.current?.files?.[0];
    if (!file || !uploadFormMeta.universityName.trim()) {
      onNotify('Select a form file and enter the University name.', 'error');
      return;
    }
    setBusyKey('upload-form');
    try {
      const token = await getFreshToken();
      const fd = new FormData();
      fd.append('file', file);
      fd.append('universityName', uploadFormMeta.universityName.trim());
      fd.append(
        'formTitle',
        uploadFormMeta.formTitle.trim() || file.name.replace(/\.[^.]+$/, '')
      );
      fd.append('majorName', uploadFormMeta.majorName.trim());
      fd.append('fillPrompt', uploadFormMeta.fillPrompt.trim());
      const res = await fetch('/api/offline-forms/upload', {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: fd,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Upload failed.');
      setUploadFormMeta({ universityName: '', formTitle: '', majorName: '', fillPrompt: '' });
      if (formFileInputRef.current) formFileInputRef.current.value = '';
      setShowUploadForm(false);
      onNotify('Offline form template uploaded! Ekhon Deep Analysis review korun.', 'success');
      await loadAllData();
      onOfflineFormsChanged?.();
      if (json?.form?.id) {
        setReviewFormTarget({
          id: json.form.id,
          formTitle: json.form.formTitle || uploadFormMeta.formTitle.trim(),
          universityName: json.form.universityName || uploadFormMeta.universityName.trim(),
        });
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Form upload failed.', 'error');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleSaveFormEdit(formId: number) {
    if (!editFormDraft.formTitle.trim() || !editFormDraft.universityName.trim()) {
      onNotify('University name and form title are required.', 'error');
      return;
    }
    setBusyKey(`save-form-${formId}`);
    try {
      await apiFetch(`/api/offline-forms/${formId}`, {
        method: 'PATCH',
        body: JSON.stringify(editFormDraft),
      });
      setEditingFormId(null);
      onNotify('Offline form template updated.', 'success');
      await loadAllData();
      onOfflineFormsChanged?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update form.', 'error');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleReanalyzeForm(formId: number) {
    setBusyKey(`reanalyze-form-${formId}`);
    try {
      await apiFetch(`/api/offline-forms/${formId}/auto-detect`, { method: 'POST' });
      onNotify('AI slot re-detection completed.', 'success');
      await loadAllData();
      onOfflineFormsChanged?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Auto-detect failed.', 'error');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleDeleteForm(formId: number) {
    setBusyKey(`del-form-${formId}`);
    try {
      await apiFetch(`/api/offline-forms/${formId}`, { method: 'DELETE' });
      setConfirmKey(null);
      onNotify('Offline form template deleted.', 'info');
      await loadAllData();
      onOfflineFormsChanged?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete form.', 'error');
    } finally {
      setBusyKey(null);
    }
  }

  // --- Durations CRUD ---
  async function handleSaveDurationRule(e: React.FormEvent) {
    e.preventDefault();
    if (!countryKey.trim()) {
      onNotify('Enter a country name (e.g. thailand).', 'error');
      return;
    }
    setBusyKey('add-duration');
    try {
      await apiFetch('/api/admin/durations', {
        method: 'PUT',
        body: JSON.stringify({
          countryKey: countryKey.trim(),
          levelKey,
          durationYears: Number(durationYears),
          notes: durNotes.trim(),
        }),
      });
      setCountryKey('');
      setDurNotes('');
      onNotify('Scholaro duration rule saved.', 'success');
      await loadAllData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save rule.', 'error');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleUpdateDurationRow(d: DurationCacheEntry) {
    setBusyKey(`save-dur-${d.id}`);
    try {
      await apiFetch('/api/admin/durations', {
        method: 'PUT',
        body: JSON.stringify({
          countryKey: d.countryKey,
          levelKey: d.levelKey,
          durationYears: Number(editDurDraft.durationYears),
          notes: editDurDraft.notes.trim(),
        }),
      });
      setEditingDurId(null);
      onNotify('Duration rule upgraded.', 'success');
      await loadAllData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update rule.', 'error');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleDeleteDuration(id: number) {
    setBusyKey(`del-dur-${id}`);
    try {
      await apiFetch(`/api/admin/durations/${id}`, { method: 'DELETE' });
      setConfirmKey(null);
      onNotify('Duration rule deleted.', 'info');
      await loadAllData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete duration.', 'error');
    } finally {
      setBusyKey(null);
    }
  }

  // --- Students Manager CRUD ---
  async function handleSaveStudentQuickEdit(studentId: number) {
    if (!editStudentDraft.fullName.trim()) {
      onNotify('Student full name is required.', 'error');
      return;
    }
    setBusyKey(`save-stud-${studentId}`);
    try {
      await apiFetch(`/api/students/${studentId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          fullName: editStudentDraft.fullName.trim(),
          passportNumber: editStudentDraft.passportNumber.trim(),
          nationality: editStudentDraft.nationality.trim(),
          email: editStudentDraft.email.trim(),
          phone: editStudentDraft.phone.trim(),
        }),
      });
      setEditingStudentId(null);
      onNotify('Student portfolio updated.', 'success');
      await loadAllData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update student.', 'error');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleDeleteStudent(studentId: number) {
    setBusyKey(`del-stud-${studentId}`);
    try {
      await apiFetch(`/api/students/${studentId}`, { method: 'DELETE' });
      setConfirmKey(null);
      setSelectedStudentIds((prev) => prev.filter((id) => id !== studentId));
      onNotify('Student portfolio & files deleted.', 'info');
      await loadAllData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete student.', 'error');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleBulkDeleteStudents() {
    if (selectedStudentIds.length === 0) return;
    setBusyKey('bulk-del-students');
    try {
      await apiFetch('/api/students/bulk-delete', {
        method: 'POST',
        body: JSON.stringify({ studentIds: selectedStudentIds }),
      });
      setSelectedStudentIds([]);
      setConfirmKey(null);
      onNotify('Selected student portfolios deleted.', 'info');
      await loadAllData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Bulk delete failed.', 'error');
    } finally {
      setBusyKey(null);
    }
  }

  // --- Staff Users, Extension & Logs CRUD ---
  async function handleAddStaffUser(e: React.FormEvent) {
    e.preventDefault();
    if (!newStaff.email.trim() || !newStaff.displayName.trim()) {
      onNotify('Staff email and display name are required.', 'error');
      return;
    }
    setBusyKey('add-staff');
    try {
      await apiFetch('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify(newStaff),
      });
      setNewStaff({ email: '', displayName: '', role: 'staff' });
      onNotify('Staff account added.', 'success');
      await loadAllData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add staff user.', 'error');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleSaveStaffEdit(userId: number) {
    setBusyKey(`save-staff-${userId}`);
    try {
      await apiFetch(`/api/admin/users/${userId}`, {
        method: 'PATCH',
        body: JSON.stringify(editStaffDraft),
      });
      setEditingStaffId(null);
      onNotify('Staff role & profile updated.', 'success');
      await loadAllData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update staff.', 'error');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleDeleteStaff(userId: number) {
    setBusyKey(`del-staff-${userId}`);
    try {
      await apiFetch(`/api/admin/users/${userId}`, { method: 'DELETE' });
      setConfirmKey(null);
      onNotify('Staff account removed.', 'info');
      await loadAllData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to remove staff.', 'error');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleMintExtensionToken() {
    setBusyKey('mint-token');
    try {
      const res = await apiFetch<{ token: string; expiresInSeconds: number }>(
        '/api/auth/extension-token',
        { method: 'POST' }
      );
      setExtToken(res.token);
      onNotify(`Extension token minted (valid ${res.expiresInSeconds / 60} min)`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Token generation failed.', 'error');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleDeleteAuditLog(id: number) {
    try {
      await apiFetch(`/api/admin/audit-logs/${id}`, { method: 'DELETE' });
      setAuditLogs((prev) => prev.filter((l) => l.id !== id));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to remove log.', 'error');
    }
  }

  async function handleClearAuditLogs() {
    setBusyKey('clear-logs');
    try {
      await apiFetch('/api/admin/audit-logs', { method: 'DELETE' });
      setConfirmKey(null);
      onNotify('Audit logs cleared.', 'info');
      await loadAllData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to clear logs.', 'error');
    } finally {
      setBusyKey(null);
    }
  }

  // --- Filtered datasets ---
  const filteredUniversities = useMemo(() => {
    const q = uniSearch.trim().toLowerCase();
    if (!q) return universities;
    return universities.filter(
      (u) =>
        u.name.toLowerCase().includes(q) ||
        u.country.toLowerCase().includes(q) ||
        u.city.toLowerCase().includes(q) ||
        (u.notes || '').toLowerCase().includes(q)
    );
  }, [universities, uniSearch]);

  const filteredMajors = useMemo(() => {
    const q = majorSearch.trim().toLowerCase();
    if (!q) return majors;
    return majors.filter(
      (m) => m.name.toLowerCase().includes(q) || m.degreeLevel.toLowerCase().includes(q)
    );
  }, [majors, majorSearch]);

  const filteredForms = useMemo(() => {
    const q = formSearch.trim().toLowerCase();
    if (!q) return offlineForms;
    return offlineForms.filter(
      (f) =>
        f.universityName.toLowerCase().includes(q) ||
        f.formTitle.toLowerCase().includes(q) ||
        (f.majorName || '').toLowerCase().includes(q) ||
        f.fileName.toLowerCase().includes(q)
    );
  }, [offlineForms, formSearch]);

  const offlineRatingBundles = useMemo(() => {
    const map = new Map<
      string,
      { groupKey: string; universityName: string; formCount: number; rating: number }
    >();
    const ratingsMap = config.offlineFormRatings || {};
    for (const f of offlineForms) {
      if (!f || typeof f !== 'object') continue;
      const uniName = (f.universityName || 'General University').trim() || 'General University';
      const groupKey = f.universityId
        ? `uni_${f.universityId}`
        : `name_${uniName.toLowerCase()}`;
      const existing = map.get(groupKey);
      if (existing) {
        existing.formCount += 1;
      } else {
        const raw = ratingsMap[groupKey] ?? 0;
        map.set(groupKey, {
          groupKey,
          universityName: uniName,
          formCount: 1,
          rating: raw >= 1 && raw <= 5 ? Math.round(raw) : 0,
        });
      }
    }
    const q = ratingSearch.trim().toLowerCase();
    const list = Array.from(map.values()).sort((a, b) => {
      if (b.rating !== a.rating) return b.rating - a.rating;
      return a.universityName.localeCompare(b.universityName);
    });
    if (!q) return list;
    return list.filter((item) => item.universityName.toLowerCase().includes(q));
  }, [offlineForms, config.offlineFormRatings, ratingSearch]);

  const allUploadedUniversityRuleItems = useMemo(() => {
    const map = new Map<string, { universityName: string; formCount: number }>();
    for (const f of offlineForms) {
      if (!f || typeof f !== 'object') continue;
      const uniName = (f.universityName || '').trim();
      if (!uniName) continue;
      const key = uniName.toLowerCase().replace(/\s+/g, ' ');
      const existing = map.get(key);
      if (existing) {
        existing.formCount += 1;
      } else {
        map.set(key, { universityName: uniName, formCount: 1 });
      }
    }
    return Array.from(map.values()).sort((a, b) =>
      a.universityName.localeCompare(b.universityName)
    );
  }, [offlineForms]);

  async function handleSetUniversityRating(
    groupKey: string,
    universityName: string,
    nextStars: number
  ) {
    const currentRatings = { ...(config.offlineFormRatings || {}) };
    const normalized = Math.max(0, Math.min(5, Math.round(nextStars)));
    if (normalized === 0 || currentRatings[groupKey] === normalized) {
      delete currentRatings[groupKey];
    } else {
      currentRatings[groupKey] = normalized;
    }
    const finalStars = currentRatings[groupKey] || 0;
    await persistConfig(
      { ...config, offlineFormRatings: currentRatings },
      finalStars > 0
        ? `${universityName} rated ${finalStars}/5 stars.`
        : `${universityName} rating cleared.`
    );
  }

  const filteredDurations = useMemo(() => {
    const q = durSearch.trim().toLowerCase();
    if (!q) return durations;
    return durations.filter(
      (d) =>
        d.countryKey.toLowerCase().includes(q) ||
        d.levelKey.toLowerCase().includes(q) ||
        (d.notes || '').toLowerCase().includes(q)
    );
  }, [durations, durSearch]);

  const filteredStudents = useMemo(() => {
    const q = studentSearch.trim().toLowerCase();
    if (!q) return students;
    return students.filter(
      (s) =>
        s.fullName.toLowerCase().includes(q) ||
        s.passportNumber.toLowerCase().includes(q) ||
        s.nationality.toLowerCase().includes(q) ||
        s.email.toLowerCase().includes(q)
    );
  }, [students, studentSearch]);

  const filteredLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    if (!q) return auditLogs;
    return auditLogs.filter(
      (l) =>
        l.action.toLowerCase().includes(q) ||
        l.actorEmail.toLowerCase().includes(q) ||
        l.details.toLowerCase().includes(q)
    );
  }, [auditLogs, logSearch]);

  const moduleBoxes: Array<{
    id: ControlModule;
    title: string;
    description: string;
    meta: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    {
      id: 'dashboard',
      title: 'Dashboard',
      description: 'Hero logo animation theme and active globe country nodes.',
      meta: `${
        config.heroTheme === 'neon_globe'
          ? 'Neon Globe'
          : config.heroTheme === 'flag_balls'
          ? 'Flag Burst'
          : config.heroTheme === 'china_admission'
          ? 'China Admission'
          : 'Wounded Blood'
      } · ${config.heroFlagCountries.length} Countries`,
      icon: LayoutDashboard,
    },
    {
      id: 'scan',
      title: 'Scan File',
      description: 'AI extraction models, scan concurrency, and Scholaro duration rules.',
      meta: `${config.aiEngine.primaryModel} · ${durations.length} Scholaro rules`,
      icon: ScanLine,
    },
    {
      id: 'students',
      title: 'Students',
      description: 'Portfolios quick manager, expiry alert windows, and extension API.',
      meta: `${summary?.counts.students ?? students.length} Portfolios · ${config.compliance.medicalAlertMonths}m alerts`,
      icon: Users,
    },
    {
      id: 'offline-forms',
      title: 'Offline Form',
      description: 'Autofill rules, uploaded form templates, and default signatory referee.',
      meta: `${config.offlineFormRules.filter((r) => r.enabled).length + (config.universityOfflineRules || []).filter((r) => r.enabled).length} Rules · ${summary?.counts.offlineForms ?? offlineForms.length} Templates`,
      icon: FilePenLine,
    },
    {
      id: 'crm-admin',
      title: 'CRM Admin Panel',
      description: 'Agency branding, university vault, majors, staff roles, backup, and audit logs.',
      meta: `${summary?.counts.universities ?? universities.length} Universities · ${summary?.counts.majors ?? majors.length} Majors · ${summary?.counts.staffUsers ?? staffUsers.length} Staff`,
      icon: ShieldCheck,
    },
  ];

  const openModule = (mod: ControlModule) => {
    setConfirmKey(null);
    setActiveModule(mod);
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="neu-card h-24 animate-pulse rounded-2xl" />
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          <div className="neu-card h-36 animate-pulse rounded-2xl" />
          <div className="neu-card h-36 animate-pulse rounded-2xl" />
          <div className="neu-card h-36 animate-pulse rounded-2xl" />
        </div>
      </div>
    );
  }

  const activeBoxMeta = moduleBoxes.find((m) => m.id === activeModule);

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
      className="space-y-5"
    >
      {/* Clean Header */}
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div className="flex items-center gap-3">
          {activeModule !== null && (
            <button
              type="button"
              onClick={() => {
                setConfirmKey(null);
                setActiveModule(null);
              }}
              className="neu-pill inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold text-[#1E293B] transition hover:text-[#2563EB] dark:text-[#FFF0F6] dark:hover:text-[#EFE94E]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              All Boxes
            </button>
          )}
          <div>
            <h1 className="font-serif-display text-2xl font-bold tracking-tight text-[#1E293B] dark:text-[#FFF0F6]">
              {activeBoxMeta ? `Control Panel — ${activeBoxMeta.title}` : 'Control Panel'}
            </h1>
            <p className="mt-0.5 text-xs text-[#475569] dark:text-[#E3AFC6]">
              {activeBoxMeta
                ? activeBoxMeta.description
                : 'Select a workspace box below to configure its settings cleanly.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadAllData()}
            className="neu-pill inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold text-[#1E293B] whitespace-nowrap transition hover:text-[#2563EB] dark:text-[#FFF0F6]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>

          {isAdmin && activeModule === null && (
            <button
              type="button"
              disabled={busyKey === 'export-backup'}
              onClick={() => void handleExportBackup()}
              className="neu-pill inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold text-[#1E293B] whitespace-nowrap transition hover:text-[#2563EB] dark:text-[#EFE94E]"
            >
              <Database className="h-3.5 w-3.5" />
              Export Backup
            </button>
          )}
        </div>
      </div>

      {!isAdmin && (
        <div className="neu-card flex items-center gap-2.5 rounded-xl px-4 py-3 text-xs font-medium text-[#1E293B] dark:text-[#F5EE9D]">
          <ShieldAlert className="h-4 w-4 shrink-0 text-[#2563EB] dark:text-[#F5EE9D]" />
          <span>
            You are signed in as Staff. Full system configuration, upgrades, and deletions require an Admin role.
          </span>
        </div>
      )}

      {/* HUB VIEW: 5 CLEAN MODULE BOXES */}
      {activeModule === null && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {moduleBoxes.map((box) => {
            const Icon = box.icon;
            return (
              <button
                key={box.id}
                type="button"
                onClick={() => openModule(box.id)}
                className="neu-card group flex cursor-pointer flex-col justify-between rounded-2xl p-5 text-left transition-none hover:-translate-y-0.5 hover:border-[#2563EB]/45 dark:hover:border-[#EFE94E]/50"
              >
                <div>
                  <div className="flex items-center justify-between gap-3">
                    <div className="neu-inset flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[#2563EB] transition-none group-hover:text-[#1d4ed8] dark:text-[#EFE94E]">
                      <Icon className="h-5 w-5" />
                    </div>
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#475569] transition-none group-hover:text-[#2563EB] dark:text-[#E3AFC6] dark:group-hover:text-[#EFE94E]">
                      Open
                      <ArrowRight className="h-3.5 w-3.5 transition-none group-hover:translate-x-0.5" />
                    </span>
                  </div>

                  <h2 className="font-serif-display mt-4 text-lg font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                    {box.title}
                  </h2>
                  <p className="mt-1 text-xs leading-relaxed text-[#475569] dark:text-[#E3AFC6]">
                    {box.description}
                  </p>
                </div>

                <div className="mt-4 border-t border-slate-200/80 pt-3 dark:border-white/10">
                  <p className="font-mono-tabular truncate text-[11px] font-semibold text-[#2563EB] dark:text-[#F5EE9D]">
                    {box.meta}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* FOCUSED MODULE SWITCHER BAR WHEN INSIDE A MODULE */}
      {activeModule !== null && (
        <div className="neu-tray flex items-center gap-1 overflow-x-auto rounded-2xl p-1.5">
          {moduleBoxes.map((box) => {
            const Icon = box.icon;
            const active = activeModule === box.id;
            return (
              <button
                key={box.id}
                type="button"
                onClick={() => openModule(box.id)}
                className={`relative z-10 inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold whitespace-nowrap transition-none ${
                  active
                    ? 'text-[#1E3A8A] dark:text-[#FFF2F7]'
                    : 'text-[#475569] hover:bg-[#EEF4FF] hover:text-[#1E3A8A] dark:text-[#E3AFC6] dark:hover:bg-white/12 dark:hover:text-[#EFE94E]'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="control-panel-module-pill"
                    initial={false}
                    transition={{
                      layout: {
                        type: 'tween',
                        duration: 0.075,
                        ease: 'easeOut',
                      },
                    }}
                    className="absolute inset-0 -z-10 rounded-xl border border-slate-200/90 bg-[#F8FAFC] shadow-[0_2px_8px_rgba(15,23,42,0.06),0_1px_2px_rgba(15,23,42,0.04)] dark:border-[#EFE94E]/35 dark:bg-[linear-gradient(180deg,#1B2B4B_0%,#101E38_100%)] dark:shadow-[0_2px_10px_rgba(0,0,0,0.35)]"
                  />
                )}
                <Icon
                  className={`h-3.5 w-3.5 shrink-0 ${
                    active ? 'text-[#2563EB] dark:text-[#EFE94E]' : ''
                  }`}
                />
                <span>{box.title}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* =================================================================== */}
      {/* MODULE 1: DASHBOARD SETTINGS                                        */}
      {/* =================================================================== */}
      {activeModule === 'dashboard' && (
        <div className="neu-card rounded-2xl p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-serif-display text-lg font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                Hero Logo Theme &amp; Country Beams
              </h2>
              <p className="mt-0.5 text-xs text-[#475569] dark:text-[#E3AFC6]">
                Choose the Dashboard centerpiece animation and which countries appear as globe nodes and flag spheres.
              </p>
            </div>
            {isAdmin && (
              <button
                type="button"
                disabled={busyKey === 'save-config'}
                onClick={() =>
                  void persistConfig(config, 'Dashboard theme & country nodes saved.')
                }
                className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-white/60 bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shadow-[3px_3px_8px_rgba(145,160,185,0.4)] transition hover:bg-[#1d4ed8] dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414]"
              >
                <Save className="h-3.5 w-3.5" />
                {busyKey === 'save-config' ? 'Applying...' : 'Apply Dashboard Theme'}
              </button>
            )}
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {(
              [
                {
                  id: 'neon_globe' as HeroAnimationTheme,
                  title: 'Neon Globe',
                  subtitle: 'Earth beams -> S',
                },
                {
                  id: 'flag_balls' as HeroAnimationTheme,
                  title: 'Flag Burst',
                  subtitle: 'Torn S · Flag balls',
                },
                {
                  id: 'blood_drop' as HeroAnimationTheme,
                  title: 'Wounded Blood',
                  subtitle: 'Blood drop · Pool',
                },
                {
                  id: 'china_admission' as HeroAnimationTheme,
                  title: 'China Admission',
                  subtitle: '33-country live China map',
                },
              ] as const
            ).map((themeOpt) => {
              const selected = config.heroTheme === themeOpt.id;
              return (
                <button
                  key={themeOpt.id}
                  type="button"
                  disabled={!isAdmin}
                  onClick={() => setConfig({ ...config, heroTheme: themeOpt.id })}
                  className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 text-left transition ${
                    selected
                      ? 'border-[#2563EB] bg-blue-50/70 shadow-sm dark:border-[#EFE94E] dark:bg-[#0D2959]/70'
                      : 'neu-inset border-transparent hover:border-slate-300/80 dark:hover:border-white/20'
                  } ${!isAdmin ? 'cursor-default opacity-80' : ''}`}
                >
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white shadow-xs">
                    {themeOpt.id === 'neon_globe' ? (
                      <svg viewBox="0 0 36 36" className="h-8 w-8">
                        <text
                          x="5"
                          y="19"
                          fontSize="16"
                          fontWeight="900"
                          fill="#FFFFFF"
                          stroke="#141414"
                          strokeWidth="1.2"
                        >
                          S
                        </text>
                        <circle cx="11" cy="14" r="2.2" fill="#00F0FF" />
                        <circle cx="24" cy="25" r="7.5" fill="#07142B" stroke="#22D3EE" strokeWidth="1.3" />
                        <ellipse cx="24" cy="25" rx="3.5" ry="7.5" fill="none" stroke="#38BDF8" strokeWidth="0.7" />
                        <line x1="16.5" y1="25" x2="31.5" y2="25" stroke="#38BDF8" strokeWidth="0.7" />
                        <path d="M21 21 Q15 19 12 14" fill="none" stroke="#00F0FF" strokeWidth="1.4" strokeLinecap="round" />
                        <path d="M26 22 Q20 15 12 14" fill="none" stroke="#34D399" strokeWidth="1.1" strokeLinecap="round" />
                      </svg>
                    ) : themeOpt.id === 'flag_balls' ? (
                      <svg viewBox="0 0 36 36" className="h-8 w-8">
                        <text
                          x="7"
                          y="24"
                          fontSize="22"
                          fontWeight="900"
                          fill="#FFFFFF"
                          stroke="#141414"
                          strokeWidth="1.4"
                        >
                          S
                        </text>
                        <path d="M12 16 L18 14 L15 20 Z" fill="#0F172A" />
                        <circle cx="24" cy="14" r="4" fill="#006A4E" stroke="#141414" strokeWidth="0.6" />
                        <circle cx="24" cy="14" r="1.7" fill="#F42A41" />
                        <circle cx="27" cy="24" r="3.6" fill="#DE2910" stroke="#141414" strokeWidth="0.6" />
                        <circle cx="19" cy="29" r="3.2" fill="#CE1126" stroke="#141414" strokeWidth="0.6" />
                      </svg>
                    ) : themeOpt.id === 'china_admission' ? (
                      <svg viewBox="0 0 36 36" className="h-8 w-8">
                        <rect x="2" y="5" width="32" height="26" rx="4" fill="#F6F7FB" stroke="#DFE3EE" strokeWidth="1" />
                        <circle cx="8" cy="23" r="1.5" fill="#006A4E" />
                        <circle cx="14" cy="26" r="1.5" fill="#008751" />
                        <circle cx="19" cy="20" r="1.5" fill="#FF9933" />
                        <path d="M8 23 Q18 11 28 13" fill="none" stroke="#006A4E" strokeWidth="1.3" strokeLinecap="round" />
                        <path d="M14 26 Q22 14 28 13" fill="none" stroke="#008751" strokeWidth="1.2" strokeLinecap="round" />
                        <path d="M19 20 Q24 14 28 13" fill="none" stroke="#D62828" strokeWidth="1.3" strokeLinecap="round" />
                        <circle cx="28" cy="13" r="3.5" fill="#D62828" fillOpacity="0.22" />
                        <circle cx="28" cy="13" r="2.2" fill="#D62828" />
                      </svg>
                    ) : (
                      <svg viewBox="0 0 36 36" className="h-8 w-8">
                        <text
                          x="7"
                          y="24"
                          fontSize="22"
                          fontWeight="900"
                          fill="#FFFFFF"
                          stroke="#141414"
                          strokeWidth="1.4"
                        >
                          S
                        </text>
                        <path d="M11 16 L20 18 L14 21 Z" fill="#7F1D1D" />
                        <path
                          d="M21 20 C21 20 25 25 25 28 A4 4 0 1 1 17 28 C17 25 21 20 21 20 Z"
                          fill="#B91C1C"
                          stroke="#4A040A"
                          strokeWidth="0.7"
                        />
                      </svg>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className="truncate text-xs font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                        {themeOpt.title}
                      </span>
                      {selected && (
                        <Check className="h-3.5 w-3.5 shrink-0 text-[#2563EB] dark:text-[#EFE94E]" />
                      )}
                    </div>
                    <p className="mt-0.5 truncate text-[11px] text-[#475569] dark:text-[#E3AFC6]">
                      {themeOpt.subtitle}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Saved Hero Theme Effect Controls (Blood Drip, Click Water Ripple & Highlight Scroll) */}
          <div className="mt-4 grid grid-cols-1 gap-3 border-t border-[#CBD5E1]/70 pt-4 sm:grid-cols-2 lg:grid-cols-3 dark:border-white/10">
            <div className="neu-inset flex items-center justify-between gap-3 rounded-xl px-3.5 py-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                    Blood Drip Effect
                  </span>
                  <span
                    className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                      config.heroBloodDripEnabled
                        ? 'bg-red-100 text-red-700 dark:bg-red-950/50 dark:text-red-300'
                        : 'bg-slate-200 text-slate-600 dark:bg-white/10 dark:text-[#E3AFC6]'
                    }`}
                  >
                    {config.heroBloodDripEnabled ? 'On' : 'Off'}
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] text-[#475569] dark:text-[#E3AFC6]">
                  Red wound &amp; falling blood drop on the MalishaEdu hero logo.
                </p>
              </div>
              <button
                type="button"
                disabled={!isAdmin || busyKey === 'save-config'}
                onClick={() => {
                  const nextVal = !config.heroBloodDripEnabled;
                  void persistConfig(
                    { ...config, heroBloodDripEnabled: nextVal },
                    nextVal ? 'Blood drip enabled on Dashboard.' : 'Blood drip turned off on Dashboard.'
                  );
                }}
                className={`shrink-0 cursor-pointer rounded-xl px-3.5 py-1.5 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-50 ${
                  config.heroBloodDripEnabled
                    ? 'border border-red-300 bg-red-600 text-white hover:bg-red-700'
                    : 'neu-pill text-[#1E293B] hover:text-[#2563EB] dark:text-[#FFF0F6]'
                }`}
              >
                {config.heroBloodDripEnabled ? 'Turn Off' : 'Turn On'}
              </button>
            </div>

            <div className="neu-inset flex items-center justify-between gap-3 rounded-xl px-3.5 py-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                    Water Ripple on Click
                  </span>
                  <span
                    className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                      config.heroClickRippleEnabled
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                        : 'bg-slate-200 text-slate-600 dark:bg-white/10 dark:text-[#E3AFC6]'
                    }`}
                  >
                    {config.heroClickRippleEnabled ? 'On Click' : 'Off'}
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] text-[#475569] dark:text-[#E3AFC6]">
                  Creates expanding water ripple waves wherever you click on the hero.
                </p>
              </div>
              <button
                type="button"
                disabled={!isAdmin || busyKey === 'save-config'}
                onClick={() => {
                  const nextVal = !config.heroClickRippleEnabled;
                  void persistConfig(
                    { ...config, heroClickRippleEnabled: nextVal },
                    nextVal
                      ? 'Click water ripple enabled on Dashboard.'
                      : 'Click water ripple turned off on Dashboard.'
                  );
                }}
                className={`shrink-0 cursor-pointer rounded-xl px-3.5 py-1.5 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-50 ${
                  config.heroClickRippleEnabled
                    ? 'border border-emerald-300 bg-emerald-600 text-white hover:bg-emerald-700'
                    : 'neu-pill text-[#1E293B] hover:text-[#2563EB] dark:text-[#FFF0F6]'
                }`}
              >
                {config.heroClickRippleEnabled ? 'Turn Off' : 'Turn On'}
              </button>
            </div>

            <div className="neu-inset flex items-center justify-between gap-3 rounded-xl px-3.5 py-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                    Highlight Text Scroll
                  </span>
                  <span
                    className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                      config.heroHighlightScrollEnabled
                        ? 'bg-[#EFE94E]/90 text-[#141414]'
                        : 'bg-slate-200 text-slate-600 dark:bg-white/10 dark:text-[#E3AFC6]'
                    }`}
                  >
                    {config.heroHighlightScrollEnabled ? 'Scrolling' : 'Static'}
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] text-[#475569] dark:text-[#E3AFC6]">
                  Scrolls the yellow highlighted headline left-to-right inside its box.
                </p>
              </div>
              <button
                type="button"
                disabled={!isAdmin || busyKey === 'save-config'}
                onClick={() => {
                  const nextVal = !config.heroHighlightScrollEnabled;
                  void persistConfig(
                    { ...config, heroHighlightScrollEnabled: nextVal },
                    nextVal
                      ? 'Highlight headline scroll enabled on Dashboard.'
                      : 'Highlight headline scroll set to static on Dashboard.'
                  );
                }}
                className={`shrink-0 cursor-pointer rounded-xl px-3.5 py-1.5 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-50 ${
                  config.heroHighlightScrollEnabled
                    ? 'border border-[#141414]/20 bg-[#EFE94E] text-[#141414] hover:brightness-95'
                    : 'neu-pill text-[#1E293B] hover:text-[#2563EB] dark:text-[#FFF0F6]'
                }`}
              >
                {config.heroHighlightScrollEnabled ? 'Turn Off' : 'Turn On'}
              </button>
            </div>
          </div>

          <div className="mt-5 border-t border-[#CBD5E1]/70 pt-4 dark:border-white/10">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#334155] dark:text-[#E3AFC6]">
                Active Countries &amp; Beams ({config.heroFlagCountries.length} active)
              </p>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() =>
                    setConfig({
                      ...config,
                      heroFlagCountries: [...DEFAULT_HERO_FLAG_COUNTRIES],
                    })
                  }
                  className="cursor-pointer text-[11px] font-semibold text-[#2563EB] hover:underline whitespace-nowrap shrink-0 dark:text-[#EFE94E]"
                >
                  Reset Default Flags
                </button>
              )}
            </div>

            <div className="mt-3 flex flex-wrap gap-1.5">
              {HERO_FLAG_CATALOG.map((item) => {
                const active = config.heroFlagCountries.includes(item.code);
                return (
                  <button
                    key={item.code}
                    type="button"
                    disabled={!isAdmin}
                    onClick={() => {
                      const exists = config.heroFlagCountries.includes(item.code);
                      const nextList = exists
                        ? config.heroFlagCountries.filter((c) => c !== item.code)
                        : [...config.heroFlagCountries, item.code];
                      if (nextList.length === 0) return;
                      setConfig({ ...config, heroFlagCountries: nextList });
                    }}
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap shrink-0 transition ${
                      active
                        ? 'border-[#2563EB]/70 bg-blue-50/80 text-[#1E293B] dark:border-[#EFE94E]/70 dark:bg-[#0D2959] dark:text-white'
                        : 'border-slate-200/80 bg-white/70 text-[#64748B] opacity-70 hover:opacity-100 dark:border-white/15 dark:bg-white/5 dark:text-[#E3AFC6]'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className="inline-block h-2.5 w-2.5 shrink-0 rounded-full border border-black/25"
                      style={{
                        background: `linear-gradient(135deg, ${item.colors[0]} 33%, ${item.colors[1]} 66%, ${item.colors[2]} 100%)`,
                      }}
                    />
                    <span>{item.name}</span>
                  </button>
                );
              })}

              {config.heroFlagCountries
                .filter((code) => !HERO_FLAG_CATALOG.some((c) => c.code === code))
                .map((customCode) => {
                  const info = getFlagCatalogItem(customCode);
                  return (
                    <button
                      key={customCode}
                      type="button"
                      disabled={!isAdmin}
                      onClick={() => {
                        const nextList = config.heroFlagCountries.filter(
                          (c) => c !== customCode
                        );
                        if (nextList.length === 0) return;
                        setConfig({ ...config, heroFlagCountries: nextList });
                      }}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#2563EB]/70 bg-blue-50/80 px-2.5 py-1 text-[11px] font-semibold text-[#1E293B] whitespace-nowrap shrink-0 dark:border-[#EFE94E]/70 dark:bg-[#0D2959] dark:text-white"
                    >
                      <span
                        aria-hidden="true"
                        className="inline-block h-2.5 w-2.5 shrink-0 rounded-full border border-black/25"
                        style={{
                          background: `linear-gradient(135deg, ${info.colors[0]} 33%, ${info.colors[1]} 66%, ${info.colors[2]} 100%)`,
                        }}
                      />
                      <span>{customCode}</span>
                      {isAdmin && <X className="h-3 w-3 opacity-70" />}
                    </button>
                  );
                })}
            </div>

            {isAdmin && (
              <div className="mt-3 flex items-center gap-2">
                <input
                  type="text"
                  value={customFlagInput}
                  onChange={(e) => setCustomFlagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      const code = normalizeFlagCountryCode(customFlagInput);
                      if (!code) return;
                      if (!config.heroFlagCountries.includes(code)) {
                        setConfig({
                          ...config,
                          heroFlagCountries: [...config.heroFlagCountries, code],
                        });
                      }
                      setCustomFlagInput('');
                    }
                  }}
                  placeholder="Add country name or code (e.g. Turkey, UZ)..."
                  className="neu-inset min-w-0 flex-1 rounded-xl px-3 py-2 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                />
                <button
                  type="button"
                  onClick={() => {
                    const code = normalizeFlagCountryCode(customFlagInput);
                    if (!code) return;
                    if (!config.heroFlagCountries.includes(code)) {
                      setConfig({
                        ...config,
                        heroFlagCountries: [...config.heroFlagCountries, code],
                      });
                    }
                    setCustomFlagInput('');
                  }}
                  className="neu-pill inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-xl px-3.5 py-2 text-xs font-semibold text-[#1E293B] whitespace-nowrap dark:text-[#FFF0F6]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODULE 2: SCAN FILE SETTINGS                                        */}
      {/* =================================================================== */}
      {activeModule === 'scan' && (
        <div className="space-y-4">
          <div className="inline-flex flex-wrap items-center gap-1.5 rounded-xl bg-slate-100/80 p-1 dark:bg-white/5">
            {(
              [
                { id: 'ai', label: 'AI Extraction Engine', icon: Sparkles },
                { id: 'durations', label: `Scholaro Rules (${durations.length})`, icon: Globe2 },
              ] as const
            ).map((st) => {
              const Icon = st.icon;
              const active = scanSubTab === st.id;
              return (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => {
                    setConfirmKey(null);
                    setScanSubTab(st.id);
                  }}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                    active
                      ? 'bg-white text-[#1E3A8A] shadow-xs dark:bg-[#2A1421] dark:text-[#EFE94E]'
                      : 'text-[#475569] hover:text-[#1E293B] dark:text-[#E3AFC6] dark:hover:text-white'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {st.label}
                </button>
              );
            })}
          </div>

          {scanSubTab === 'ai' && (
            <div className="neu-card rounded-2xl p-5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="font-serif-display text-lg font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                    AI Extraction Engine &amp; Model Upgrade
                  </h2>
                  <p className="mt-0.5 text-xs text-[#475569] dark:text-[#E3AFC6]">
                    Switch or upgrade active LLM models and vision automation live without restarting.
                  </p>
                </div>
                <Cpu className="h-5 w-5 text-[#2563EB] dark:text-[#EFE94E]" />
              </div>

              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#334155] dark:text-[#E3AFC6]">
                    AI Provider
                  </label>
                  <select
                    disabled={!isAdmin}
                    value={config.aiEngine.provider}
                    onChange={(e) => {
                      const nextProvider = e.target.value === 'openai' ? 'openai' : 'gemini';
                      setConfig({
                        ...config,
                        aiEngine: {
                          ...config.aiEngine,
                          provider: nextProvider,
                          primaryModel:
                            nextProvider === 'openai' ? 'gpt-4.1' : 'gemini-3.5-flash-lite',
                          fallbackModel:
                            nextProvider === 'openai' ? 'gpt-4o-mini' : 'gemini-4-hydrogen',
                        },
                      });
                    }}
                    className="neu-inset w-full rounded-xl px-3 py-2 text-xs font-semibold text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                  >
                    <option value="gemini">Google Gemini</option>
                    <option value="openai">OpenAI Vision</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#334155] dark:text-[#E3AFC6]">
                    Max Scan Concurrency
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    disabled={!isAdmin}
                    value={config.aiEngine.maxConcurrency}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        aiEngine: {
                          ...config.aiEngine,
                          maxConcurrency: Number(e.target.value) || 8,
                        },
                      })
                    }
                    className="font-mono-tabular neu-inset w-full rounded-xl px-3 py-2 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#334155] dark:text-[#E3AFC6]">
                    Primary Model
                  </label>
                  <input
                    list="primary-model-presets"
                    disabled={!isAdmin}
                    value={config.aiEngine.primaryModel}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        aiEngine: { ...config.aiEngine, primaryModel: e.target.value },
                      })
                    }
                    className="font-mono-tabular neu-inset w-full rounded-xl px-3 py-2 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                  />
                  <datalist id="primary-model-presets">
                    {(config.aiEngine.provider === 'openai'
                      ? OPENAI_MODEL_PRESETS
                      : GEMINI_MODEL_PRESETS
                    ).map((m) => (
                      <option key={m} value={m} />
                    ))}
                  </datalist>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#334155] dark:text-[#E3AFC6]">
                    Fallback / Fast Model
                  </label>
                  <input
                    list="fallback-model-presets"
                    disabled={!isAdmin}
                    value={config.aiEngine.fallbackModel}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        aiEngine: { ...config.aiEngine, fallbackModel: e.target.value },
                      })
                    }
                    className="font-mono-tabular neu-inset w-full rounded-xl px-3 py-2 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                  />
                  <datalist id="fallback-model-presets">
                    {(config.aiEngine.provider === 'openai'
                      ? OPENAI_MODEL_PRESETS
                      : GEMINI_MODEL_PRESETS
                    ).map((m) => (
                      <option key={m} value={m} />
                    ))}
                  </datalist>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-1 gap-2.5 border-t border-[#CBD5E1]/70 pt-3.5 sm:grid-cols-2 dark:border-white/10">
                <label className="neu-inset flex cursor-pointer items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-xs">
                  <div>
                    <p className="font-semibold text-[#1E293B] dark:text-[#FFF0F6]">
                      Fast-Lite Document Classification
                    </p>
                    <p className="text-[11px] text-[#475569] dark:text-[#E3AFC6]">
                      Rapid auto-sorting pass before deep field extraction.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    disabled={!isAdmin}
                    checked={config.aiEngine.fastLiteClassification}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        aiEngine: {
                          ...config.aiEngine,
                          fastLiteClassification: e.target.checked,
                        },
                      })
                    }
                    className="h-4 w-4 accent-[#2563EB]"
                  />
                </label>

                <label className="neu-inset flex cursor-pointer items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-xs">
                  <div>
                    <p className="font-semibold text-[#1E293B] dark:text-[#FFF0F6]">
                      Auto White-Background Portrait Photo
                    </p>
                    <p className="text-[11px] text-[#475569] dark:text-[#E3AFC6]">
                      Remove non-white studio backdrops before form embedding.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    disabled={!isAdmin}
                    checked={config.aiEngine.autoPhotoWhiteBg}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        aiEngine: {
                          ...config.aiEngine,
                          autoPhotoWhiteBg: e.target.checked,
                        },
                      })
                    }
                    className="h-4 w-4 accent-[#2563EB]"
                  />
                </label>

                <label className="neu-inset flex cursor-pointer items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-xs sm:col-span-2">
                  <div>
                    <p className="font-semibold text-[#1E293B] dark:text-[#FFF0F6]">
                      Hybrid 4-Engine Parallel Strategy (Fast-Lite + Deep Vision + Batch-4 + Dual/Rescue)
                    </p>
                    <p className="text-[11px] text-[#475569] dark:text-[#E3AFC6]">
                      Routes heavy primary docs to Deep Vision, groups supporting docs up to 4 per batch, and runs Dual/Rescue gap-filling.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    disabled={!isAdmin}
                    checked={config.aiEngine.hybridMultiEngine}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        aiEngine: {
                          ...config.aiEngine,
                          hybridMultiEngine: e.target.checked,
                        },
                      })
                    }
                    className="h-4 w-4 accent-[#2563EB]"
                  />
                </label>

                <label className="neu-inset flex cursor-pointer items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-xs sm:col-span-2">
                  <div>
                    <p className="font-semibold text-[#1E293B] dark:text-[#FFF0F6]">
                      Photo + Text Only Storage Mode (Auto-Delete Heavy Scan PDFs & Docs After Save)
                    </p>
                    <p className="text-[11px] text-[#475569] dark:text-[#E3AFC6]">
                      Keeps all extracted portfolio data and the student portrait photo cleanly in the database while deleting raw PDF/DOC/JPG scan files immediately after saving.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    disabled={!isAdmin}
                    checked={config.aiEngine.keepPhotoOnlyAfterSave !== false}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        aiEngine: {
                          ...config.aiEngine,
                          keepPhotoOnlyAfterSave: e.target.checked,
                        },
                      })
                    }
                    className="h-4 w-4 accent-[#2563EB]"
                  />
                </label>
              </div>

              {/* Separate Scan Animation Mode Selector */}
              <div className="mt-5 border-t border-[#CBD5E1]/70 pt-4 dark:border-white/10">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                      Scan File Animation Style
                    </h3>
                    <p className="mt-0.5 text-[11px] text-[#475569] dark:text-[#E3AFC6]">
                      Choose between the previous OCR Shredder Matrix, the new 4-Engine AI Agent Pipeline, or both combined.
                    </p>
                  </div>
                  {isAdmin && (
                    <button
                      type="button"
                      disabled={busyKey === 'save-config'}
                      onClick={() =>
                        void persistConfig(
                          config,
                          `Scan animation switched to "${
                            config.scanAnimationMode === 'agent_pipeline'
                              ? '4-Engine AI Agent'
                              : config.scanAnimationMode === 'shredder'
                              ? 'OCR Shredder Matrix'
                              : 'Both Combined'
                          }".`
                        )
                      }
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-white/60 bg-[#2563EB] px-3.5 py-1.5 text-xs font-semibold text-white shadow-[2px_2px_6px_rgba(145,160,185,0.4)] transition hover:bg-[#1d4ed8] whitespace-nowrap shrink-0 dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414]"
                    >
                      <Check className="h-3.5 w-3.5" />
                      Apply Animation
                    </button>
                  )}
                </div>

                <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  {(
                    [
                      {
                        id: 'shredder' as ScanAnimationMode,
                        title: 'OCR Shredder Matrix',
                        subtitle: 'Previous: Flying Docs -> Beam',
                        icon: ScanLine,
                      },
                      {
                        id: 'agent_pipeline' as ScanAnimationMode,
                        title: 'AI Agent 4-Engine Flow',
                        subtitle: 'New: Step-by-step live graph',
                        icon: Bot,
                      },
                      {
                        id: 'both' as ScanAnimationMode,
                        title: 'Both Combined',
                        subtitle: 'Shredder top + Agent graph below',
                        icon: Layers,
                      },
                    ] as const
                  ).map((opt) => {
                    const Icon = opt.icon;
                    const selected = config.scanAnimationMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={!isAdmin}
                        onClick={() =>
                          setConfig({
                            ...config,
                            scanAnimationMode: opt.id,
                          })
                        }
                        className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 text-left transition ${
                          selected
                            ? 'border-[#2563EB] bg-blue-50/75 shadow-[0_0_0_2px_rgba(37,99,235,0.14)] dark:border-[#EFE94E] dark:bg-[#1E142B] dark:shadow-[0_0_0_2px_rgba(239,233,78,0.18)]'
                            : 'border-slate-200/80 bg-white/75 hover:border-slate-300 dark:border-white/15 dark:bg-white/5 dark:hover:border-white/30'
                        }`}
                      >
                        <div
                          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                            selected
                              ? 'bg-[#2563EB] text-white dark:bg-[#EFE94E] dark:text-[#141414]'
                              : 'bg-slate-100 text-slate-600 dark:bg-white/10 dark:text-[#E3AFC6]'
                          }`}
                        >
                          <Icon className="h-5 w-5" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1">
                            <span className="truncate text-xs font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                              {opt.title}
                            </span>
                            {selected && (
                              <Check className="h-3.5 w-3.5 shrink-0 text-[#2563EB] dark:text-[#EFE94E]" />
                            )}
                          </div>
                          <p className="mt-0.5 truncate text-[11px] text-[#475569] dark:text-[#E3AFC6]">
                            {opt.subtitle}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {isAdmin && (
                <div className="mt-4 flex justify-end">
                  <button
                    type="button"
                    disabled={busyKey === 'save-config'}
                    onClick={() => void persistConfig(config, 'Scan File AI settings saved.')}
                    className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-white/60 bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white shadow-[3px_3px_8px_rgba(145,160,185,0.4)] transition hover:bg-[#1d4ed8] dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414]"
                  >
                    <Save className="h-3.5 w-3.5" />
                    {busyKey === 'save-config' ? 'Saving...' : 'Save Scan Settings'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* MODULE 3: STUDENTS SETTINGS SUB-NAVIGATION                          */}
      {/* =================================================================== */}
      {activeModule === 'students' && (
        <div className="space-y-4">
          <div className="inline-flex flex-wrap items-center gap-1.5 rounded-xl bg-slate-100/80 p-1 dark:bg-white/5">
            {(
              [
                ...(isAdmin
                  ? ([{ id: 'portfolios', label: `Portfolios Manager (${students.length})`, icon: Users }] as const)
                  : []),
                { id: 'validity', label: 'Validity & Alert Windows', icon: ShieldAlert },
                { id: 'extension', label: 'Extension & Autofill API', icon: KeyRound },
              ] as const
            ).map((st) => {
              const Icon = st.icon;
              const active = studentsSubTab === st.id;
              return (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => {
                    setConfirmKey(null);
                    setStudentsSubTab(st.id);
                  }}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                    active
                      ? 'bg-white text-[#1E3A8A] shadow-xs dark:bg-[#2A1421] dark:text-[#EFE94E]'
                      : 'text-[#475569] hover:text-[#1E293B] dark:text-[#E3AFC6] dark:hover:text-white'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {st.label}
                </button>
              );
            })}
          </div>

          {studentsSubTab === 'validity' && (
            <div className="neu-card rounded-2xl p-5">
              <h2 className="font-serif-display text-lg font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                Medical &amp; Non-Criminal Validity Thresholds
              </h2>
              <p className="mt-0.5 text-xs text-[#475569] dark:text-[#E3AFC6]">
                Configure how many months remaining trigger an expiry update alert (default 3 months) and default validity span from issue date.
              </p>

              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#334155] dark:text-[#E3AFC6]">
                    Medical Alert Window (Months)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={24}
                    disabled={!isAdmin}
                    value={config.compliance.medicalAlertMonths}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        compliance: {
                          ...config.compliance,
                          medicalAlertMonths: Number(e.target.value) || 3,
                        },
                      })
                    }
                    className="font-mono-tabular neu-inset w-full rounded-xl px-3 py-2 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#334155] dark:text-[#E3AFC6]">
                    Non-Criminal Alert Window (Months)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={24}
                    disabled={!isAdmin}
                    value={config.compliance.nonCriminalAlertMonths}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        compliance: {
                          ...config.compliance,
                          nonCriminalAlertMonths: Number(e.target.value) || 3,
                        },
                      })
                    }
                    className="font-mono-tabular neu-inset w-full rounded-xl px-3 py-2 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#334155] dark:text-[#E3AFC6]">
                    Default Medical Validity (Months)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={36}
                    disabled={!isAdmin}
                    value={config.compliance.defaultMedicalValidityMonths}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        compliance: {
                          ...config.compliance,
                          defaultMedicalValidityMonths: Number(e.target.value) || 6,
                        },
                      })
                    }
                    className="font-mono-tabular neu-inset w-full rounded-xl px-3 py-2 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#334155] dark:text-[#E3AFC6]">
                    Default Non-Criminal Validity (Months)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={36}
                    disabled={!isAdmin}
                    value={config.compliance.defaultNonCriminalValidityMonths}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        compliance: {
                          ...config.compliance,
                          defaultNonCriminalValidityMonths: Number(e.target.value) || 6,
                        },
                      })
                    }
                    className="font-mono-tabular neu-inset w-full rounded-xl px-3 py-2 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                  />
                </div>
              </div>

              {isAdmin && (
                <div className="mt-4 flex justify-end">
                  <button
                    type="button"
                    disabled={busyKey === 'save-config'}
                    onClick={() => void persistConfig(config, 'Validity thresholds saved.')}
                    className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-white/60 bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white shadow-[3px_3px_8px_rgba(145,160,185,0.4)] transition hover:bg-[#1d4ed8] dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414]"
                  >
                    <Save className="h-3.5 w-3.5" />
                    {busyKey === 'save-config' ? 'Saving...' : 'Save Alert Windows'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* MODULE 4: OFFLINE FORM SETTINGS SUB-NAVIGATION                      */}
      {/* =================================================================== */}
      {activeModule === 'offline-forms' && (
        <div className="space-y-4">
          {isAdmin ? (
            <>
              <div className="inline-flex flex-wrap items-center gap-1.5 rounded-xl bg-slate-100/80 p-1 dark:bg-white/5">
                {(
                  [
                    {
                      id: 'manager',
                      label: 'Upload, Edit & Trash',
                      icon: Upload,
                    },
                    {
                      id: 'rules',
                      label: `Autofill Rules (${config.offlineFormRules.length + (config.universityOfflineRules || []).length})`,
                      icon: ShieldCheck,
                    },
                    {
                      id: 'templates',
                      label: `Form Templates (${offlineForms.length})`,
                      icon: FilePenLine,
                    },
                    { id: 'referee', label: 'Default Referee Details', icon: UserCheck },
                  ] as const
                ).map((st) => {
                  const Icon = st.icon;
                  const active = formsSubTab === st.id;
                  return (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => {
                        setConfirmKey(null);
                        setFormsSubTab(st.id);
                      }}
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                        active
                          ? 'bg-white text-[#1E3A8A] shadow-xs dark:bg-[#2A1421] dark:text-[#EFE94E]'
                          : 'text-[#475569] hover:text-[#1E293B] dark:text-[#E3AFC6] dark:hover:text-white'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {st.label}
                    </button>
                  );
                })}
              </div>

              {formsSubTab === 'manager' && (
                <OfflineFormPage
                  mode="manage"
                  onNotify={onNotify}
                  onLibraryChanged={() => {
                    void loadAllData();
                    onOfflineFormsChanged?.();
                  }}
                />
              )}

              {formsSubTab === 'referee' && (
                <div className="neu-card rounded-2xl p-5">
                  <h2 className="font-serif-display text-lg font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                    Default Signatory &amp; Referee Profile
                  </h2>
                  <p className="mt-0.5 text-xs text-[#475569] dark:text-[#E3AFC6]">
                    Default referee and agency office contact details automatically injected into generated offline forms and new student portfolios.
                  </p>

                  <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#334155] dark:text-[#E3AFC6]">
                        Referee / Agency Name
                      </label>
                      <input
                        type="text"
                        value={config.referee.name}
                        onChange={(e) =>
                          setConfig({
                            ...config,
                            referee: { ...config.referee, name: e.target.value },
                          })
                        }
                        className="neu-inset w-full rounded-xl px-3 py-2 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#334155] dark:text-[#E3AFC6]">
                        Referee Institution
                      </label>
                      <input
                        type="text"
                        value={config.referee.institution}
                        onChange={(e) =>
                          setConfig({
                            ...config,
                            referee: { ...config.referee, institution: e.target.value },
                          })
                        }
                        className="neu-inset w-full rounded-xl px-3 py-2 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#334155] dark:text-[#E3AFC6]">
                        Referee Title / Role
                      </label>
                      <input
                        type="text"
                        value={config.referee.title}
                        onChange={(e) =>
                          setConfig({
                            ...config,
                            referee: { ...config.referee, title: e.target.value },
                          })
                        }
                        className="neu-inset w-full rounded-xl px-3 py-2 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#334155] dark:text-[#E3AFC6]">
                        Referee Phone
                      </label>
                      <input
                        type="text"
                        value={config.referee.phone}
                        onChange={(e) =>
                          setConfig({
                            ...config,
                            referee: { ...config.referee, phone: e.target.value },
                          })
                        }
                        className="font-mono-tabular neu-inset w-full rounded-xl px-3 py-2 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#334155] dark:text-[#E3AFC6]">
                        Referee Email
                      </label>
                      <input
                        type="email"
                        value={config.referee.email}
                        onChange={(e) =>
                          setConfig({
                            ...config,
                            referee: { ...config.referee, email: e.target.value },
                          })
                        }
                        className="neu-inset w-full rounded-xl px-3 py-2 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#334155] dark:text-[#E3AFC6]">
                        Referee Office Address
                      </label>
                      <input
                        type="text"
                        value={config.referee.address}
                        onChange={(e) =>
                          setConfig({
                            ...config,
                            referee: { ...config.referee, address: e.target.value },
                          })
                        }
                        className="neu-inset w-full rounded-xl px-3 py-2 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                      />
                    </div>
                  </div>

                  <div className="mt-4 flex justify-end">
                    <button
                      type="button"
                      disabled={busyKey === 'save-config'}
                      onClick={() =>
                        void persistConfig(config, 'Default referee details saved.')
                      }
                      className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-white/60 bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white shadow-[3px_3px_8px_rgba(145,160,185,0.4)] transition hover:bg-[#1d4ed8] dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414]"
                    >
                      <Save className="h-3.5 w-3.5" />
                      {busyKey === 'save-config' ? 'Saving...' : 'Save Referee Details'}
                    </button>
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="neu-card rounded-2xl p-6 text-xs text-[#475569] dark:text-[#E3AFC6]">
              Offline Form rules, templates, and referee configuration require an Admin account.
            </div>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* MODULE 5: CRM ADMIN PANEL                                           */}
      {/* =================================================================== */}
      {activeModule === 'crm-admin' && (
        <div className="space-y-4">
          <div className="inline-flex flex-wrap items-center gap-1.5 rounded-xl bg-slate-100/80 p-1 dark:bg-white/5">
            {(
              [
                { id: 'branding', label: 'Branding & Backup', icon: Database },
                ...(isAdmin
                  ? ([
                      {
                        id: 'universities',
                        label: `Universities (${universities.length})`,
                        icon: Building2,
                      },
                      { id: 'majors', label: `Majors (${majors.length})`, icon: GraduationCap },
                      {
                        id: 'staff',
                        label: `Staff & Roles (${staffUsers.length})`,
                        icon: UserCheck,
                      },
                      { id: 'logs', label: `Audit Logs (${auditLogs.length})`, icon: ShieldCheck },
                    ] as const)
                  : []),
              ] as const
            ).map((st) => {
              const Icon = st.icon;
              const active = adminSubTab === st.id;
              return (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => {
                    setConfirmKey(null);
                    setAdminSubTab(st.id);
                  }}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                    active
                      ? 'bg-white text-[#1E3A8A] shadow-xs dark:bg-[#2A1421] dark:text-[#EFE94E]'
                      : 'text-[#475569] hover:text-[#1E293B] dark:text-[#E3AFC6] dark:hover:text-white'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {st.label}
                </button>
              );
            })}
          </div>

          {adminSubTab === 'branding' && (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <div className="neu-card rounded-2xl p-5">
                <h2 className="font-serif-display text-lg font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                  CRM Workspace Branding
                </h2>
                <p className="mt-0.5 text-xs text-[#475569] dark:text-[#E3AFC6]">
                  Customize the agency brand name and subtitle shown in the CRM sidebar header.
                </p>

                <div className="mt-4 space-y-3">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#334155] dark:text-[#E3AFC6]">
                      CRM Agency Name
                    </label>
                    <input
                      type="text"
                      disabled={!isAdmin}
                      value={config.agencyName}
                      onChange={(e) => setConfig({ ...config, agencyName: e.target.value })}
                      className="neu-inset w-full rounded-xl px-3 py-2 text-xs font-medium text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#334155] dark:text-[#E3AFC6]">
                      Header Subtitle
                    </label>
                    <input
                      type="text"
                      disabled={!isAdmin}
                      value={config.agencySubtitle}
                      onChange={(e) => setConfig({ ...config, agencySubtitle: e.target.value })}
                      className="neu-inset w-full rounded-xl px-3 py-2 text-xs font-medium text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                    />
                  </div>
                </div>

                {isAdmin && (
                  <div className="mt-4 flex justify-end">
                    <button
                      type="button"
                      disabled={busyKey === 'save-config'}
                      onClick={() => void persistConfig(config, 'CRM branding updated.')}
                      className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-white/60 bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white shadow-[3px_3px_8px_rgba(145,160,185,0.4)] transition hover:bg-[#1d4ed8] dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414]"
                    >
                      <Save className="h-3.5 w-3.5" />
                      {busyKey === 'save-config' ? 'Saving...' : 'Save Branding'}
                    </button>
                  </div>
                )}
              </div>

              <div className="neu-card rounded-2xl p-5">
                <h2 className="font-serif-display text-lg font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                  System Summary, Backup &amp; Defaults
                </h2>
                <p className="mt-0.5 text-xs text-[#475569] dark:text-[#E3AFC6]">
                  Live CRM database counts, full JSON backup export, and factory default restore.
                </p>

                {summary && (
                  <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                    <div className="neu-inset rounded-xl px-3 py-2">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-[#475569] dark:text-[#E3AFC6]">
                        Students
                      </p>
                      <p className="font-mono-tabular mt-0.5 text-base font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                        {summary.counts.students}
                      </p>
                    </div>
                    <div className="neu-inset rounded-xl px-3 py-2">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-[#475569] dark:text-[#E3AFC6]">
                        Universities
                      </p>
                      <p className="font-mono-tabular mt-0.5 text-base font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                        {summary.counts.universities}{' '}
                        <span className="text-[11px] font-medium text-[#475569] dark:text-[#E3AFC6]">
                          ({summary.counts.universitiesWithCredentials})
                        </span>
                      </p>
                    </div>
                    <div className="neu-inset rounded-xl px-3 py-2">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-[#475569] dark:text-[#E3AFC6]">
                        Majors
                      </p>
                      <p className="font-mono-tabular mt-0.5 text-base font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                        {summary.counts.majors}
                      </p>
                    </div>
                    <div className="neu-inset rounded-xl px-3 py-2">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-[#475569] dark:text-[#E3AFC6]">
                        Offline Forms
                      </p>
                      <p className="font-mono-tabular mt-0.5 text-base font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                        {summary.counts.offlineForms}
                      </p>
                    </div>
                    <div className="neu-inset rounded-xl px-3 py-2">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-[#475569] dark:text-[#E3AFC6]">
                        Staff Users
                      </p>
                      <p className="font-mono-tabular mt-0.5 text-base font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                        {summary.counts.staffUsers}
                      </p>
                    </div>
                    <div className="neu-inset rounded-xl px-3 py-2">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-[#2563EB] dark:text-[#EFE94E]">
                        Active AI
                      </p>
                      <p className="font-mono-tabular mt-0.5 truncate text-xs font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                        {config.aiEngine.primaryModel}
                      </p>
                    </div>
                  </div>
                )}

                {isAdmin && (
                  <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-200/70 pt-4 dark:border-white/10">
                    <button
                      type="button"
                      disabled={busyKey === 'export-backup'}
                      onClick={() => void handleExportBackup()}
                      className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-white/60 bg-[#EFE94E] px-3.5 py-2 text-xs font-bold text-[#141414] whitespace-nowrap shadow-[3px_3px_8px_rgba(145,160,185,0.4)] transition hover:brightness-95 dark:border-white/15"
                    >
                      <Database className="h-3.5 w-3.5" />
                      Export Backup (.json)
                    </button>

                    {confirmKey === 'reset-config' ? (
                      <div className="inline-flex items-center gap-1.5 rounded-xl border border-red-300 bg-red-50/90 px-2.5 py-1.5 text-xs dark:border-red-500/40 dark:bg-red-950/40">
                        <span className="font-bold text-red-900 dark:text-red-200">
                          Reset defaults?
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleResetConfig()}
                          className="rounded-lg bg-red-600 px-2 py-0.5 font-semibold text-white hover:bg-red-700"
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmKey(null)}
                          className="neu-pill rounded-lg px-2 py-0.5 font-semibold text-[#1E293B] dark:text-[#FFF0F6]"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmKey('reset-config')}
                        className="neu-pill inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold text-[#1E293B] whitespace-nowrap transition hover:text-red-600 dark:text-[#FFF0F6]"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Reset Defaults
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* CRM ADMIN: UNIVERSITIES & PORTAL VAULT */}
      {activeModule === 'crm-admin' && adminSubTab === 'universities' && isAdmin && (
        <div className="neu-card rounded-2xl p-5">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div>
              <h2 className="font-serif-display text-lg font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                Universities &amp; Encrypted Portal Vault ({universities.length})
              </h2>
              <p className="text-xs text-[#475569] dark:text-[#E3AFC6]">
                Add universities, import Excel/CSV login sheets, reveal &amp; edit portal credentials, or delete universities.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={excelInputRef}
                type="file"
                accept=".xlsx,.xls,.csv,.txt"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleImportExcelVault(file);
                }}
              />
              <button
                type="button"
                disabled={busyKey === 'import-excel'}
                onClick={() => excelInputRef.current?.click()}
                className="neu-pill inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold text-[#1E293B] transition hover:text-[#2563EB] dark:text-[#F5EE9D]"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                {busyKey === 'import-excel' ? 'Syncing Excel...' : 'Sync Excel / CSV'}
              </button>
              <button
                type="button"
                onClick={() => setShowAddUni((v) => !v)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-white/60 bg-[#2563EB] px-3.5 py-2 text-xs font-semibold text-white shadow-[4px_4px_10px_rgba(145,160,185,0.45)] transition hover:bg-[#1d4ed8] dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414]"
              >
                <Plus className="h-3.5 w-3.5" />
                Add University
              </button>
            </div>
          </div>

          {showAddUni && (
            <form
              onSubmit={handleCreateUniversity}
              className="neu-inset mt-4 grid grid-cols-1 gap-3 rounded-xl p-4 sm:grid-cols-2 lg:grid-cols-4"
            >
              <input
                type="text"
                required
                value={newUni.name}
                onChange={(e) => setNewUni({ ...newUni, name: e.target.value })}
                placeholder="University Name *"
                className="neu-inset rounded-lg px-3 py-2 text-xs text-[#1E293B] outline-none lg:col-span-2 dark:text-[#FFF0F6]"
              />
              <input
                type="text"
                value={newUni.country}
                onChange={(e) => setNewUni({ ...newUni, country: e.target.value })}
                placeholder="Country (e.g. China)"
                className="neu-inset rounded-lg px-3 py-2 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
              />
              <input
                type="text"
                value={newUni.city}
                onChange={(e) => setNewUni({ ...newUni, city: e.target.value })}
                placeholder="City (e.g. Beijing)"
                className="neu-inset rounded-lg px-3 py-2 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
              />
              <input
                type="text"
                value={newUni.portalUrl}
                onChange={(e) => setNewUni({ ...newUni, portalUrl: e.target.value })}
                placeholder="Portal URL (https://...)"
                className="neu-inset rounded-lg px-3 py-2 text-xs text-[#1E293B] outline-none lg:col-span-2 dark:text-[#FFF0F6]"
              />
              <input
                type="text"
                value={newUni.username}
                onChange={(e) => setNewUni({ ...newUni, username: e.target.value })}
                placeholder="Portal Username"
                className="neu-inset rounded-lg px-3 py-2 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
              />
              <input
                type="text"
                value={newUni.password}
                onChange={(e) => setNewUni({ ...newUni, password: e.target.value })}
                placeholder="Portal Password"
                className="neu-inset rounded-lg px-3 py-2 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
              />
              <input
                type="text"
                value={newUni.notes}
                onChange={(e) => setNewUni({ ...newUni, notes: e.target.value })}
                placeholder="Intake / Scholarship notes..."
                className="neu-inset rounded-lg px-3 py-2 text-xs text-[#1E293B] outline-none sm:col-span-2 lg:col-span-3 dark:text-[#FFF0F6]"
              />
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={busyKey === 'create-uni'}
                  className="flex-1 cursor-pointer rounded-lg border border-white/60 bg-[#2563EB] px-3 py-2 text-xs font-semibold text-white shadow-[3px_3px_8px_rgba(145,160,185,0.45)] hover:bg-[#1d4ed8] dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414]"
                >
                  Create University
                </button>
                <button
                  type="button"
                  onClick={() => setShowAddUni(false)}
                  className="neu-pill cursor-pointer rounded-lg px-3 py-2 text-xs font-semibold text-[#1E293B] dark:text-[#FFF0F6]"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          <div className="relative mt-4">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#475569] dark:text-[#E3AFC6]" />
            <input
              type="text"
              value={uniSearch}
              onChange={(e) => setUniSearch(e.target.value)}
              placeholder="Search university name, city, or notes..."
              className="neu-inset w-full rounded-xl py-2 pl-9 pr-3 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
            />
          </div>

          <div className="neu-inset mt-4 max-h-[520px] overflow-y-auto divide-y divide-[#CBD5E1]/70 rounded-xl dark:divide-white/10">
            {filteredUniversities.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#475569] dark:text-[#E3AFC6]">
                No universities matched your search.
              </div>
            ) : (
              filteredUniversities.map((u) => {
                const isEditing = editingUniId === u.id;
                const revealed = revealedUniIds[u.id];
                const delKey = `del-uni-${u.id}`;
                return (
                  <div key={u.id} className="p-4">
                    {isEditing ? (
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                        <input
                          type="text"
                          value={editUniDraft.name}
                          onChange={(e) => setEditUniDraft({ ...editUniDraft, name: e.target.value })}
                          placeholder="University Name"
                          className="neu-inset rounded-lg px-3 py-1.5 text-xs font-semibold text-[#1E293B] outline-none lg:col-span-2 dark:text-[#FFF0F6]"
                        />
                        <input
                          type="text"
                          value={editUniDraft.country}
                          onChange={(e) =>
                            setEditUniDraft({ ...editUniDraft, country: e.target.value })
                          }
                          placeholder="Country"
                          className="neu-inset rounded-lg px-3 py-1.5 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                        />
                        <input
                          type="text"
                          value={editUniDraft.city}
                          onChange={(e) => setEditUniDraft({ ...editUniDraft, city: e.target.value })}
                          placeholder="City"
                          className="neu-inset rounded-lg px-3 py-1.5 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                        />
                        <input
                          type="text"
                          value={editUniDraft.portalUrl}
                          onChange={(e) =>
                            setEditUniDraft({ ...editUniDraft, portalUrl: e.target.value })
                          }
                          placeholder="Portal URL"
                          className="neu-inset rounded-lg px-3 py-1.5 text-xs text-[#1E293B] outline-none lg:col-span-2 dark:text-[#FFF0F6]"
                        />
                        <input
                          type="text"
                          value={editUniDraft.username}
                          onChange={(e) =>
                            setEditUniDraft({ ...editUniDraft, username: e.target.value })
                          }
                          placeholder="Portal Username"
                          className="neu-inset rounded-lg px-3 py-1.5 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                        />
                        <input
                          type="text"
                          value={editUniDraft.password}
                          onChange={(e) =>
                            setEditUniDraft({ ...editUniDraft, password: e.target.value })
                          }
                          placeholder="Portal Password"
                          className="neu-inset rounded-lg px-3 py-1.5 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                        />
                        <input
                          type="text"
                          value={editUniDraft.notes}
                          onChange={(e) =>
                            setEditUniDraft({ ...editUniDraft, notes: e.target.value })
                          }
                          placeholder="Notes"
                          className="neu-inset rounded-lg px-3 py-1.5 text-xs text-[#1E293B] outline-none sm:col-span-2 lg:col-span-3 dark:text-[#FFF0F6]"
                        />
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void handleSaveUniversityEdit(u.id)}
                            className="inline-flex flex-1 cursor-pointer items-center justify-center gap-1 rounded-lg border border-white/60 bg-[#2563EB] px-3 py-1.5 text-xs font-semibold text-white shadow-[3px_3px_8px_rgba(145,160,185,0.4)] hover:bg-[#1d4ed8] dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414]"
                          >
                            <Check className="h-3.5 w-3.5" />
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingUniId(null)}
                            className="neu-pill cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold text-[#1E293B] dark:text-[#FFF0F6]"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-sm font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                              {u.name}
                            </p>
                            <span className="neu-pill rounded px-2 py-0.5 text-[11px] font-medium text-[#475569] dark:text-[#E3AFC6]">
                              {u.country}
                              {u.city ? ` • ${u.city}` : ''}
                            </span>
                            {u.hasCredentials && (
                              <span className="rounded bg-emerald-500/10 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                                Credentials Vaulted
                              </span>
                            )}
                          </div>
                          {u.defaultPortalUrl && (
                            <p className="font-mono-tabular truncate text-[11px] text-[#475569] dark:text-[#E3AFC6]">
                              {u.defaultPortalUrl}
                            </p>
                          )}
                          {u.notes && (
                            <p className="text-xs text-[#475569] dark:text-[#E3AFC6]">{u.notes}</p>
                          )}
                          {revealed && (
                            <div className="neu-card mt-1.5 flex flex-wrap items-center gap-3 rounded-lg px-3 py-2 text-xs">
                              <span>
                                <strong>User:</strong>{' '}
                                <code className="font-mono-tabular">{revealed.username || '—'}</code>
                              </span>
                              <span>
                                <strong>Pass:</strong>{' '}
                                <code className="font-mono-tabular">{revealed.password || '—'}</code>
                              </span>
                            </div>
                          )}
                        </div>

                        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleRevealUni(u)}
                            className="neu-pill inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-[#1E293B] hover:text-[#2563EB] dark:text-[#FFF0F6]"
                          >
                            {revealed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                            {revealed ? 'Hide' : 'Reveal'}
                          </button>
                          <button
                            type="button"
                            onClick={() => void startEditUniversity(u)}
                            className="neu-pill inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-[#1E293B] hover:text-[#2563EB] dark:text-[#FFF0F6]"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                            Edit
                          </button>
                          {confirmKey === delKey ? (
                            <div className="inline-flex items-center gap-1 rounded-lg border border-red-300 bg-red-50 px-2 py-1 text-xs dark:border-red-500/40 dark:bg-red-950/40">
                              <button
                                type="button"
                                onClick={() => void handleDeleteUniversity(u.id)}
                                className="rounded bg-red-600 px-2 py-0.5 font-semibold text-white"
                              >
                                Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmKey(null)}
                                className="px-1.5 text-[#475569] dark:text-slate-300"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmKey(delKey)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-red-200 px-2.5 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 dark:border-red-500/30 dark:text-red-400 dark:hover:bg-red-950/30"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              Delete
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* CRM ADMIN: MAJORS DIRECTORY */}
      {activeModule === 'crm-admin' && adminSubTab === 'majors' && isAdmin && (
        <div className="neu-card rounded-2xl p-5">
          <h2 className="font-serif-display text-lg font-bold text-[#1E293B] dark:text-[#FFF0F6]">
            Majors &amp; Degree Programs ({majors.length})
          </h2>
          <p className="mt-0.5 text-xs text-[#475569] dark:text-[#E3AFC6]">
            Add new study programs, rename existing majors across applications, change degree levels, or delete unused majors.
          </p>

          <form
            onSubmit={handleAddMajor}
            className="neu-inset mt-4 grid grid-cols-1 gap-3 rounded-xl p-4 sm:grid-cols-12"
          >
            <input
              type="text"
              value={newMajorName}
              onChange={(e) => setNewMajorName(e.target.value)}
              placeholder="Major Name (e.g. Aeronautical Engineering)"
              className="neu-inset rounded-lg px-3 py-2 text-xs text-[#1E293B] outline-none sm:col-span-6 dark:text-[#FFF0F6]"
            />
            <select
              value={newMajorDegree}
              onChange={(e) => setNewMajorDegree(e.target.value)}
              className="neu-inset rounded-lg px-3 py-2 text-xs text-[#1E293B] outline-none sm:col-span-4 dark:text-[#FFF0F6]"
            >
              {DEGREE_LEVEL_OPTIONS.map((lvl) => (
                <option key={lvl} value={lvl}>
                  {lvl}
                </option>
              ))}
            </select>
            <button
              type="submit"
              disabled={busyKey === 'add-major'}
              className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-white/60 bg-[#2563EB] px-3 py-2 text-xs font-semibold text-white shadow-[3px_3px_8px_rgba(145,160,185,0.45)] hover:bg-[#1d4ed8] sm:col-span-2 dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414]"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Major
            </button>
          </form>

          <div className="relative mt-4">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#475569] dark:text-[#E3AFC6]" />
            <input
              type="text"
              value={majorSearch}
              onChange={(e) => setMajorSearch(e.target.value)}
              placeholder="Filter majors by name or degree level..."
              className="neu-inset w-full rounded-xl py-2 pl-9 pr-3 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
            />
          </div>

          <div className="neu-inset mt-4 max-h-[460px] overflow-y-auto rounded-xl">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-[#E5EBF3] font-semibold uppercase tracking-wider text-[#334155] dark:bg-[#190C14] dark:text-[#E3AFC6]">
                <tr>
                  <th className="px-3.5 py-2.5">Major Name</th>
                  <th className="px-3.5 py-2.5">Degree Level</th>
                  <th className="px-3.5 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#CBD5E1]/70 dark:divide-white/10">
                {filteredMajors.map((m) => {
                  const isEditing = editingMajorId === m.id;
                  const delKey = `del-major-${m.id}`;
                  return (
                    <tr key={m.id}>
                      <td className="px-3.5 py-2.5 font-semibold text-[#1E293B] dark:text-[#FFF0F6]">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editMajorName}
                            onChange={(e) => setEditMajorName(e.target.value)}
                            className="neu-inset w-full rounded px-2.5 py-1 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                          />
                        ) : (
                          m.name
                        )}
                      </td>
                      <td className="px-3.5 py-2.5 text-[#475569] dark:text-[#E3AFC6]">
                        {isEditing ? (
                          <select
                            value={editMajorDegree}
                            onChange={(e) => setEditMajorDegree(e.target.value)}
                            className="neu-inset rounded px-2.5 py-1 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                          >
                            {DEGREE_LEVEL_OPTIONS.map((lvl) => (
                              <option key={lvl} value={lvl}>
                                {lvl}
                              </option>
                            ))}
                          </select>
                        ) : (
                          m.degreeLevel
                        )}
                      </td>
                      <td className="px-3.5 py-2.5 text-right">
                        {isEditing ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleSaveMajorEdit(m.id)}
                              className="cursor-pointer rounded bg-[#2563EB] px-2.5 py-1 font-semibold text-white dark:bg-[#FF8EB4] dark:text-[#141414]"
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingMajorId(null)}
                              className="neu-pill cursor-pointer rounded px-2.5 py-1 text-[#1E293B] dark:text-[#FFF0F6]"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : confirmKey === delKey ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleDeleteMajor(m.id)}
                              className="rounded bg-red-600 px-2.5 py-1 font-semibold text-white"
                            >
                              Confirm Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmKey(null)}
                              className="neu-pill rounded px-2 py-1 text-[#1E293B] dark:text-[#FFF0F6]"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingMajorId(m.id);
                                setEditMajorName(m.name);
                                setEditMajorDegree(m.degreeLevel);
                              }}
                              className="neu-pill inline-flex cursor-pointer items-center gap-1 rounded px-2.5 py-1 text-[#1E293B] hover:text-[#2563EB] dark:text-[#FFF0F6]"
                            >
                              <Pencil className="h-3 w-3" />
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmKey(delKey)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded border border-red-200 px-2.5 py-1 text-red-600 hover:bg-red-50 dark:border-red-500/30 dark:text-red-400"
                            >
                              <Trash2 className="h-3 w-3" />
                              Delete
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* OFFLINE FORM: AUTOFILL RULES */}
      {activeModule === 'offline-forms' && formsSubTab === 'rules' && isAdmin && (
        <div className="neu-card rounded-2xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-serif-display text-lg font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                  Offline Form Autofill Rules Manager (Banglish)
                </h2>
                <p className="text-xs text-[#475569] dark:text-[#E3AFC6]">
                  Prottek university-er nijer rules ebong sob university-er common (Global) rules ekhane sohoje Banglish-e dekhte, edit korte, add/delete korte, ebong JSON backup rakhte parben.
                </p>
              </div>
            </div>

            {/* Saved Optional Feature: Signature Pad Toggle */}
            <div className="neu-inset mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#CBD5E1]/70 p-4 dark:border-white/10">
              <div className="flex items-start gap-3">
                <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#2563EB]/10 text-[#2563EB] dark:bg-[#FF8EB4]/15 dark:text-[#FF8EB4]">
                  <PenTool className="h-4.5 w-4.5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-xs font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                      Offline Form Signature Pad (Optional)
                    </h3>
                    <span
                      className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                        config.enableOfflineSignaturePad
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                          : 'bg-slate-200 text-slate-600 dark:bg-white/10 dark:text-[#E3AFC6]'
                      }`}
                    >
                      {config.enableOfflineSignaturePad ? 'Active' : 'Disabled'}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-[#475569] dark:text-[#E3AFC6]">
                    Saved here so you can turn the Applicant &amp; Sponsor/Guardian Signature Pad on or off in the Offline Form Fill popup whenever needed.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={busyKey === 'save-config'}
                onClick={() => {
                  const nextVal = !config.enableOfflineSignaturePad;
                  void persistConfig(
                    { ...config, enableOfflineSignaturePad: nextVal },
                    nextVal
                      ? 'Signature Pad enabled on Offline Forms.'
                      : 'Signature Pad hidden from Offline Forms (saved in Control Panel).'
                  );
                }}
                className={`cursor-pointer rounded-xl px-4 py-2 text-xs font-bold transition disabled:opacity-50 ${
                  config.enableOfflineSignaturePad
                    ? 'border border-emerald-300 bg-emerald-600 text-white hover:bg-emerald-700'
                    : 'neu-pill text-[#1E293B] hover:text-[#2563EB] dark:text-[#FFF0F6]'
                }`}
              >
                {config.enableOfflineSignaturePad ? 'Turn Off' : 'Enable Signature Pad'}
              </button>
            </div>

            {/* Saved 5-Star Ratings per Offline Form University */}
            <div className="neu-inset mt-4 rounded-xl border border-[#CBD5E1]/70 p-4 dark:border-white/10">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-400/20 text-amber-500 dark:bg-amber-400/15 dark:text-[#FACC15]">
                    <Star className="h-4.5 w-4.5 fill-current" />
                  </div>
                  <div>
                    <h3 className="text-xs font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                      Offline Form University Ratings (5-Star)
                    </h3>
                    <p className="mt-0.5 text-[11px] text-[#475569] dark:text-[#E3AFC6]">
                      Rate each university&apos;s form quality (1–5 stars). Stars appear in the top-right corner of the university card on the Offline Form page.
                    </p>
                  </div>
                </div>
                <div className="relative w-full max-w-[220px]">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B] dark:text-[#E3AFC6]" />
                  <input
                    type="text"
                    value={ratingSearch}
                    onChange={(e) => setRatingSearch(e.target.value)}
                    placeholder="Filter university..."
                    className="neu-inset w-full rounded-lg py-1.5 pl-8 pr-3 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                  />
                </div>
              </div>

              {offlineRatingBundles.length === 0 ? (
                <p className="mt-3 text-[11px] text-[#64748B] dark:text-[#E3AFC6]">
                  No offline form universities found.
                </p>
              ) : (
                <div className="mt-3 grid gap-2 md:grid-cols-2">
                  {offlineRatingBundles.map((item) => (
                    <div
                      key={item.groupKey}
                      className="flex items-center justify-between gap-2 rounded-xl border border-[#CBD5E1]/60 bg-white/70 px-3 py-2 dark:border-white/10 dark:bg-white/5"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-[#1E293B] dark:text-[#FFF0F6]">
                          {item.universityName}
                        </p>
                        <p className="text-[10px] text-[#64748B] dark:text-[#E3AFC6]">
                          {item.formCount} {item.formCount === 1 ? 'form' : 'forms'} •{' '}
                          {item.rating > 0 ? `${item.rating}/5 stars` : 'Not rated'}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-0.5">
                        {[1, 2, 3, 4, 5].map((starIdx) => (
                          <button
                            key={starIdx}
                            type="button"
                            disabled={busyKey === 'save-config'}
                            onClick={() =>
                              void handleSetUniversityRating(
                                item.groupKey,
                                item.universityName,
                                starIdx
                              )
                            }
                            title={`Set ${item.universityName} to ${starIdx} star${starIdx === 1 ? '' : 's'}`}
                            aria-label={`Rate ${item.universityName} ${starIdx} out of 5 stars`}
                            className="cursor-pointer rounded p-0.5 transition hover:scale-110 disabled:opacity-50"
                          >
                            <Star
                              className={`h-4 w-4 ${
                                starIdx <= item.rating
                                  ? 'fill-[#FACC15] text-amber-500 dark:text-[#FACC15]'
                                  : 'fill-transparent text-slate-300 hover:text-amber-400 dark:text-white/25'
                              }`}
                            />
                          </button>
                        ))}
                        {item.rating > 0 && (
                          <button
                            type="button"
                            disabled={busyKey === 'save-config'}
                            onClick={() =>
                              void handleSetUniversityRating(
                                item.groupKey,
                                item.universityName,
                                0
                              )
                            }
                            title="Clear rating"
                            aria-label={`Clear rating for ${item.universityName}`}
                            className="ml-1 cursor-pointer rounded p-0.5 text-slate-400 transition hover:text-red-500 disabled:opacity-50 dark:text-[#E3AFC6]/60 dark:hover:text-red-400"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="mt-5">
              <OfflineRulesManager
                config={config}
                uploadedUniversityNames={allUploadedUniversityRuleItems}
                busyKey={busyKey}
                onPersistConfig={persistConfig}
                onNotify={onNotify}
              />
            </div>
        </div>
      )}

      {/* OFFLINE FORM: FORM TEMPLATES MANAGER */}
      {activeModule === 'offline-forms' && formsSubTab === 'templates' && isAdmin && (
        <div className="neu-card rounded-2xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-serif-display text-lg font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                  Uploaded Offline Form Templates ({offlineForms.length})
                </h2>
                <p className="text-xs text-[#475569] dark:text-[#E3AFC6]">
                  Upload new forms, rename or reassign university &amp; fill prompts, re-run AI field detection, or delete templates.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowUploadForm((v) => !v)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-white/60 bg-[#2563EB] px-3.5 py-2 text-xs font-semibold text-white shadow-[4px_4px_10px_rgba(145,160,185,0.45)] transition hover:bg-[#1d4ed8] dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414]"
              >
                <Upload className="h-3.5 w-3.5" />
                Upload New Template
              </button>
            </div>

            {showUploadForm && (
              <form
                onSubmit={handleUploadOfflineForm}
                className="neu-inset mt-4 grid grid-cols-1 gap-3 rounded-xl p-4 sm:grid-cols-2"
              >
                <input
                  type="text"
                  required
                  value={uploadFormMeta.universityName}
                  onChange={(e) =>
                    setUploadFormMeta({ ...uploadFormMeta, universityName: e.target.value })
                  }
                  placeholder="University Name (e.g. Beihang University) *"
                  className="neu-inset rounded-lg px-3 py-2 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                />
                <input
                  type="text"
                  value={uploadFormMeta.formTitle}
                  onChange={(e) =>
                    setUploadFormMeta({ ...uploadFormMeta, formTitle: e.target.value })
                  }
                  placeholder="Form Title (auto from file if blank)"
                  className="neu-inset rounded-lg px-3 py-2 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                />
                <input
                  type="text"
                  value={uploadFormMeta.majorName}
                  onChange={(e) =>
                    setUploadFormMeta({ ...uploadFormMeta, majorName: e.target.value })
                  }
                  placeholder="Major Scope (optional)"
                  className="neu-inset rounded-lg px-3 py-2 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                />
                <input
                  ref={formFileInputRef}
                  type="file"
                  accept=".docx,.pdf,.png,.jpg,.jpeg"
                  required
                  className="neu-inset rounded-lg px-3 py-1.5 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                />
                <textarea
                  rows={2}
                  value={uploadFormMeta.fillPrompt}
                  onChange={(e) =>
                    setUploadFormMeta({ ...uploadFormMeta, fillPrompt: e.target.value })
                  }
                  placeholder="Custom autofill instructions / rules for this form..."
                  className="neu-inset rounded-lg px-3 py-2 text-xs text-[#1E293B] outline-none sm:col-span-2 dark:text-[#FFF0F6]"
                />
                <div className="flex gap-2 sm:col-span-2">
                  <button
                    type="submit"
                    disabled={busyKey === 'upload-form'}
                    className="cursor-pointer rounded-lg border border-white/60 bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white shadow-[3px_3px_8px_rgba(145,160,185,0.4)] hover:bg-[#1d4ed8] dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414]"
                  >
                    {busyKey === 'upload-form' ? 'Uploading & Analyzing...' : 'Upload & Analyze'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowUploadForm(false)}
                    className="neu-pill cursor-pointer rounded-lg px-3 py-2 text-xs font-semibold text-[#1E293B] dark:text-[#FFF0F6]"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}

            <div className="relative mt-4">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#475569] dark:text-[#E3AFC6]" />
              <input
                type="text"
                value={formSearch}
                onChange={(e) => setFormSearch(e.target.value)}
                placeholder="Search offline forms by university, title, or filename..."
                className="neu-inset w-full rounded-xl py-2 pl-9 pr-3 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
              />
            </div>

            <div className="neu-inset mt-4 max-h-[460px] overflow-y-auto divide-y divide-[#CBD5E1]/70 rounded-xl dark:divide-white/10">
              {filteredForms.map((f) => {
                const isEditing = editingFormId === f.id;
                const delKey = `del-form-${f.id}`;
                return (
                  <div key={f.id} className="p-4">
                    {isEditing ? (
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                        <input
                          type="text"
                          value={editFormDraft.universityName}
                          onChange={(e) =>
                            setEditFormDraft({ ...editFormDraft, universityName: e.target.value })
                          }
                          placeholder="University Name"
                          className="neu-inset rounded-lg px-3 py-1.5 text-xs font-semibold text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                        />
                        <input
                          type="text"
                          value={editFormDraft.formTitle}
                          onChange={(e) =>
                            setEditFormDraft({ ...editFormDraft, formTitle: e.target.value })
                          }
                          placeholder="Form Title"
                          className="neu-inset rounded-lg px-3 py-1.5 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                        />
                        <input
                          type="text"
                          value={editFormDraft.majorName}
                          onChange={(e) =>
                            setEditFormDraft({ ...editFormDraft, majorName: e.target.value })
                          }
                          placeholder="Major Scope"
                          className="neu-inset rounded-lg px-3 py-1.5 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                        />
                        <textarea
                          rows={2}
                          value={editFormDraft.fillPrompt}
                          onChange={(e) =>
                            setEditFormDraft({ ...editFormDraft, fillPrompt: e.target.value })
                          }
                          placeholder="Custom autofill prompt..."
                          className="neu-inset rounded-lg px-3 py-1.5 text-xs text-[#1E293B] outline-none sm:col-span-3 dark:text-[#FFF0F6]"
                        />
                        <div className="flex gap-2 sm:col-span-3">
                          <button
                            type="button"
                            onClick={() => void handleSaveFormEdit(f.id)}
                            className="cursor-pointer rounded-lg bg-[#2563EB] px-3.5 py-1.5 text-xs font-semibold text-white dark:bg-[#FF8EB4] dark:text-[#141414]"
                          >
                            Save Changes
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingFormId(null)}
                            className="neu-pill cursor-pointer rounded-lg px-3 py-1.5 text-xs text-[#1E293B] dark:text-[#FFF0F6]"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-bold text-[#2563EB] dark:text-[#F5EE9D]">
                              {f.universityName}
                            </span>
                            <span className="text-sm font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                              {f.formTitle}
                            </span>
                            <span className="font-mono-tabular neu-pill rounded px-2 py-0.5 text-[11px] uppercase text-[#1E293B] dark:text-[#FFF0F6]">
                              {f.fileFormat} • {f.slots?.length || 0} slots
                            </span>
                          </div>
                          <p className="mt-0.5 truncate text-[11px] text-[#475569] dark:text-[#E3AFC6]">
                            {f.fileName}
                            {f.fillPrompt ? ` • Prompt: ${f.fillPrompt}` : ''}
                          </p>
                        </div>

                        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setReviewFormTarget({
                                id: f.id,
                                formTitle: f.formTitle,
                                universityName: f.universityName,
                              })
                            }
                            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[#2563EB]/30 bg-[#2563EB]/10 px-2.5 py-1.5 text-xs font-semibold text-[#2563EB] hover:bg-[#2563EB]/15 dark:border-[#FF8EB4]/30 dark:bg-[#FF8EB4]/15 dark:text-[#FF8EB4]"
                          >
                            <ShieldCheck className="h-3.5 w-3.5" />
                            Deep Review
                          </button>
                          <button
                            type="button"
                            disabled={busyKey === `reanalyze-form-${f.id}`}
                            onClick={() => void handleReanalyzeForm(f.id)}
                            className="neu-pill inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-[#1E293B] hover:text-[#2563EB] dark:text-[#F5EE9D]"
                          >
                            <Sparkles className="h-3.5 w-3.5" />
                            Upgrade Slots
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingFormId(f.id);
                              setEditFormDraft({
                                formTitle: f.formTitle,
                                universityName: f.universityName,
                                majorName: f.majorName || '',
                                fillPrompt: f.fillPrompt || '',
                              });
                            }}
                            className="neu-pill inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-[#1E293B] hover:text-[#2563EB] dark:text-[#FFF0F6]"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                            Edit
                          </button>
                          {confirmKey === delKey ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => void handleDeleteForm(f.id)}
                                className="rounded bg-red-600 px-2.5 py-1 text-xs font-semibold text-white"
                              >
                                Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmKey(null)}
                                className="neu-pill rounded px-2 py-1 text-xs text-[#1E293B] dark:text-[#FFF0F6]"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmKey(delKey)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-red-200 px-2.5 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 dark:border-red-500/30 dark:text-red-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              Delete
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
        </div>
      )}

      {/* SCAN FILE: SCHOLARO DURATION CACHE */}
      {activeModule === 'scan' && scanSubTab === 'durations' && (
        <div className="neu-card rounded-2xl p-5">
          <div className="flex items-center gap-2">
            <Globe2 className="h-5 w-5 text-[#2563EB] dark:text-[#FF8EB4]" />
            <h2 className="font-serif-display text-lg font-bold text-[#1E293B] dark:text-[#FFF0F6]">
              Scholaro Country Duration Cache ({durations.length})
            </h2>
          </div>

          {isAdmin && (
            <form
              onSubmit={handleSaveDurationRule}
              className="neu-inset mt-4 grid grid-cols-1 gap-3 rounded-xl p-4 md:grid-cols-12"
            >
              <input
                type="text"
                value={countryKey}
                onChange={(e) => setCountryKey(e.target.value)}
                placeholder="Country (e.g. thailand)"
                className="neu-inset rounded-lg px-3 py-2 text-xs text-[#1E293B] outline-none md:col-span-3 dark:text-[#FFF0F6]"
              />
              <select
                value={levelKey}
                onChange={(e) =>
                  setLevelKey(
                    e.target.value as 'junior_high' | 'senior_high' | 'bachelor' | 'master'
                  )
                }
                className="neu-inset rounded-lg px-3 py-2 text-xs text-[#1E293B] outline-none md:col-span-2 dark:text-[#FFF0F6]"
              >
                <option value="junior_high">Junior High</option>
                <option value="senior_high">Senior High</option>
                <option value="bachelor">Bachelor</option>
                <option value="master">Master</option>
              </select>
              <input
                type="number"
                min={1}
                max={10}
                value={durationYears}
                onChange={(e) => setDurationYears(Number(e.target.value))}
                className="font-mono-tabular neu-inset rounded-lg px-3 py-2 text-xs text-[#1E293B] outline-none md:col-span-2 dark:text-[#FFF0F6]"
              />
              <input
                type="text"
                value={durNotes}
                onChange={(e) => setDurNotes(e.target.value)}
                placeholder="Scholaro system note..."
                className="neu-inset rounded-lg px-3 py-2 text-xs text-[#1E293B] outline-none md:col-span-3 dark:text-[#FFF0F6]"
              />
              <button
                type="submit"
                disabled={busyKey === 'add-duration'}
                className="inline-flex cursor-pointer items-center justify-center gap-1 rounded-lg border border-white/60 bg-[#2563EB] px-3 py-2 text-xs font-semibold text-white shadow-[3px_3px_8px_rgba(145,160,185,0.4)] hover:bg-[#1d4ed8] md:col-span-2 dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414]"
              >
                <Plus className="h-3.5 w-3.5" />
                Save Rule
              </button>
            </form>
          )}

          <div className="relative mt-4">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#475569] dark:text-[#E3AFC6]" />
            <input
              type="text"
              value={durSearch}
              onChange={(e) => setDurSearch(e.target.value)}
              placeholder="Search country, level, or notes..."
              className="neu-inset w-full rounded-xl py-2 pl-9 pr-3 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
            />
          </div>

          <div className="neu-inset mt-4 max-h-96 overflow-y-auto rounded-xl">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-[#E5EBF3] font-semibold uppercase tracking-wider text-[#334155] dark:bg-[#190C14] dark:text-[#E3AFC6]">
                <tr>
                  <th className="px-3 py-2.5">Country</th>
                  <th className="px-3 py-2.5">Level</th>
                  <th className="px-3 py-2.5">Years</th>
                  <th className="px-3 py-2.5">Source</th>
                  <th className="px-3 py-2.5">Notes</th>
                  {isAdmin && <th className="px-3 py-2.5 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#CBD5E1]/70 dark:divide-white/10">
                {filteredDurations.map((d) => {
                  const isEditing = editingDurId === d.id;
                  const delKey = `del-dur-${d.id}`;
                  return (
                    <tr key={d.id}>
                      <td className="px-3 py-2 font-semibold capitalize text-[#1E293B] dark:text-[#FFF0F6]">{d.countryKey}</td>
                      <td className="px-3 py-2 text-[#475569] dark:text-[#E3AFC6]">{d.levelKey.replace('_', ' ')}</td>
                      <td className="font-mono-tabular px-3 py-2 font-bold text-[#2563EB] dark:text-[#EFE94E]">
                        {isEditing ? (
                          <input
                            type="number"
                            min={1}
                            max={10}
                            value={editDurDraft.durationYears}
                            onChange={(e) =>
                              setEditDurDraft({
                                ...editDurDraft,
                                durationYears: Number(e.target.value) || 1,
                              })
                            }
                            className="neu-inset w-16 rounded px-2 py-1 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                          />
                        ) : (
                          `${d.durationYears} yrs`
                        )}
                      </td>
                      <td className="px-3 py-2 text-[#475569] dark:text-[#E3AFC6]">{d.source}</td>
                      <td className="px-3 py-2 text-[#475569] dark:text-[#E3AFC6]">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editDurDraft.notes}
                            onChange={(e) =>
                              setEditDurDraft({ ...editDurDraft, notes: e.target.value })
                            }
                            className="neu-inset w-full rounded px-2 py-1 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                          />
                        ) : (
                          d.notes
                        )}
                      </td>
                      {isAdmin && (
                        <td className="px-3 py-2 text-right">
                          {isEditing ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => void handleUpdateDurationRow(d)}
                                className="cursor-pointer rounded bg-[#2563EB] px-2 py-1 font-semibold text-white dark:bg-[#FF8EB4] dark:text-[#141414]"
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingDurId(null)}
                                className="neu-pill cursor-pointer rounded px-2 py-1 text-[#1E293B] dark:text-[#FFF0F6]"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : confirmKey === delKey ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => void handleDeleteDuration(d.id)}
                                className="rounded bg-red-600 px-2 py-1 font-semibold text-white"
                              >
                                Confirm
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmKey(null)}
                                className="neu-pill rounded px-2 py-1 text-[#1E293B] dark:text-[#FFF0F6]"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingDurId(d.id);
                                  setEditDurDraft({
                                    durationYears: d.durationYears,
                                    notes: d.notes || '',
                                  });
                                }}
                                className="neu-pill cursor-pointer rounded px-2 py-1 text-[#1E293B] hover:text-[#2563EB] dark:text-[#FFF0F6]"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmKey(delKey)}
                                className="cursor-pointer rounded border border-red-200 px-2 py-1 text-red-600 hover:bg-red-50 dark:border-red-500/30 dark:text-red-400"
                              >
                                Delete
                              </button>
                            </div>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* STUDENTS: PORTFOLIOS MANAGER */}
      {activeModule === 'students' && studentsSubTab === 'portfolios' && isAdmin && (
        <div className="neu-card rounded-2xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-serif-display text-lg font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                Student Portfolios Quick Control ({students.length})
              </h2>
              <p className="text-xs text-[#475569] dark:text-[#E3AFC6]">
                Quickly edit core identity fields, batch-select portfolios, or cleanly remove student records &amp; stored files.
              </p>
            </div>
            {selectedStudentIds.length > 0 && (
              <div className="flex items-center gap-2">
                {confirmKey === 'bulk-del-students' ? (
                  <div className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-3 py-1.5 text-xs dark:bg-red-950/40">
                    <span className="font-semibold text-red-700 dark:text-red-200">
                      Delete {selectedStudentIds.length} selected?
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleBulkDeleteStudents()}
                      className="rounded bg-red-600 px-2.5 py-0.5 font-semibold text-white"
                    >
                      Confirm
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmKey(null)}
                      className="neu-pill rounded px-2 py-0.5 text-[#1E293B] dark:text-[#FFF0F6]"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmKey('bulk-del-students')}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-red-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-700"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete Selected ({selectedStudentIds.length})
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="relative mt-4">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#475569] dark:text-[#E3AFC6]" />
            <input
              type="text"
              value={studentSearch}
              onChange={(e) => setStudentSearch(e.target.value)}
              placeholder="Search student name, passport number, nationality, or email..."
              className="neu-inset w-full rounded-xl py-2 pl-9 pr-3 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
            />
          </div>

          <div className="neu-inset mt-4 max-h-[500px] overflow-y-auto rounded-xl">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-[#E5EBF3] font-semibold uppercase tracking-wider text-[#334155] dark:bg-[#190C14] dark:text-[#E3AFC6]">
                <tr>
                  <th className="px-3 py-2.5 w-8">
                    <input
                      type="checkbox"
                      checked={
                        filteredStudents.length > 0 &&
                        filteredStudents.every((s) => selectedStudentIds.includes(s.id))
                      }
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelectedStudentIds(filteredStudents.map((s) => s.id));
                        } else {
                          setSelectedStudentIds([]);
                        }
                      }}
                    />
                  </th>
                  <th className="px-3 py-2.5">Full Name</th>
                  <th className="px-3 py-2.5">Passport</th>
                  <th className="px-3 py-2.5">Nationality</th>
                  <th className="px-3 py-2.5">Email / Phone</th>
                  <th className="px-3 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#CBD5E1]/70 dark:divide-white/10">
                {filteredStudents.map((s) => {
                  const isEditing = editingStudentId === s.id;
                  const delKey = `del-stud-${s.id}`;
                  return (
                    <tr key={s.id}>
                      <td className="px-3 py-2.5">
                        <input
                          type="checkbox"
                          checked={selectedStudentIds.includes(s.id)}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedStudentIds((prev) => [...prev, s.id]);
                            } else {
                              setSelectedStudentIds((prev) => prev.filter((id) => id !== s.id));
                            }
                          }}
                        />
                      </td>
                      <td className="px-3 py-2.5 font-semibold text-[#1E293B] dark:text-[#FFF0F6]">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editStudentDraft.fullName}
                            onChange={(e) =>
                              setEditStudentDraft({ ...editStudentDraft, fullName: e.target.value })
                            }
                            className="neu-inset w-full rounded px-2 py-1 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                          />
                        ) : (
                          s.fullName
                        )}
                      </td>
                      <td className="font-mono-tabular px-3 py-2.5 text-[#1E293B] dark:text-[#FFF0F6]">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editStudentDraft.passportNumber}
                            onChange={(e) =>
                              setEditStudentDraft({
                                ...editStudentDraft,
                                passportNumber: e.target.value,
                              })
                            }
                            className="neu-inset w-28 rounded px-2 py-1 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                          />
                        ) : (
                          s.passportNumber || '—'
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-[#475569] dark:text-[#E3AFC6]">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editStudentDraft.nationality}
                            onChange={(e) =>
                              setEditStudentDraft({
                                ...editStudentDraft,
                                nationality: e.target.value,
                              })
                            }
                            className="neu-inset w-24 rounded px-2 py-1 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                          />
                        ) : (
                          s.nationality || '—'
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-[#1E293B] dark:text-[#FFF0F6]">
                        {isEditing ? (
                          <div className="space-y-1">
                            <input
                              type="text"
                              value={editStudentDraft.email}
                              onChange={(e) =>
                                setEditStudentDraft({ ...editStudentDraft, email: e.target.value })
                              }
                              placeholder="Email"
                              className="neu-inset w-full rounded px-2 py-1 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                            />
                            <input
                              type="text"
                              value={editStudentDraft.phone}
                              onChange={(e) =>
                                setEditStudentDraft({ ...editStudentDraft, phone: e.target.value })
                              }
                              placeholder="Phone"
                              className="neu-inset w-full rounded px-2 py-1 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                            />
                          </div>
                        ) : (
                          <div>
                            <p className="truncate">{s.email || '—'}</p>
                            <p className="font-mono-tabular text-[11px] text-[#475569] dark:text-[#E3AFC6]">
                              {s.phone || '—'}
                            </p>
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        {isEditing ? (
                          <div className="inline-flex gap-1">
                            <button
                              type="button"
                              onClick={() => void handleSaveStudentQuickEdit(s.id)}
                              className="cursor-pointer rounded bg-[#2563EB] px-2.5 py-1 font-semibold text-white dark:bg-[#FF8EB4] dark:text-[#141414]"
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingStudentId(null)}
                              className="neu-pill cursor-pointer rounded px-2 py-1 text-[#1E293B] dark:text-[#FFF0F6]"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : confirmKey === delKey ? (
                          <div className="inline-flex gap-1">
                            <button
                              type="button"
                              onClick={() => void handleDeleteStudent(s.id)}
                              className="rounded bg-red-600 px-2.5 py-1 font-semibold text-white"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmKey(null)}
                              className="neu-pill rounded px-2 py-1 text-[#1E293B] dark:text-[#FFF0F6]"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingStudentId(s.id);
                                setEditStudentDraft({
                                  fullName: s.fullName,
                                  passportNumber: s.passportNumber || '',
                                  nationality: s.nationality || '',
                                  email: s.email || '',
                                  phone: s.phone || '',
                                });
                              }}
                              className="neu-pill cursor-pointer rounded px-2.5 py-1 text-[#1E293B] hover:text-[#2563EB] dark:text-[#FFF0F6]"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmKey(delKey)}
                              className="cursor-pointer rounded border border-red-200 px-2.5 py-1 text-red-600 hover:bg-red-50 dark:border-red-500/30 dark:text-red-400"
                            >
                              Delete
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* STUDENTS: EXTENSION & AUTOFILL API */}
      {activeModule === 'students' && studentsSubTab === 'extension' && (
        <div className="neu-card rounded-2xl p-5 text-[#1E293B] dark:text-[#FFF0F6]">
            <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
              <div>
                <div className="inline-flex items-center gap-2 rounded-lg border border-white/60 bg-[#EFE94E] px-2.5 py-0.5 text-xs font-bold uppercase tracking-wider text-[#141414] shadow-[2px_2px_6px_rgba(145,160,185,0.4)]">
                  <KeyRound className="h-3.5 w-3.5" />
                  Phase-2 Chrome Extension Autofill API
                </div>
                <p className="mt-1.5 text-xs font-medium text-[#475569] dark:text-[#E3AFC6]">
                  Endpoints <code className="font-mono-tabular font-bold text-[#1E293B] dark:text-[#FFF0F6]">GET /api/students/:id/autofill-profile</code> and{' '}
                  <code className="font-mono-tabular font-bold text-[#1E293B] dark:text-[#FFF0F6]">GET /api/applications/:id</code> accept short-lived 15-minute extension Bearer tokens.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void downloadCrmExtensionZip(getFreshToken)}
                  className="neu-pill inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold text-[#1E293B] hover:text-[#2563EB] dark:text-[#FFF0F6]"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download Extension (.zip)
                </button>
                <button
                  type="button"
                  disabled={busyKey === 'mint-token'}
                  onClick={handleMintExtensionToken}
                  className="shrink-0 cursor-pointer rounded-xl border border-white/60 bg-[#EFE94E] px-4 py-2 text-xs font-bold text-[#141414] shadow-[4px_4px_10px_rgba(145,160,185,0.45)] transition hover:brightness-95 dark:border-white/15"
                >
                  Generate 15-Min Token
                </button>
              </div>
            </div>

            {extToken && (
              <div className="neu-inset mt-4 flex items-center justify-between gap-2 rounded-xl p-3 text-xs text-[#1E293B] dark:text-[#FFF0F6]">
                <code className="font-mono-tabular truncate font-semibold">{extToken}</code>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(extToken);
                    onNotify('Extension token copied.', 'info');
                  }}
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-white/60 bg-[#EFE94E] px-2.5 py-1 text-xs font-bold text-[#141414] shadow-[2px_2px_6px_rgba(145,160,185,0.4)] hover:brightness-95"
                >
                  <Copy className="h-3.5 w-3.5" />
                  Copy
                </button>
              </div>
            )}
        </div>
      )}

      {/* CRM ADMIN: STAFF USERS & ROLES */}
      {activeModule === 'crm-admin' && adminSubTab === 'staff' && isAdmin && (
        <div className="neu-card rounded-2xl p-5">
              <div className="flex items-center gap-2">
                <UserCheck className="h-5 w-5 text-[#2563EB] dark:text-[#FF8EB4]" />
                <h2 className="font-serif-display text-lg font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                  Staff Accounts &amp; Role Permissions ({staffUsers.length})
                </h2>
              </div>

              <form
                onSubmit={handleAddStaffUser}
                className="neu-inset mt-4 grid grid-cols-1 gap-3 rounded-xl p-4 sm:grid-cols-12"
              >
                <input
                  type="email"
                  required
                  value={newStaff.email}
                  onChange={(e) => setNewStaff({ ...newStaff, email: e.target.value })}
                  placeholder="Staff Google Email *"
                  className="neu-inset rounded-lg px-3 py-2 text-xs text-[#1E293B] outline-none sm:col-span-5 dark:text-[#FFF0F6]"
                />
                <input
                  type="text"
                  required
                  value={newStaff.displayName}
                  onChange={(e) => setNewStaff({ ...newStaff, displayName: e.target.value })}
                  placeholder="Display Name *"
                  className="neu-inset rounded-lg px-3 py-2 text-xs text-[#1E293B] outline-none sm:col-span-3 dark:text-[#FFF0F6]"
                />
                <select
                  value={newStaff.role}
                  onChange={(e) =>
                    setNewStaff({
                      ...newStaff,
                      role: e.target.value === 'admin' ? 'admin' : 'staff',
                    })
                  }
                  className="neu-inset rounded-lg px-3 py-2 text-xs text-[#1E293B] outline-none sm:col-span-2 dark:text-[#FFF0F6]"
                >
                  <option value="staff">Staff</option>
                  <option value="admin">Admin</option>
                </select>
                <button
                  type="submit"
                  disabled={busyKey === 'add-staff'}
                  className="inline-flex cursor-pointer items-center justify-center gap-1 rounded-lg border border-white/60 bg-[#2563EB] px-3 py-2 text-xs font-semibold text-white shadow-[3px_3px_8px_rgba(145,160,185,0.4)] hover:bg-[#1d4ed8] sm:col-span-2 dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414]"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  Add User
                </button>
              </form>

              <div className="neu-inset mt-4 overflow-x-auto rounded-xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#E5EBF3] font-semibold uppercase tracking-wider text-[#334155] dark:bg-[#190C14] dark:text-[#E3AFC6]">
                    <tr>
                      <th className="px-3.5 py-2.5">Display Name</th>
                      <th className="px-3.5 py-2.5">Email</th>
                      <th className="px-3.5 py-2.5">Role</th>
                      <th className="px-3.5 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#CBD5E1]/70 dark:divide-white/10">
                    {staffUsers.map((u) => {
                      const isEditing = editingStaffId === u.id;
                      const delKey = `del-staff-${u.id}`;
                      return (
                        <tr key={u.id}>
                          <td className="px-3.5 py-2.5 font-semibold text-[#1E293B] dark:text-[#FFF0F6]">
                            {isEditing ? (
                              <input
                                type="text"
                                value={editStaffDraft.displayName}
                                onChange={(e) =>
                                  setEditStaffDraft({
                                    ...editStaffDraft,
                                    displayName: e.target.value,
                                  })
                                }
                                className="neu-inset rounded px-2.5 py-1 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                              />
                            ) : (
                              u.displayName
                            )}
                          </td>
                          <td className="font-mono-tabular px-3.5 py-2.5 text-[#475569] dark:text-[#E3AFC6]">{u.email}</td>
                          <td className="px-3.5 py-2.5">
                            {isEditing ? (
                              <select
                                value={editStaffDraft.role}
                                onChange={(e) =>
                                  setEditStaffDraft({
                                    ...editStaffDraft,
                                    role: e.target.value === 'admin' ? 'admin' : 'staff',
                                  })
                                }
                                className="neu-inset rounded px-2 py-1 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                              >
                                <option value="staff">Staff</option>
                                <option value="admin">Admin</option>
                              </select>
                            ) : (
                              <span
                                className={`rounded px-2 py-0.5 text-[11px] font-bold uppercase ${
                                  u.role === 'admin'
                                    ? 'bg-[#2563EB] text-white dark:bg-[#FF8EB4] dark:text-[#141414]'
                                    : 'neu-pill text-[#475569] dark:text-[#E3AFC6]'
                                }`}
                              >
                                {u.role}
                              </span>
                            )}
                          </td>
                          <td className="px-3.5 py-2.5 text-right">
                            {isEditing ? (
                              <div className="inline-flex gap-1">
                                <button
                                  type="button"
                                  onClick={() => void handleSaveStaffEdit(u.id)}
                                  className="cursor-pointer rounded bg-[#2563EB] px-2.5 py-1 font-semibold text-white dark:bg-[#FF8EB4] dark:text-[#141414]"
                                >
                                  Save
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingStaffId(null)}
                                  className="neu-pill cursor-pointer rounded px-2 py-1 text-[#1E293B] dark:text-[#FFF0F6]"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : confirmKey === delKey ? (
                              <div className="inline-flex gap-1">
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteStaff(u.id)}
                                  className="rounded bg-red-600 px-2.5 py-1 font-semibold text-white"
                                >
                                  Confirm
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmKey(null)}
                                  className="neu-pill rounded px-2 py-1 text-[#1E293B] dark:text-[#FFF0F6]"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <div className="inline-flex gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingStaffId(u.id);
                                    setEditStaffDraft({
                                      displayName: u.displayName,
                                      role: u.role,
                                    });
                                  }}
                                  className="neu-pill cursor-pointer rounded px-2.5 py-1 text-[#1E293B] hover:text-[#2563EB] dark:text-[#FFF0F6]"
                                >
                                  Edit Role
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmKey(delKey)}
                                  className="cursor-pointer rounded border border-red-200 px-2.5 py-1 text-red-600 hover:bg-red-50 dark:border-red-500/30 dark:text-red-400"
                                >
                                  Delete
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
      )}

      {/* CRM ADMIN: SECURITY & COMPLIANCE AUDIT LOG */}
      {activeModule === 'crm-admin' && adminSubTab === 'logs' && isAdmin && (
        <div className="neu-card rounded-2xl p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-5 w-5 text-[#2563EB] dark:text-[#FF8EB4]" />
                  <h2 className="font-serif-display text-lg font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                    Security &amp; Compliance Audit Log ({auditLogs.length})
                  </h2>
                </div>
                {confirmKey === 'clear-logs' ? (
                  <div className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-3 py-1 text-xs dark:bg-red-950/40">
                    <span className="font-semibold text-red-700 dark:text-red-200">
                      Clear all audit logs?
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleClearAuditLogs()}
                      className="rounded bg-red-600 px-2 py-0.5 font-semibold text-white"
                    >
                      Confirm
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmKey(null)}
                      className="neu-pill rounded px-2 py-0.5 text-[#1E293B] dark:text-[#FFF0F6]"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmKey('clear-logs')}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 dark:border-red-500/30 dark:text-red-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Clear All Logs
                  </button>
                )}
              </div>

              <div className="relative mt-3">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#475569] dark:text-[#E3AFC6]" />
                <input
                  type="text"
                  value={logSearch}
                  onChange={(e) => setLogSearch(e.target.value)}
                  placeholder="Filter audit logs by action, actor email, or details..."
                  className="neu-inset w-full rounded-xl py-2 pl-9 pr-3 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                />
              </div>

              <div className="mt-3 max-h-80 overflow-y-auto divide-y divide-[#CBD5E1]/70 text-xs dark:divide-white/10">
                {filteredLogs.map((log) => (
                  <div key={log.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <div className="min-w-0 flex-1">
                      <span className="font-mono-tabular neu-pill mr-2 rounded px-2 py-0.5 font-semibold text-[#1E293B] dark:text-[#FFF0F6]">
                        {log.action}
                      </span>
                      <span className="text-[#1E293B] dark:text-[#FFF0F6]">{log.details}</span>
                    </div>
                    <div className="flex shrink-0 items-center gap-2 text-[#475569] dark:text-[#E3AFC6]">
                      <span>
                        {log.actorEmail} • {new Date(log.createdAt).toLocaleString()}
                      </span>
                      <button
                        type="button"
                        title="Delete log entry"
                        onClick={() => void handleDeleteAuditLog(log.id)}
                        className="rounded p-1 text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
        </div>
      )}

      {reviewFormTarget && (
        <OfflineFormReviewModal
          formId={reviewFormTarget.id}
          formTitle={reviewFormTarget.formTitle}
          universityName={reviewFormTarget.universityName}
          globalRules={config.offlineFormRules.map((r) => ({ id: r.id, title: r.title }))}
          isAdmin={isAdmin}
          onClose={() => setReviewFormTarget(null)}
          onApproved={({ config: nextCfg }) => {
            if (nextCfg) {
              setConfig(nextCfg);
              onConfigSaved?.(nextCfg);
            }
            void loadAllData();
            onOfflineFormsChanged?.();
          }}
          onNotify={onNotify}
        />
      )}
    </motion.div>
  );
}
