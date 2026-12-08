import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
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
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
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
  type AuditLogItem,
  type ControlPanelStaffUser,
  type ControlPanelSummary,
  type CrmControlConfig,
  type DurationCacheEntry,
  type MajorItem,
  type OfflineFormTemplate,
  type OfflineRuleConfigItem,
  type StudentCardItem,
  type UniversityItem,
} from '../types/crm';

interface AdminSettingsPageProps {
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
  onConfigSaved?: (config: CrmControlConfig) => void;
}

type ControlSection =
  | 'overview'
  | 'universities'
  | 'majors'
  | 'forms'
  | 'durations'
  | 'students'
  | 'access';

const GEMINI_MODEL_PRESETS = [
  'gemini-4-hydrogen',
  'gemini-3.1-pro',
  'gemini-3.1-flash-lite',
  'gemini-2.5-pro',
  'gemini-2.5-flash',
];

const OPENAI_MODEL_PRESETS = ['gpt-4.1', 'gpt-4o', 'gpt-4o-mini'];

const DEGREE_LEVEL_OPTIONS = [
  'Bachelor',
  'Master',
  'PhD',
  'Non-Degree / Language',
  'Associate / Diploma',
];

export function AdminSettingsPage({ onNotify, onConfigSaved }: AdminSettingsPageProps) {
  const { apiFetch, getFreshToken, staffUser } = useAuth();
  const isAdmin = staffUser?.role === 'admin';

  const [section, setSection] = useState<ControlSection>('overview');
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Core config & summary
  const [config, setConfig] = useState<CrmControlConfig>(DEFAULT_CRM_CONTROL_CONFIG);
  const [summary, setSummary] = useState<ControlPanelSummary | null>(null);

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
  const [showAddRule, setShowAddRule] = useState(false);
  const [newRuleDraft, setNewRuleDraft] = useState({
    title: '',
    summary: '',
    customPromptRule: '',
  });
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [editRuleDraft, setEditRuleDraft] = useState({
    title: '',
    summary: '',
    customPromptRule: '',
  });
  const [showUploadForm, setShowUploadForm] = useState(false);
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

  // --- Offline Forms & Rules CRUD ---
  async function handleToggleRule(ruleId: string) {
    const nextRules = config.offlineFormRules.map((r) =>
      r.id === ruleId ? { ...r, enabled: !r.enabled } : r
    );
    await persistConfig({ ...config, offlineFormRules: nextRules }, 'Autofill rule updated.');
  }

  async function handleAddRule(e: React.FormEvent) {
    e.preventDefault();
    if (!newRuleDraft.title.trim()) {
      onNotify('Rule title is required.', 'error');
      return;
    }
    const newItem: OfflineRuleConfigItem = {
      id: `custom_${Date.now()}`,
      title: newRuleDraft.title.trim(),
      summary: newRuleDraft.summary.trim() || newRuleDraft.customPromptRule.trim(),
      customPromptRule: newRuleDraft.customPromptRule.trim() || undefined,
      enabled: true,
      isBuiltIn: false,
    };
    const nextRules = [...config.offlineFormRules, newItem];
    setNewRuleDraft({ title: '', summary: '', customPromptRule: '' });
    setShowAddRule(false);
    await persistConfig({ ...config, offlineFormRules: nextRules }, 'Custom autofill rule added.');
  }

  async function handleSaveRuleEdit(ruleId: string) {
    if (!editRuleDraft.title.trim()) {
      onNotify('Rule title cannot be empty.', 'error');
      return;
    }
    const nextRules = config.offlineFormRules.map((r) =>
      r.id === ruleId
        ? {
            ...r,
            title: editRuleDraft.title.trim(),
            summary: editRuleDraft.summary.trim(),
            customPromptRule: editRuleDraft.customPromptRule.trim() || undefined,
          }
        : r
    );
    setEditingRuleId(null);
    await persistConfig({ ...config, offlineFormRules: nextRules }, 'Autofill rule upgraded.');
  }

  async function handleDeleteRule(ruleId: string) {
    const nextRules = config.offlineFormRules.filter((r) => r.id !== ruleId);
    setConfirmKey(null);
    await persistConfig({ ...config, offlineFormRules: nextRules }, 'Autofill rule removed.');
  }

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
      onNotify('Offline form template uploaded & auto-analyzed.', 'success');
      await loadAllData();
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

  const tabs: Array<{
    id: ControlSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    adminOnly?: boolean;
  }> = [
    { id: 'overview', label: 'System & AI', icon: Cpu },
    { id: 'universities', label: 'Universities & Vault', icon: Building2, adminOnly: true },
    { id: 'majors', label: 'Majors', icon: GraduationCap, adminOnly: true },
    { id: 'forms', label: 'Offline Forms & Rules', icon: FilePenLine, adminOnly: true },
    { id: 'durations', label: 'Scholaro Rules', icon: Globe2 },
    { id: 'students', label: 'Portfolios', icon: Users, adminOnly: true },
    { id: 'access', label: 'Staff, API & Logs', icon: ShieldCheck },
  ];

  const visibleTabs = tabs.filter((t) => !t.adminOnly || isAdmin);

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-36 animate-pulse rounded-2xl bg-[#0B1F3A]/90" />
        <div className="h-12 animate-pulse rounded-xl bg-white shadow-[3px_3px_0_#141414] dark:bg-[#2A1421]/90" />
        <div className="h-80 animate-pulse rounded-2xl border-2 border-[#141414] shadow-[3px_3px_0_#141414] bg-white/85 dark:border-white/10 dark:bg-[#2A1421]/80" />
      </div>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      className="space-y-5"
    >
      {/* Deep Yellow Control Panel Hero */}
      <section className="rounded-2xl border-2 border-[#141414] bg-white p-5 text-[#141414] shadow-[4px_4px_0_#141414] sm:p-6">
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-start">
          <div>
            <div className="inline-flex items-center gap-2 rounded-md border border-[#141414] bg-[#EFE94E] px-2.5 py-0.5 text-xs font-bold uppercase tracking-[0.14em] text-[#141414]">
              <SlidersHorizontal className="h-3.5 w-3.5" />
              CRM Master Control Panel
            </div>
            <h1 className="font-serif-display mt-2 text-2xl font-bold tracking-tight sm:text-3xl">
              Control Panel &amp; System Administration
            </h1>
            <p className="mt-1 max-w-2xl text-xs font-medium text-[#2E1320] sm:text-sm">
              Upgrade AI models, adjust branding &amp; compliance alert windows, manage encrypted university vaults, majors, offline forms, Scholaro rules, student files, and staff permissions.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadAllData()}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border-2 border-[#141414] bg-white px-3 py-2 text-xs font-semibold text-[#141414] whitespace-nowrap transition hover:bg-[#FEF9D7]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>

            {isAdmin && (
              <>
                <button
                  type="button"
                  disabled={busyKey === 'export-backup'}
                  onClick={() => void handleExportBackup()}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border-2 border-[#141414] bg-[#EFE94E] px-3.5 py-2 text-xs font-bold text-[#141414] whitespace-nowrap transition hover:bg-[#e5df38]"
                >
                  <Database className="h-3.5 w-3.5" />
                  Export Backup (.json)
                </button>

                {confirmKey === 'reset-config' ? (
                  <div className="inline-flex items-center gap-1.5 rounded-lg border-2 border-[#141414] bg-red-100 px-2.5 py-1.5 text-xs">
                    <span className="font-bold text-red-900">Reset defaults?</span>
                    <button
                      type="button"
                      onClick={() => void handleResetConfig()}
                      className="rounded bg-red-600 px-2 py-0.5 font-semibold text-white hover:bg-red-700"
                    >
                      Confirm
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmKey(null)}
                      className="rounded border border-[#141414]/40 bg-white px-2 py-0.5 font-semibold text-[#141414] hover:bg-[#FEF9D7]"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmKey('reset-config')}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border-2 border-[#141414] bg-white px-3 py-2 text-xs font-semibold text-[#141414] whitespace-nowrap transition hover:bg-red-50 hover:text-red-700"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Reset Defaults
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {/* Live Telemetry Summary Strip */}
        {summary && (
          <div className="mt-5 grid grid-cols-2 gap-2.5 border-t-2 border-[#141414]/20 pt-4 sm:grid-cols-3 lg:grid-cols-6">
            <div className="rounded-xl border border-[#141414] bg-white px-3.5 py-2.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#2E1320]">Students</p>
              <p className="font-mono-tabular mt-0.5 text-lg font-bold text-[#141414]">
                {summary.counts.students}
              </p>
            </div>
            <div className="rounded-xl border border-[#141414] bg-white px-3.5 py-2.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#2E1320]">Universities</p>
              <p className="font-mono-tabular mt-0.5 text-lg font-bold text-[#141414]">
                {summary.counts.universities}{' '}
                <span className="text-xs font-semibold text-[#141414]">
                  ({summary.counts.universitiesWithCredentials} vaulted)
                </span>
              </p>
            </div>
            <div className="rounded-xl border border-[#141414] bg-white px-3.5 py-2.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#2E1320]">Majors</p>
              <p className="font-mono-tabular mt-0.5 text-lg font-bold text-[#141414]">
                {summary.counts.majors}
              </p>
            </div>
            <div className="rounded-xl border border-[#141414] bg-white px-3.5 py-2.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#2E1320]">Offline Forms</p>
              <p className="font-mono-tabular mt-0.5 text-lg font-bold text-[#141414]">
                {summary.counts.offlineForms}
              </p>
            </div>
            <div className="rounded-xl border border-[#141414] bg-[#F5EE9D] px-3.5 py-2.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#2E1320]">Active AI</p>
              <p className="font-mono-tabular mt-0.5 truncate text-sm font-bold text-[#141414]">
                {config.aiEngine.primaryModel}
              </p>
            </div>
            <div className="rounded-xl border border-[#141414] bg-white px-3.5 py-2.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#2E1320]">Staff Users</p>
              <p className="font-mono-tabular mt-0.5 text-lg font-bold text-[#141414]">
                {summary.counts.staffUsers}
              </p>
            </div>
          </div>
        )}
      </section>

      {!isAdmin && (
        <div className="flex items-center gap-2.5 rounded-xl border border-[#141414]/45 bg-white px-4 py-3 text-xs font-medium text-[#141414] dark:border-[#FF8EB4]/40 dark:bg-[#2A1421] dark:text-[#F5EE9D]">
          <ShieldAlert className="h-4 w-4 shrink-0 text-[#141414]" />
          <span>
            You are signed in as Staff. Full system configuration, upgrades, and deletions require an Admin role.
          </span>
        </div>
      )}

      {/* Control Panel Section Switcher */}
      <div className="flex items-center gap-1 overflow-x-auto rounded-xl border-2 border-[#141414] shadow-[3px_3px_0_#141414] bg-white p-1.5 dark:border-white/15 dark:bg-[#2A1421]">
        {visibleTabs.map((tab) => {
          const Icon = tab.icon;
          const active = section === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setConfirmKey(null);
                setSection(tab.id);
              }}
              className={`relative z-10 inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold whitespace-nowrap transition-colors ${
                active
                  ? 'text-[#141414] dark:text-white'
                  : 'text-[#141414]/85 hover:text-[#141414] dark:text-[#E3AFC6] dark:hover:text-white'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="control-panel-subtab-pill"
                  className="absolute inset-0 -z-10 rounded-lg border-2 border-[#141414] bg-white shadow-[2px_2px_0_#141414] dark:border-[#EFE94E]/60 dark:bg-[linear-gradient(180deg,#0D2959_0%,#081C3E_55%,#05132C_100%)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]"
                  transition={{ type: 'spring', stiffness: 260, damping: 24 }}
                />
              )}
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* SECTION 1: SYSTEM, BRANDING, AI ENGINE & COMPLIANCE */}
      {section === 'overview' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {/* Agency Branding & Referee Profile */}
          <div className="rounded-2xl border-2 border-[#141414] shadow-[3px_3px_0_#141414] bg-white p-5 dark:border-white/10 dark:bg-[#2A1421]">
            <h2 className="font-serif-display text-lg font-bold text-[#141414] dark:text-[#FFF0F6]">
              Agency Identity &amp; Default Referee
            </h2>
            <p className="mt-0.5 text-xs text-[#2E1320] dark:text-[#E3AFC6]">
              Customize the CRM brand header and default agency referee details injected into new student portfolios and offline forms.
            </p>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#2E1320] dark:text-[#E3AFC6]">
                  CRM Agency Name
                </label>
                <input
                  type="text"
                  disabled={!isAdmin}
                  value={config.agencyName}
                  onChange={(e) => setConfig({ ...config, agencyName: e.target.value })}
                  className="w-full rounded-lg border border-[#141414]/30 bg-white px-3 py-2 text-xs font-medium dark:border-white/15 dark:bg-[#190C14]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#2E1320] dark:text-[#E3AFC6]">
                  Header Subtitle
                </label>
                <input
                  type="text"
                  disabled={!isAdmin}
                  value={config.agencySubtitle}
                  onChange={(e) => setConfig({ ...config, agencySubtitle: e.target.value })}
                  className="w-full rounded-lg border border-[#141414]/30 bg-white px-3 py-2 text-xs font-medium dark:border-white/15 dark:bg-[#190C14]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#2E1320] dark:text-[#E3AFC6]">
                  Referee / Agency Name
                </label>
                <input
                  type="text"
                  disabled={!isAdmin}
                  value={config.referee.name}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      referee: { ...config.referee, name: e.target.value },
                    })
                  }
                  className="w-full rounded-lg border border-[#141414]/30 bg-white px-3 py-2 text-xs dark:border-white/15 dark:bg-[#190C14]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#2E1320] dark:text-[#E3AFC6]">
                  Referee Institution
                </label>
                <input
                  type="text"
                  disabled={!isAdmin}
                  value={config.referee.institution}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      referee: { ...config.referee, institution: e.target.value },
                    })
                  }
                  className="w-full rounded-lg border border-[#141414]/30 bg-white px-3 py-2 text-xs dark:border-white/15 dark:bg-[#190C14]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#2E1320] dark:text-[#E3AFC6]">
                  Referee Title / Role
                </label>
                <input
                  type="text"
                  disabled={!isAdmin}
                  value={config.referee.title}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      referee: { ...config.referee, title: e.target.value },
                    })
                  }
                  className="w-full rounded-lg border border-[#141414]/30 bg-white px-3 py-2 text-xs dark:border-white/15 dark:bg-[#190C14]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#2E1320] dark:text-[#E3AFC6]">
                  Referee Phone
                </label>
                <input
                  type="text"
                  disabled={!isAdmin}
                  value={config.referee.phone}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      referee: { ...config.referee, phone: e.target.value },
                    })
                  }
                  className="font-mono-tabular w-full rounded-lg border border-[#141414]/30 bg-white px-3 py-2 text-xs dark:border-white/15 dark:bg-[#190C14]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#2E1320] dark:text-[#E3AFC6]">
                  Referee Email
                </label>
                <input
                  type="email"
                  disabled={!isAdmin}
                  value={config.referee.email}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      referee: { ...config.referee, email: e.target.value },
                    })
                  }
                  className="w-full rounded-lg border border-[#141414]/30 bg-white px-3 py-2 text-xs dark:border-white/15 dark:bg-[#190C14]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#2E1320] dark:text-[#E3AFC6]">
                  Referee Office Address
                </label>
                <input
                  type="text"
                  disabled={!isAdmin}
                  value={config.referee.address}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      referee: { ...config.referee, address: e.target.value },
                    })
                  }
                  className="w-full rounded-lg border border-[#141414]/30 bg-white px-3 py-2 text-xs dark:border-white/15 dark:bg-[#190C14]"
                />
              </div>
            </div>
          </div>

          {/* AI Engine & Compliance Thresholds */}
          <div className="space-y-5">
            <div className="rounded-2xl border-2 border-[#141414] shadow-[3px_3px_0_#141414] bg-white p-5 dark:border-white/10 dark:bg-[#2A1421]">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="font-serif-display text-lg font-bold text-[#141414] dark:text-[#FFF0F6]">
                    AI Extraction Engine &amp; Model Upgrade
                  </h2>
                  <p className="mt-0.5 text-xs text-[#2E1320] dark:text-[#E3AFC6]">
                    Switch or upgrade active LLM models and vision automation live without restarting.
                  </p>
                </div>
                <Sparkles className="h-5 w-5 text-[#141414]" />
              </div>

              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#2E1320] dark:text-[#E3AFC6]">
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
                            nextProvider === 'openai' ? 'gpt-4.1' : 'gemini-4-hydrogen',
                          fallbackModel:
                            nextProvider === 'openai' ? 'gpt-4o-mini' : 'gemini-3.1-flash-lite',
                        },
                      });
                    }}
                    className="w-full rounded-lg border border-[#141414]/30 bg-white px-3 py-2 text-xs font-semibold dark:border-white/15 dark:bg-[#190C14]"
                  >
                    <option value="gemini">Google Gemini</option>
                    <option value="openai">OpenAI Vision</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#2E1320] dark:text-[#E3AFC6]">
                    Max Scan Concurrency
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={12}
                    disabled={!isAdmin}
                    value={config.aiEngine.maxConcurrency}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        aiEngine: {
                          ...config.aiEngine,
                          maxConcurrency: Number(e.target.value) || 4,
                        },
                      })
                    }
                    className="font-mono-tabular w-full rounded-lg border border-[#141414]/30 bg-white px-3 py-2 text-xs dark:border-white/15 dark:bg-[#190C14]"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#2E1320] dark:text-[#E3AFC6]">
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
                    className="font-mono-tabular w-full rounded-lg border border-[#141414]/30 bg-white px-3 py-2 text-xs dark:border-white/15 dark:bg-[#190C14]"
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
                  <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#2E1320] dark:text-[#E3AFC6]">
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
                    className="font-mono-tabular w-full rounded-lg border border-[#141414]/30 bg-white px-3 py-2 text-xs dark:border-white/15 dark:bg-[#190C14]"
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

              <div className="mt-4 space-y-2.5 border-t border-[#141414]/20 pt-3.5 dark:border-white/10">
                <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[#141414]/20 bg-white px-3.5 py-2.5 text-xs dark:border-white/10 dark:bg-[#190C14]">
                  <div>
                    <p className="font-semibold text-[#141414] dark:text-[#FFF0F6]">
                      Fast-Lite Document Classification
                    </p>
                    <p className="text-[11px] text-[#2E1320] dark:text-[#E3AFC6]">
                      Use lightweight model pass for rapid auto-sorting before deep field extraction.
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
                    className="h-4 w-4 accent-[#0B1F3A]"
                  />
                </label>

                <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[#141414]/20 bg-white px-3.5 py-2.5 text-xs dark:border-white/10 dark:bg-[#190C14]">
                  <div>
                    <p className="font-semibold text-[#141414] dark:text-[#FFF0F6]">
                      Auto White-Background Portrait Photo
                    </p>
                    <p className="text-[11px] text-[#2E1320] dark:text-[#E3AFC6]">
                      Automatically remove non-white studio backdrops on student photos before embedding into forms.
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
                    className="h-4 w-4 accent-[#0B1F3A]"
                  />
                </label>
              </div>
            </div>

            {/* Medical & Non-Criminal Compliance Alert Windows */}
            <div className="rounded-2xl border-2 border-[#141414] shadow-[3px_3px_0_#141414] bg-white p-5 dark:border-white/10 dark:bg-[#2A1421]">
              <h2 className="font-serif-display text-lg font-bold text-[#141414] dark:text-[#FFF0F6]">
                Medical &amp; Non-Criminal Validity Thresholds
              </h2>
              <p className="mt-0.5 text-xs text-[#2E1320] dark:text-[#E3AFC6]">
                Configure how many months remaining trigger an expiry update alert (default 3 months) and default validity span from issue date.
              </p>

              <div className="mt-4 grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#2E1320] dark:text-[#E3AFC6]">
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
                    className="font-mono-tabular w-full rounded-lg border border-[#141414]/30 bg-white px-3 py-2 text-xs dark:border-white/15 dark:bg-[#190C14]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#2E1320] dark:text-[#E3AFC6]">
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
                    className="font-mono-tabular w-full rounded-lg border border-[#141414]/30 bg-white px-3 py-2 text-xs dark:border-white/15 dark:bg-[#190C14]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#2E1320] dark:text-[#E3AFC6]">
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
                    className="font-mono-tabular w-full rounded-lg border border-[#141414]/30 bg-white px-3 py-2 text-xs dark:border-white/15 dark:bg-[#190C14]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#2E1320] dark:text-[#E3AFC6]">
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
                    className="font-mono-tabular w-full rounded-lg border border-[#141414]/30 bg-white px-3 py-2 text-xs dark:border-white/15 dark:bg-[#190C14]"
                  />
                </div>
              </div>
            </div>

            {isAdmin && (
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={busyKey === 'save-config'}
                  onClick={() => void persistConfig(config)}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#0B1F3A] px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#16345d] dark:bg-[#FF8EB4] dark:text-[#141414]"
                >
                  <Save className="h-4 w-4" />
                  {busyKey === 'save-config' ? 'Saving...' : 'Save & Apply System Upgrades'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SECTION 2: UNIVERSITIES & PORTAL VAULT */}
      {section === 'universities' && isAdmin && (
        <div className="rounded-2xl border-2 border-[#141414] shadow-[3px_3px_0_#141414] bg-white p-5 dark:border-white/10 dark:bg-[#2A1421]">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div>
              <h2 className="font-serif-display text-lg font-bold text-[#141414] dark:text-[#FFF0F6]">
                Universities &amp; Encrypted Portal Vault ({universities.length})
              </h2>
              <p className="text-xs text-[#2E1320] dark:text-[#E3AFC6]">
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
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#141414]/55 bg-[#F5EE9D] px-3.5 py-2 text-xs font-semibold text-[#141414] hover:border-[#141414] dark:border-[#FF8EB4]/45 dark:bg-[#190C14] dark:text-[#F5EE9D]"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                {busyKey === 'import-excel' ? 'Syncing Excel...' : 'Sync Excel / CSV'}
              </button>
              <button
                type="button"
                onClick={() => setShowAddUni((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#0B1F3A] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#16345d] dark:bg-[#FF8EB4] dark:text-[#141414]"
              >
                <Plus className="h-3.5 w-3.5" />
                Add University
              </button>
            </div>
          </div>

          {showAddUni && (
            <form
              onSubmit={handleCreateUniversity}
              className="mt-4 grid grid-cols-1 gap-3 rounded-xl border border-[#141414]/40 bg-white p-4 sm:grid-cols-2 lg:grid-cols-4 dark:border-[#EFE94E]/25 dark:bg-[#190C14]"
            >
              <input
                type="text"
                required
                value={newUni.name}
                onChange={(e) => setNewUni({ ...newUni, name: e.target.value })}
                placeholder="University Name *"
                className="rounded-lg border border-[#141414]/30 bg-white px-3 py-2 text-xs lg:col-span-2 dark:border-white/15 dark:bg-[#2A1421]"
              />
              <input
                type="text"
                value={newUni.country}
                onChange={(e) => setNewUni({ ...newUni, country: e.target.value })}
                placeholder="Country (e.g. China)"
                className="rounded-lg border border-[#141414]/30 bg-white px-3 py-2 text-xs dark:border-white/15 dark:bg-[#2A1421]"
              />
              <input
                type="text"
                value={newUni.city}
                onChange={(e) => setNewUni({ ...newUni, city: e.target.value })}
                placeholder="City (e.g. Beijing)"
                className="rounded-lg border border-[#141414]/30 bg-white px-3 py-2 text-xs dark:border-white/15 dark:bg-[#2A1421]"
              />
              <input
                type="text"
                value={newUni.portalUrl}
                onChange={(e) => setNewUni({ ...newUni, portalUrl: e.target.value })}
                placeholder="Portal URL (https://...)"
                className="rounded-lg border border-[#141414]/30 bg-white px-3 py-2 text-xs lg:col-span-2 dark:border-white/15 dark:bg-[#2A1421]"
              />
              <input
                type="text"
                value={newUni.username}
                onChange={(e) => setNewUni({ ...newUni, username: e.target.value })}
                placeholder="Portal Username"
                className="rounded-lg border border-[#141414]/30 bg-white px-3 py-2 text-xs dark:border-white/15 dark:bg-[#2A1421]"
              />
              <input
                type="text"
                value={newUni.password}
                onChange={(e) => setNewUni({ ...newUni, password: e.target.value })}
                placeholder="Portal Password"
                className="rounded-lg border border-[#141414]/30 bg-white px-3 py-2 text-xs dark:border-white/15 dark:bg-[#2A1421]"
              />
              <input
                type="text"
                value={newUni.notes}
                onChange={(e) => setNewUni({ ...newUni, notes: e.target.value })}
                placeholder="Intake / Scholarship notes..."
                className="rounded-lg border border-[#141414]/30 bg-white px-3 py-2 text-xs sm:col-span-2 lg:col-span-3 dark:border-white/15 dark:bg-[#2A1421]"
              />
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={busyKey === 'create-uni'}
                  className="flex-1 rounded-lg bg-[#0B1F3A] px-3 py-2 text-xs font-semibold text-white dark:bg-[#FF8EB4] dark:text-[#141414]"
                >
                  Create University
                </button>
                <button
                  type="button"
                  onClick={() => setShowAddUni(false)}
                  className="rounded-lg border border-[#141414]/30 px-3 py-2 text-xs font-semibold"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          <div className="relative mt-4">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#2E1320]" />
            <input
              type="text"
              value={uniSearch}
              onChange={(e) => setUniSearch(e.target.value)}
              placeholder="Search university name, city, or notes..."
              className="w-full rounded-xl border border-[#141414]/30 bg-white py-2 pl-9 pr-3 text-xs dark:border-white/15 dark:bg-[#190C14]"
            />
          </div>

          <div className="mt-4 max-h-[520px] overflow-y-auto divide-y divide-[#141414]/15 rounded-xl border border-[#141414]/20 dark:divide-white/10 dark:border-white/10">
            {filteredUniversities.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#2E1320] dark:text-[#E3AFC6]">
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
                          className="rounded-lg border border-[#141414]/35 bg-white px-3 py-1.5 text-xs font-semibold lg:col-span-2 dark:border-white/20 dark:bg-[#190C14]"
                        />
                        <input
                          type="text"
                          value={editUniDraft.country}
                          onChange={(e) =>
                            setEditUniDraft({ ...editUniDraft, country: e.target.value })
                          }
                          placeholder="Country"
                          className="rounded-lg border border-[#141414]/35 bg-white px-3 py-1.5 text-xs dark:border-white/20 dark:bg-[#190C14]"
                        />
                        <input
                          type="text"
                          value={editUniDraft.city}
                          onChange={(e) => setEditUniDraft({ ...editUniDraft, city: e.target.value })}
                          placeholder="City"
                          className="rounded-lg border border-[#141414]/35 bg-white px-3 py-1.5 text-xs dark:border-white/20 dark:bg-[#190C14]"
                        />
                        <input
                          type="text"
                          value={editUniDraft.portalUrl}
                          onChange={(e) =>
                            setEditUniDraft({ ...editUniDraft, portalUrl: e.target.value })
                          }
                          placeholder="Portal URL"
                          className="rounded-lg border border-[#141414]/35 bg-white px-3 py-1.5 text-xs lg:col-span-2 dark:border-white/20 dark:bg-[#190C14]"
                        />
                        <input
                          type="text"
                          value={editUniDraft.username}
                          onChange={(e) =>
                            setEditUniDraft({ ...editUniDraft, username: e.target.value })
                          }
                          placeholder="Portal Username"
                          className="rounded-lg border border-[#141414]/35 bg-white px-3 py-1.5 text-xs dark:border-white/20 dark:bg-[#190C14]"
                        />
                        <input
                          type="text"
                          value={editUniDraft.password}
                          onChange={(e) =>
                            setEditUniDraft({ ...editUniDraft, password: e.target.value })
                          }
                          placeholder="Portal Password"
                          className="rounded-lg border border-[#141414]/35 bg-white px-3 py-1.5 text-xs dark:border-white/20 dark:bg-[#190C14]"
                        />
                        <input
                          type="text"
                          value={editUniDraft.notes}
                          onChange={(e) =>
                            setEditUniDraft({ ...editUniDraft, notes: e.target.value })
                          }
                          placeholder="Notes"
                          className="rounded-lg border border-[#141414]/35 bg-white px-3 py-1.5 text-xs sm:col-span-2 lg:col-span-3 dark:border-white/20 dark:bg-[#190C14]"
                        />
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void handleSaveUniversityEdit(u.id)}
                            className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-[#0B1F3A] px-3 py-1.5 text-xs font-semibold text-white dark:bg-[#FF8EB4] dark:text-[#141414]"
                          >
                            <Check className="h-3.5 w-3.5" />
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingUniId(null)}
                            className="rounded-lg border border-[#141414]/30 px-3 py-1.5 text-xs font-semibold"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-sm font-bold text-[#141414] dark:text-[#FFF0F6]">
                              {u.name}
                            </p>
                            <span className="rounded bg-[#F5EE9D] px-2 py-0.5 text-[11px] font-medium text-[#2E1320] dark:bg-[#190C14] dark:text-[#E3AFC6]">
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
                            <p className="font-mono-tabular truncate text-[11px] text-[#2E1320] dark:text-[#E3AFC6]">
                              {u.defaultPortalUrl}
                            </p>
                          )}
                          {u.notes && (
                            <p className="text-xs text-[#2E1320] dark:text-[#E3AFC6]">{u.notes}</p>
                          )}
                          {revealed && (
                            <div className="mt-1.5 flex flex-wrap items-center gap-3 rounded-lg bg-white px-3 py-2 text-xs dark:bg-[#190C14]">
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
                            className="inline-flex items-center gap-1 rounded-lg border border-[#141414]/30 px-2.5 py-1.5 text-xs font-semibold hover:bg-[#F5EE9D] dark:border-white/15 dark:hover:bg-white/10"
                          >
                            {revealed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                            {revealed ? 'Hide' : 'Reveal'}
                          </button>
                          <button
                            type="button"
                            onClick={() => void startEditUniversity(u)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#141414]/30 px-2.5 py-1.5 text-xs font-semibold hover:bg-[#F5EE9D] dark:border-white/15 dark:hover:bg-white/10"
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
                                className="px-1.5 text-[#2E1320] dark:text-slate-300"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmKey(delKey)}
                              className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-2.5 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 dark:border-red-500/30 dark:text-red-400 dark:hover:bg-red-950/30"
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

      {/* SECTION 3: MAJORS DIRECTORY */}
      {section === 'majors' && isAdmin && (
        <div className="rounded-2xl border-2 border-[#141414] shadow-[3px_3px_0_#141414] bg-white p-5 dark:border-white/10 dark:bg-[#2A1421]">
          <h2 className="font-serif-display text-lg font-bold text-[#141414] dark:text-[#FFF0F6]">
            Majors &amp; Degree Programs ({majors.length})
          </h2>
          <p className="mt-0.5 text-xs text-[#2E1320] dark:text-[#E3AFC6]">
            Add new study programs, rename existing majors across applications, change degree levels, or delete unused majors.
          </p>

          <form
            onSubmit={handleAddMajor}
            className="mt-4 grid grid-cols-1 gap-3 rounded-xl border border-[#141414]/20 bg-white p-4 sm:grid-cols-12 dark:border-white/10 dark:bg-[#190C14]"
          >
            <input
              type="text"
              value={newMajorName}
              onChange={(e) => setNewMajorName(e.target.value)}
              placeholder="Major Name (e.g. Aeronautical Engineering)"
              className="rounded-lg border border-[#141414]/30 bg-white px-3 py-2 text-xs sm:col-span-6 dark:border-white/15 dark:bg-[#2A1421]"
            />
            <select
              value={newMajorDegree}
              onChange={(e) => setNewMajorDegree(e.target.value)}
              className="rounded-lg border border-[#141414]/30 bg-white px-3 py-2 text-xs sm:col-span-4 dark:border-white/15 dark:bg-[#2A1421]"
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
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#0B1F3A] px-3 py-2 text-xs font-semibold text-white sm:col-span-2 dark:bg-[#FF8EB4] dark:text-[#141414]"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Major
            </button>
          </form>

          <div className="relative mt-4">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#2E1320]" />
            <input
              type="text"
              value={majorSearch}
              onChange={(e) => setMajorSearch(e.target.value)}
              placeholder="Filter majors by name or degree level..."
              className="w-full rounded-xl border border-[#141414]/30 bg-white py-2 pl-9 pr-3 text-xs dark:border-white/15 dark:bg-[#190C14]"
            />
          </div>

          <div className="mt-4 max-h-[460px] overflow-y-auto rounded-xl border border-[#141414]/20 dark:border-white/10">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-[#F5EE9D] font-semibold uppercase tracking-wider text-[#2E1320] dark:bg-[#190C14] dark:text-[#E3AFC6]">
                <tr>
                  <th className="px-3.5 py-2.5">Major Name</th>
                  <th className="px-3.5 py-2.5">Degree Level</th>
                  <th className="px-3.5 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#141414]/15 dark:divide-white/10">
                {filteredMajors.map((m) => {
                  const isEditing = editingMajorId === m.id;
                  const delKey = `del-major-${m.id}`;
                  return (
                    <tr key={m.id}>
                      <td className="px-3.5 py-2.5 font-semibold">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editMajorName}
                            onChange={(e) => setEditMajorName(e.target.value)}
                            className="w-full rounded border border-[#141414]/35 bg-white px-2.5 py-1 text-xs dark:border-white/20 dark:bg-[#190C14]"
                          />
                        ) : (
                          m.name
                        )}
                      </td>
                      <td className="px-3.5 py-2.5">
                        {isEditing ? (
                          <select
                            value={editMajorDegree}
                            onChange={(e) => setEditMajorDegree(e.target.value)}
                            className="rounded border border-[#141414]/35 bg-white px-2.5 py-1 text-xs dark:border-white/20 dark:bg-[#190C14]"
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
                              className="rounded bg-[#0B1F3A] px-2.5 py-1 font-semibold text-white dark:bg-[#FF8EB4] dark:text-[#141414]"
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingMajorId(null)}
                              className="rounded border border-[#141414]/30 px-2.5 py-1"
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
                              className="rounded border px-2 py-1"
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
                              className="inline-flex items-center gap-1 rounded border border-[#141414]/30 px-2.5 py-1 hover:bg-[#F5EE9D] dark:border-white/15 dark:hover:bg-white/10"
                            >
                              <Pencil className="h-3 w-3" />
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmKey(delKey)}
                              className="inline-flex items-center gap-1 rounded border border-red-200 px-2.5 py-1 text-red-600 hover:bg-red-50 dark:border-red-500/30 dark:text-red-400"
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

      {/* SECTION 4: OFFLINE FORMS & AUTOFILL RULES */}
      {section === 'forms' && isAdmin && (
        <div className="space-y-5">
          {/* Autofill Rules Upgrade & Management */}
          <div className="rounded-2xl border-2 border-[#141414] shadow-[3px_3px_0_#141414] bg-white p-5 dark:border-white/10 dark:bg-[#2A1421]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-serif-display text-lg font-bold text-[#141414] dark:text-[#FFF0F6]">
                  Permanent &amp; Custom Offline Autofill Rules ({config.offlineFormRules.length})
                </h2>
                <p className="text-xs text-[#2E1320] dark:text-[#E3AFC6]">
                  Enable, disable, upgrade instructions, add custom rules, or delete custom rules applied during Offline Form generation.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddRule((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#0B1F3A] px-3.5 py-2 text-xs font-semibold text-white dark:bg-[#FF8EB4] dark:text-[#141414]"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Custom Rule
              </button>
            </div>

            {showAddRule && (
              <form
                onSubmit={handleAddRule}
                className="mt-4 space-y-3 rounded-xl border border-[#141414]/40 bg-white p-4 dark:border-[#EFE94E]/25 dark:bg-[#190C14]"
              >
                <input
                  type="text"
                  required
                  value={newRuleDraft.title}
                  onChange={(e) => setNewRuleDraft({ ...newRuleDraft, title: e.target.value })}
                  placeholder="Rule Title (e.g. Force Passport Uppercase)"
                  className="w-full rounded-lg border border-[#141414]/30 bg-white px-3 py-2 text-xs font-semibold dark:border-white/15 dark:bg-[#2A1421]"
                />
                <input
                  type="text"
                  value={newRuleDraft.summary}
                  onChange={(e) => setNewRuleDraft({ ...newRuleDraft, summary: e.target.value })}
                  placeholder="Short description shown to staff..."
                  className="w-full rounded-lg border border-[#141414]/30 bg-white px-3 py-2 text-xs dark:border-white/15 dark:bg-[#2A1421]"
                />
                <textarea
                  rows={2}
                  value={newRuleDraft.customPromptRule}
                  onChange={(e) =>
                    setNewRuleDraft({ ...newRuleDraft, customPromptRule: e.target.value })
                  }
                  placeholder="AI prompt rule instruction (optional)..."
                  className="w-full rounded-lg border border-[#141414]/30 bg-white px-3 py-2 text-xs dark:border-white/15 dark:bg-[#2A1421]"
                />
                <div className="flex gap-2">
                  <button
                    type="submit"
                    className="rounded-lg bg-[#0B1F3A] px-4 py-1.5 text-xs font-semibold text-white dark:bg-[#FF8EB4] dark:text-[#141414]"
                  >
                    Save Custom Rule
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAddRule(false)}
                    className="rounded-lg border px-3 py-1.5 text-xs font-semibold"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}

            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {config.offlineFormRules.map((rule) => {
                const isEditing = editingRuleId === rule.id;
                const delKey = `del-rule-${rule.id}`;
                return (
                  <div
                    key={rule.id}
                    className={`rounded-xl border p-3.5 transition ${
                      rule.enabled
                        ? 'border-[#141414]/30 bg-white dark:border-white/15 dark:bg-[#190C14]'
                        : 'border-[#141414]/20 bg-slate-100/70 opacity-70 dark:border-white/10 dark:bg-[#190C14]/40'
                    }`}
                  >
                    {isEditing ? (
                      <div className="space-y-2">
                        <input
                          type="text"
                          value={editRuleDraft.title}
                          onChange={(e) =>
                            setEditRuleDraft({ ...editRuleDraft, title: e.target.value })
                          }
                          className="w-full rounded border bg-white px-2.5 py-1.5 text-xs font-semibold dark:border-white/20 dark:bg-[#2A1421]"
                        />
                        <textarea
                          rows={2}
                          value={editRuleDraft.summary}
                          onChange={(e) =>
                            setEditRuleDraft({ ...editRuleDraft, summary: e.target.value })
                          }
                          className="w-full rounded border bg-white px-2.5 py-1.5 text-xs dark:border-white/20 dark:bg-[#2A1421]"
                        />
                        <input
                          type="text"
                          value={editRuleDraft.customPromptRule}
                          onChange={(e) =>
                            setEditRuleDraft({
                              ...editRuleDraft,
                              customPromptRule: e.target.value,
                            })
                          }
                          placeholder="Custom AI prompt rule..."
                          className="w-full rounded border bg-white px-2.5 py-1.5 text-xs dark:border-white/20 dark:bg-[#2A1421]"
                        />
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => void handleSaveRuleEdit(rule.id)}
                            className="rounded bg-[#0B1F3A] px-3 py-1 text-xs font-semibold text-white dark:bg-[#FF8EB4] dark:text-[#141414]"
                          >
                            Save Rule
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingRuleId(null)}
                            className="rounded border px-2.5 py-1 text-xs"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-col justify-between gap-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="text-xs font-bold text-[#141414] dark:text-[#FFF0F6]">
                              {rule.title}
                            </p>
                            <p className="mt-1 text-[11px] leading-relaxed text-[#2E1320] dark:text-[#E3AFC6]">
                              {rule.summary}
                            </p>
                          </div>
                          <input
                            type="checkbox"
                            checked={rule.enabled}
                            onChange={() => void handleToggleRule(rule.id)}
                            title={rule.enabled ? 'Disable rule' : 'Enable rule'}
                            className="mt-0.5 h-4 w-4 shrink-0 accent-[#0B1F3A]"
                          />
                        </div>

                        <div className="flex items-center justify-between gap-2 border-t border-[#141414]/20 pt-2 text-[11px] dark:border-white/10">
                          <span className="font-medium text-[#141414] dark:text-[#F5EE9D]">
                            {rule.isBuiltIn ? 'Core Built-in Rule' : 'Custom Control Rule'}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingRuleId(rule.id);
                                setEditRuleDraft({
                                  title: rule.title,
                                  summary: rule.summary,
                                  customPromptRule: rule.customPromptRule || '',
                                });
                              }}
                              className="inline-flex items-center gap-1 rounded border border-[#141414]/30 px-2 py-0.5 font-semibold hover:bg-white dark:border-white/15"
                            >
                              <Pencil className="h-3 w-3" />
                              Edit
                            </button>
                            {!rule.isBuiltIn &&
                              (confirmKey === delKey ? (
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteRule(rule.id)}
                                  className="rounded bg-red-600 px-2 py-0.5 font-semibold text-white"
                                >
                                  Confirm
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmKey(delKey)}
                                  className="inline-flex items-center gap-1 rounded border border-red-200 px-2 py-0.5 font-semibold text-red-600"
                                >
                                  <Trash2 className="h-3 w-3" />
                                  Delete
                                </button>
                              ))}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Offline Form Templates Manager */}
          <div className="rounded-2xl border-2 border-[#141414] shadow-[3px_3px_0_#141414] bg-white p-5 dark:border-white/10 dark:bg-[#2A1421]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-serif-display text-lg font-bold text-[#141414] dark:text-[#FFF0F6]">
                  Uploaded Offline Form Templates ({offlineForms.length})
                </h2>
                <p className="text-xs text-[#2E1320] dark:text-[#E3AFC6]">
                  Upload new forms, rename or reassign university &amp; fill prompts, re-run AI field detection, or delete templates.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowUploadForm((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#0B1F3A] px-3.5 py-2 text-xs font-semibold text-white dark:bg-[#FF8EB4] dark:text-[#141414]"
              >
                <Upload className="h-3.5 w-3.5" />
                Upload New Template
              </button>
            </div>

            {showUploadForm && (
              <form
                onSubmit={handleUploadOfflineForm}
                className="mt-4 grid grid-cols-1 gap-3 rounded-xl border border-[#141414]/40 bg-white p-4 sm:grid-cols-2 dark:border-[#EFE94E]/25 dark:bg-[#190C14]"
              >
                <input
                  type="text"
                  required
                  value={uploadFormMeta.universityName}
                  onChange={(e) =>
                    setUploadFormMeta({ ...uploadFormMeta, universityName: e.target.value })
                  }
                  placeholder="University Name (e.g. Beihang University) *"
                  className="rounded-lg border border-[#141414]/30 bg-white px-3 py-2 text-xs dark:border-white/15 dark:bg-[#2A1421]"
                />
                <input
                  type="text"
                  value={uploadFormMeta.formTitle}
                  onChange={(e) =>
                    setUploadFormMeta({ ...uploadFormMeta, formTitle: e.target.value })
                  }
                  placeholder="Form Title (auto from file if blank)"
                  className="rounded-lg border border-[#141414]/30 bg-white px-3 py-2 text-xs dark:border-white/15 dark:bg-[#2A1421]"
                />
                <input
                  type="text"
                  value={uploadFormMeta.majorName}
                  onChange={(e) =>
                    setUploadFormMeta({ ...uploadFormMeta, majorName: e.target.value })
                  }
                  placeholder="Major Scope (optional)"
                  className="rounded-lg border border-[#141414]/30 bg-white px-3 py-2 text-xs dark:border-white/15 dark:bg-[#2A1421]"
                />
                <input
                  ref={formFileInputRef}
                  type="file"
                  accept=".docx,.pdf,.png,.jpg,.jpeg"
                  required
                  className="rounded-lg border border-[#141414]/30 bg-white px-3 py-1.5 text-xs dark:border-white/15 dark:bg-[#2A1421]"
                />
                <textarea
                  rows={2}
                  value={uploadFormMeta.fillPrompt}
                  onChange={(e) =>
                    setUploadFormMeta({ ...uploadFormMeta, fillPrompt: e.target.value })
                  }
                  placeholder="Custom autofill instructions / rules for this form..."
                  className="rounded-lg border border-[#141414]/30 bg-white px-3 py-2 text-xs sm:col-span-2 dark:border-white/15 dark:bg-[#2A1421]"
                />
                <div className="flex gap-2 sm:col-span-2">
                  <button
                    type="submit"
                    disabled={busyKey === 'upload-form'}
                    className="rounded-lg bg-[#0B1F3A] px-4 py-2 text-xs font-semibold text-white dark:bg-[#FF8EB4] dark:text-[#141414]"
                  >
                    {busyKey === 'upload-form' ? 'Uploading & Analyzing...' : 'Upload & Analyze'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowUploadForm(false)}
                    className="rounded-lg border px-3 py-2 text-xs font-semibold"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}

            <div className="relative mt-4">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#2E1320]" />
              <input
                type="text"
                value={formSearch}
                onChange={(e) => setFormSearch(e.target.value)}
                placeholder="Search offline forms by university, title, or filename..."
                className="w-full rounded-xl border border-[#141414]/30 bg-white py-2 pl-9 pr-3 text-xs dark:border-white/15 dark:bg-[#190C14]"
              />
            </div>

            <div className="mt-4 max-h-[460px] overflow-y-auto divide-y divide-[#141414]/15 rounded-xl border border-[#141414]/20 dark:divide-white/10 dark:border-white/10">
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
                          className="rounded-lg border bg-white px-3 py-1.5 text-xs font-semibold dark:border-white/20 dark:bg-[#190C14]"
                        />
                        <input
                          type="text"
                          value={editFormDraft.formTitle}
                          onChange={(e) =>
                            setEditFormDraft({ ...editFormDraft, formTitle: e.target.value })
                          }
                          placeholder="Form Title"
                          className="rounded-lg border bg-white px-3 py-1.5 text-xs dark:border-white/20 dark:bg-[#190C14]"
                        />
                        <input
                          type="text"
                          value={editFormDraft.majorName}
                          onChange={(e) =>
                            setEditFormDraft({ ...editFormDraft, majorName: e.target.value })
                          }
                          placeholder="Major Scope"
                          className="rounded-lg border bg-white px-3 py-1.5 text-xs dark:border-white/20 dark:bg-[#190C14]"
                        />
                        <textarea
                          rows={2}
                          value={editFormDraft.fillPrompt}
                          onChange={(e) =>
                            setEditFormDraft({ ...editFormDraft, fillPrompt: e.target.value })
                          }
                          placeholder="Custom autofill prompt..."
                          className="rounded-lg border bg-white px-3 py-1.5 text-xs sm:col-span-3 dark:border-white/20 dark:bg-[#190C14]"
                        />
                        <div className="flex gap-2 sm:col-span-3">
                          <button
                            type="button"
                            onClick={() => void handleSaveFormEdit(f.id)}
                            className="rounded-lg bg-[#0B1F3A] px-3.5 py-1.5 text-xs font-semibold text-white dark:bg-[#FF8EB4] dark:text-[#141414]"
                          >
                            Save Changes
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingFormId(null)}
                            className="rounded-lg border px-3 py-1.5 text-xs"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-bold text-[#141414] dark:text-[#F5EE9D]">
                              {f.universityName}
                            </span>
                            <span className="text-sm font-bold text-[#141414] dark:text-[#FFF0F6]">
                              {f.formTitle}
                            </span>
                            <span className="font-mono-tabular rounded bg-[#F5EE9D] px-2 py-0.5 text-[11px] uppercase dark:bg-[#190C14]">
                              {f.fileFormat} • {f.slots?.length || 0} slots
                            </span>
                          </div>
                          <p className="mt-0.5 truncate text-[11px] text-[#2E1320] dark:text-[#E3AFC6]">
                            {f.fileName}
                            {f.fillPrompt ? ` • Prompt: ${f.fillPrompt}` : ''}
                          </p>
                        </div>

                        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busyKey === `reanalyze-form-${f.id}`}
                            onClick={() => void handleReanalyzeForm(f.id)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#141414]/50 px-2.5 py-1.5 text-xs font-semibold text-[#141414] hover:bg-[#F5EE9D] dark:text-[#F5EE9D]"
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
                            className="inline-flex items-center gap-1 rounded-lg border border-[#141414]/30 px-2.5 py-1.5 text-xs font-semibold hover:bg-[#F5EE9D] dark:border-white/15"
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
                                className="rounded border px-2 py-1 text-xs"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmKey(delKey)}
                              className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-2.5 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 dark:border-red-500/30 dark:text-red-400"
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
        </div>
      )}

      {/* SECTION 5: SCHOLARO DURATION CACHE */}
      {section === 'durations' && (
        <div className="rounded-2xl border-2 border-[#141414] shadow-[3px_3px_0_#141414] bg-white p-5 dark:border-white/10 dark:bg-[#2A1421]">
          <div className="flex items-center gap-2">
            <Globe2 className="h-5 w-5 text-[#141414]" />
            <h2 className="font-serif-display text-lg font-bold text-[#141414] dark:text-[#FFF0F6]">
              Scholaro Country Duration Cache ({durations.length})
            </h2>
          </div>

          {isAdmin && (
            <form
              onSubmit={handleSaveDurationRule}
              className="mt-4 grid grid-cols-1 gap-3 rounded-xl border border-[#141414]/20 bg-white p-4 md:grid-cols-12 dark:border-white/10 dark:bg-[#190C14]"
            >
              <input
                type="text"
                value={countryKey}
                onChange={(e) => setCountryKey(e.target.value)}
                placeholder="Country (e.g. thailand)"
                className="rounded-lg border border-[#141414]/30 bg-white px-3 py-2 text-xs md:col-span-3 dark:border-white/15 dark:bg-[#2A1421]"
              />
              <select
                value={levelKey}
                onChange={(e) =>
                  setLevelKey(
                    e.target.value as 'junior_high' | 'senior_high' | 'bachelor' | 'master'
                  )
                }
                className="rounded-lg border border-[#141414]/30 bg-white px-3 py-2 text-xs md:col-span-2 dark:border-white/15 dark:bg-[#2A1421]"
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
                className="font-mono-tabular rounded-lg border border-[#141414]/30 bg-white px-3 py-2 text-xs md:col-span-2 dark:border-white/15 dark:bg-[#2A1421]"
              />
              <input
                type="text"
                value={durNotes}
                onChange={(e) => setDurNotes(e.target.value)}
                placeholder="Scholaro system note..."
                className="rounded-lg border border-[#141414]/30 bg-white px-3 py-2 text-xs md:col-span-3 dark:border-white/15 dark:bg-[#2A1421]"
              />
              <button
                type="submit"
                disabled={busyKey === 'add-duration'}
                className="inline-flex items-center justify-center gap-1 rounded-lg bg-[#0B1F3A] px-3 py-2 text-xs font-semibold text-white md:col-span-2 dark:bg-[#FF8EB4] dark:text-[#141414]"
              >
                <Plus className="h-3.5 w-3.5" />
                Save Rule
              </button>
            </form>
          )}

          <div className="relative mt-4">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#2E1320]" />
            <input
              type="text"
              value={durSearch}
              onChange={(e) => setDurSearch(e.target.value)}
              placeholder="Search country, level, or notes..."
              className="w-full rounded-xl border border-[#141414]/30 bg-white py-2 pl-9 pr-3 text-xs dark:border-white/15 dark:bg-[#190C14]"
            />
          </div>

          <div className="mt-4 max-h-96 overflow-y-auto rounded-xl border border-[#141414]/20 dark:border-white/10">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-[#F5EE9D] font-semibold uppercase tracking-wider text-[#2E1320] dark:bg-[#190C14] dark:text-[#E3AFC6]">
                <tr>
                  <th className="px-3 py-2.5">Country</th>
                  <th className="px-3 py-2.5">Level</th>
                  <th className="px-3 py-2.5">Years</th>
                  <th className="px-3 py-2.5">Source</th>
                  <th className="px-3 py-2.5">Notes</th>
                  {isAdmin && <th className="px-3 py-2.5 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#141414]/15 dark:divide-white/10">
                {filteredDurations.map((d) => {
                  const isEditing = editingDurId === d.id;
                  const delKey = `del-dur-${d.id}`;
                  return (
                    <tr key={d.id}>
                      <td className="px-3 py-2 font-semibold capitalize">{d.countryKey}</td>
                      <td className="px-3 py-2">{d.levelKey.replace('_', ' ')}</td>
                      <td className="font-mono-tabular px-3 py-2 font-bold text-[#8F1245] dark:text-[#EFE94E]">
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
                            className="w-16 rounded border bg-white px-2 py-1 text-xs dark:border-white/20 dark:bg-[#190C14]"
                          />
                        ) : (
                          `${d.durationYears} yrs`
                        )}
                      </td>
                      <td className="px-3 py-2">{d.source}</td>
                      <td className="px-3 py-2 text-[#2E1320] dark:text-[#E3AFC6]">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editDurDraft.notes}
                            onChange={(e) =>
                              setEditDurDraft({ ...editDurDraft, notes: e.target.value })
                            }
                            className="w-full rounded border bg-white px-2 py-1 text-xs dark:border-white/20 dark:bg-[#190C14]"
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
                                className="rounded bg-[#0B1F3A] px-2 py-1 font-semibold text-white dark:bg-[#FF8EB4] dark:text-[#141414]"
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingDurId(null)}
                                className="rounded border px-2 py-1"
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
                                className="rounded border px-2 py-1"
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
                                className="rounded border border-[#141414]/30 px-2 py-1 hover:bg-[#F5EE9D] dark:border-white/15"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmKey(delKey)}
                                className="rounded border border-red-200 px-2 py-1 text-red-600 dark:border-red-500/30 dark:text-red-400"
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

      {/* SECTION 6: STUDENTS & PORTFOLIOS MANAGER */}
      {section === 'students' && isAdmin && (
        <div className="rounded-2xl border-2 border-[#141414] shadow-[3px_3px_0_#141414] bg-white p-5 dark:border-white/10 dark:bg-[#2A1421]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-serif-display text-lg font-bold text-[#141414] dark:text-[#FFF0F6]">
                Student Portfolios Quick Control ({students.length})
              </h2>
              <p className="text-xs text-[#2E1320] dark:text-[#E3AFC6]">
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
                      className="rounded border px-2 py-0.5"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmKey('bulk-del-students')}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-700"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete Selected ({selectedStudentIds.length})
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="relative mt-4">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#2E1320]" />
            <input
              type="text"
              value={studentSearch}
              onChange={(e) => setStudentSearch(e.target.value)}
              placeholder="Search student name, passport number, nationality, or email..."
              className="w-full rounded-xl border border-[#141414]/30 bg-white py-2 pl-9 pr-3 text-xs dark:border-white/15 dark:bg-[#190C14]"
            />
          </div>

          <div className="mt-4 max-h-[500px] overflow-y-auto rounded-xl border border-[#141414]/20 dark:border-white/10">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-[#F5EE9D] font-semibold uppercase tracking-wider text-[#2E1320] dark:bg-[#190C14] dark:text-[#E3AFC6]">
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
              <tbody className="divide-y divide-[#141414]/15 dark:divide-white/10">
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
                      <td className="px-3 py-2.5 font-semibold">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editStudentDraft.fullName}
                            onChange={(e) =>
                              setEditStudentDraft({ ...editStudentDraft, fullName: e.target.value })
                            }
                            className="w-full rounded border bg-white px-2 py-1 text-xs dark:border-white/20 dark:bg-[#190C14]"
                          />
                        ) : (
                          s.fullName
                        )}
                      </td>
                      <td className="font-mono-tabular px-3 py-2.5">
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
                            className="w-28 rounded border bg-white px-2 py-1 text-xs dark:border-white/20 dark:bg-[#190C14]"
                          />
                        ) : (
                          s.passportNumber || '—'
                        )}
                      </td>
                      <td className="px-3 py-2.5">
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
                            className="w-24 rounded border bg-white px-2 py-1 text-xs dark:border-white/20 dark:bg-[#190C14]"
                          />
                        ) : (
                          s.nationality || '—'
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        {isEditing ? (
                          <div className="space-y-1">
                            <input
                              type="text"
                              value={editStudentDraft.email}
                              onChange={(e) =>
                                setEditStudentDraft({ ...editStudentDraft, email: e.target.value })
                              }
                              placeholder="Email"
                              className="w-full rounded border bg-white px-2 py-1 text-xs dark:border-white/20 dark:bg-[#190C14]"
                            />
                            <input
                              type="text"
                              value={editStudentDraft.phone}
                              onChange={(e) =>
                                setEditStudentDraft({ ...editStudentDraft, phone: e.target.value })
                              }
                              placeholder="Phone"
                              className="w-full rounded border bg-white px-2 py-1 text-xs dark:border-white/20 dark:bg-[#190C14]"
                            />
                          </div>
                        ) : (
                          <div>
                            <p className="truncate">{s.email || '—'}</p>
                            <p className="font-mono-tabular text-[11px] text-[#2E1320] dark:text-[#E3AFC6]">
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
                              className="rounded bg-[#0B1F3A] px-2.5 py-1 font-semibold text-white dark:bg-[#FF8EB4] dark:text-[#141414]"
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingStudentId(null)}
                              className="rounded border px-2 py-1"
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
                              className="rounded border px-2 py-1"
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
                              className="rounded border border-[#141414]/30 px-2.5 py-1 hover:bg-[#F5EE9D] dark:border-white/15"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmKey(delKey)}
                              className="rounded border border-red-200 px-2.5 py-1 text-red-600 dark:border-red-500/30 dark:text-red-400"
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

      {/* SECTION 7: STAFF USERS, EXTENSION API & AUDIT LOGS */}
      {section === 'access' && (
        <div className="space-y-5">
          {/* Chrome Extension Box */}
          <div className="rounded-2xl border-2 border-[#141414] bg-white p-5 text-[#141414] shadow-[4px_4px_0_#141414]">
            <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
              <div>
                <div className="inline-flex items-center gap-2 rounded-md border border-[#141414] bg-[#EFE94E] px-2.5 py-0.5 text-xs font-bold uppercase tracking-wider text-[#141414]">
                  <KeyRound className="h-3.5 w-3.5" />
                  Phase-2 Chrome Extension Autofill API
                </div>
                <p className="mt-1.5 text-xs font-medium text-[#2E1320]">
                  Endpoints <code className="font-mono-tabular font-bold">GET /api/students/:id/autofill-profile</code> and{' '}
                  <code className="font-mono-tabular font-bold">GET /api/applications/:id</code> accept short-lived 15-minute extension Bearer tokens.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void downloadCrmExtensionZip(getFreshToken)}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border-2 border-[#141414] bg-white px-3.5 py-2 text-xs font-semibold text-[#141414] hover:bg-[#FEF9D7]"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download Extension (.zip)
                </button>
                <button
                  type="button"
                  disabled={busyKey === 'mint-token'}
                  onClick={handleMintExtensionToken}
                  className="shrink-0 rounded-lg border-2 border-[#141414] bg-[#EFE94E] px-4 py-2 text-xs font-bold text-[#141414] hover:bg-[#e5df38]"
                >
                  Generate 15-Min Token
                </button>
              </div>
            </div>

            {extToken && (
              <div className="mt-4 flex items-center justify-between gap-2 rounded-lg border border-[#141414] bg-white p-3 text-xs text-[#141414]">
                <code className="font-mono-tabular truncate font-semibold">{extToken}</code>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(extToken);
                    onNotify('Extension token copied.', 'info');
                  }}
                  className="inline-flex shrink-0 items-center gap-1 rounded border border-[#141414] bg-[#F5EE9D] px-2.5 py-1 text-xs font-bold text-[#141414] hover:bg-[#EFE94E]"
                >
                  <Copy className="h-3.5 w-3.5" />
                  Copy
                </button>
              </div>
            )}
          </div>

          {/* Staff Users & Roles (Admin Only) */}
          {isAdmin && (
            <div className="rounded-2xl border-2 border-[#141414] shadow-[3px_3px_0_#141414] bg-white p-5 dark:border-white/10 dark:bg-[#2A1421]">
              <div className="flex items-center gap-2">
                <UserCheck className="h-5 w-5 text-[#141414]" />
                <h2 className="font-serif-display text-lg font-bold text-[#141414] dark:text-[#FFF0F6]">
                  Staff Accounts &amp; Role Permissions ({staffUsers.length})
                </h2>
              </div>

              <form
                onSubmit={handleAddStaffUser}
                className="mt-4 grid grid-cols-1 gap-3 rounded-xl border border-[#141414]/20 bg-white p-4 sm:grid-cols-12 dark:border-white/10 dark:bg-[#190C14]"
              >
                <input
                  type="email"
                  required
                  value={newStaff.email}
                  onChange={(e) => setNewStaff({ ...newStaff, email: e.target.value })}
                  placeholder="Staff Google Email *"
                  className="rounded-lg border border-[#141414]/30 bg-white px-3 py-2 text-xs sm:col-span-5 dark:border-white/15 dark:bg-[#2A1421]"
                />
                <input
                  type="text"
                  required
                  value={newStaff.displayName}
                  onChange={(e) => setNewStaff({ ...newStaff, displayName: e.target.value })}
                  placeholder="Display Name *"
                  className="rounded-lg border border-[#141414]/30 bg-white px-3 py-2 text-xs sm:col-span-3 dark:border-white/15 dark:bg-[#2A1421]"
                />
                <select
                  value={newStaff.role}
                  onChange={(e) =>
                    setNewStaff({
                      ...newStaff,
                      role: e.target.value === 'admin' ? 'admin' : 'staff',
                    })
                  }
                  className="rounded-lg border border-[#141414]/30 bg-white px-3 py-2 text-xs sm:col-span-2 dark:border-white/15 dark:bg-[#2A1421]"
                >
                  <option value="staff">Staff</option>
                  <option value="admin">Admin</option>
                </select>
                <button
                  type="submit"
                  disabled={busyKey === 'add-staff'}
                  className="inline-flex items-center justify-center gap-1 rounded-lg bg-[#0B1F3A] px-3 py-2 text-xs font-semibold text-white sm:col-span-2 dark:bg-[#FF8EB4] dark:text-[#141414]"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  Add User
                </button>
              </form>

              <div className="mt-4 overflow-x-auto rounded-xl border border-[#141414]/20 dark:border-white/10">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#F5EE9D] font-semibold uppercase tracking-wider text-[#2E1320] dark:bg-[#190C14] dark:text-[#E3AFC6]">
                    <tr>
                      <th className="px-3.5 py-2.5">Display Name</th>
                      <th className="px-3.5 py-2.5">Email</th>
                      <th className="px-3.5 py-2.5">Role</th>
                      <th className="px-3.5 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#141414]/15 dark:divide-white/10">
                    {staffUsers.map((u) => {
                      const isEditing = editingStaffId === u.id;
                      const delKey = `del-staff-${u.id}`;
                      return (
                        <tr key={u.id}>
                          <td className="px-3.5 py-2.5 font-semibold">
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
                                className="rounded border bg-white px-2.5 py-1 text-xs dark:border-white/20 dark:bg-[#190C14]"
                              />
                            ) : (
                              u.displayName
                            )}
                          </td>
                          <td className="font-mono-tabular px-3.5 py-2.5">{u.email}</td>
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
                                className="rounded border bg-white px-2 py-1 text-xs dark:border-white/20 dark:bg-[#190C14]"
                              >
                                <option value="staff">Staff</option>
                                <option value="admin">Admin</option>
                              </select>
                            ) : (
                              <span
                                className={`rounded px-2 py-0.5 text-[11px] font-bold uppercase ${
                                  u.role === 'admin'
                                    ? 'bg-[#0B1F3A] text-[#F5EE9D]'
                                    : 'bg-[#F5EE9D] text-[#2E1320] dark:bg-[#190C14] dark:text-[#E3AFC6]'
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
                                  className="rounded bg-[#0B1F3A] px-2.5 py-1 font-semibold text-white dark:bg-[#FF8EB4] dark:text-[#141414]"
                                >
                                  Save
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingStaffId(null)}
                                  className="rounded border px-2 py-1"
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
                                  className="rounded border px-2 py-1"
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
                                  className="rounded border border-[#141414]/30 px-2.5 py-1 hover:bg-[#F5EE9D] dark:border-white/15"
                                >
                                  Edit Role
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmKey(delKey)}
                                  className="rounded border border-red-200 px-2.5 py-1 text-red-600 dark:border-red-500/30 dark:text-red-400"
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

          {/* Security & Compliance Audit Log (Admin Only) */}
          {isAdmin && (
            <div className="rounded-2xl border-2 border-[#141414] shadow-[3px_3px_0_#141414] bg-white p-5 dark:border-white/10 dark:bg-[#2A1421]">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-5 w-5 text-[#141414]" />
                  <h2 className="font-serif-display text-lg font-bold text-[#141414] dark:text-[#FFF0F6]">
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
                      className="rounded border px-2 py-0.5"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmKey('clear-logs')}
                    className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 dark:border-red-500/30 dark:text-red-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Clear All Logs
                  </button>
                )}
              </div>

              <div className="relative mt-3">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#2E1320]" />
                <input
                  type="text"
                  value={logSearch}
                  onChange={(e) => setLogSearch(e.target.value)}
                  placeholder="Filter audit logs by action, actor email, or details..."
                  className="w-full rounded-xl border border-[#141414]/30 bg-white py-2 pl-9 pr-3 text-xs dark:border-white/15 dark:bg-[#190C14]"
                />
              </div>

              <div className="mt-3 max-h-80 overflow-y-auto divide-y divide-[#141414]/15 text-xs dark:divide-white/10">
                {filteredLogs.map((log) => (
                  <div key={log.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <div className="min-w-0 flex-1">
                      <span className="font-mono-tabular mr-2 rounded bg-[#F5EE9D] px-2 py-0.5 font-semibold dark:bg-[#190C14]">
                        {log.action}
                      </span>
                      <span>{log.details}</span>
                    </div>
                    <div className="flex shrink-0 items-center gap-2 text-[#2E1320] dark:text-[#E3AFC6]">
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
        </div>
      )}
    </motion.div>
  );
}
