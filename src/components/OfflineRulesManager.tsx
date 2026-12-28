import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Building2,
  Check,
  Download,
  Globe,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  DEFAULT_UNIVERSITY_OFFLINE_RULES,
  PERMANENT_OFFLINE_AUTOFILL_RULES,
  type CrmControlConfig,
  type OfflineRuleConfigItem,
  type UniversityOfflineRuleItem,
} from '../types/crm';

interface OfflineRulesManagerProps {
  config: CrmControlConfig;
  uploadedUniversityNames: Array<{ universityName: string; formCount: number }>;
  busyKey: string | null;
  onPersistConfig: (next: CrmControlConfig, successMsg: string) => Promise<void>;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

const normalizeUniKey = (name: string) => name.trim().toLowerCase().replace(/\s+/g, ' ');

function findPotentialConflicts(
  rule: UniversityOfflineRuleItem,
  allUniRules: UniversityOfflineRuleItem[]
): Array<{ universityName: string; title: string; reason: string }> {
  const haystack = `${rule.title} ${rule.summary} ${rule.customPromptRule || ''}`.toLowerCase();
  const checks: Array<{ re: RegExp; label: string }> = [
    { re: /\b(?:p:\d+|t:\d+:r:\d+|cell|row\s*\d+|item\s*\d+)\b/i, label: 'line/cell position' },
    { re: /\b(?:header|printed\s*text|keep\s*blank|khali|blank)\b/i, label: 'blank/header rule' },
    { re: /\b(?:yes\s*tick|checkbox|10pt|yellow\s*highlight)\b/i, label: 'checkbox/highlight style' },
    { re: /\b(?:permanent\s*address|jw202|guarantor|referee|malishaedu)\b/i, label: 'address/guarantor rule' },
  ];
  const matchedLabels = checks.filter((c) => c.re.test(haystack));
  if (matchedLabels.length === 0) return [];

  const ownKey = normalizeUniKey(rule.universityName);
  const out: Array<{ universityName: string; title: string; reason: string }> = [];
  for (const other of allUniRules) {
    if (normalizeUniKey(other.universityName) === ownKey || !other.enabled) continue;
    const otherTxt = `${other.title} ${other.summary} ${other.customPromptRule || ''}`.toLowerCase();
    for (const chk of matchedLabels) {
      if (chk.re.test(otherTxt)) {
        out.push({
          universityName: other.universityName,
          title: other.title,
          reason: chk.label,
        });
        break;
      }
    }
    if (out.length >= 4) break;
  }
  return out;
}

export const OfflineRulesManager: React.FC<OfflineRulesManagerProps> = ({
  config,
  uploadedUniversityNames,
  busyKey,
  onPersistConfig,
  onNotify,
}) => {
  const [subTab, setSubTab] = useState<'university' | 'global'>('university');
  const [uniSearch, setUniSearch] = useState('');
  const [selectedUni, setSelectedUni] = useState<string>('');

  // Global rule state
  const [showAddGlobal, setShowAddGlobal] = useState(false);
  const [newGlobal, setNewGlobal] = useState({ title: '', summary: '', customPromptRule: '' });
  const [editingGlobalId, setEditingGlobalId] = useState<string | null>(null);
  const [editGlobalDraft, setEditGlobalDraft] = useState({
    title: '',
    summary: '',
    customPromptRule: '',
  });
  const [confirmDeleteGlobalId, setConfirmDeleteGlobalId] = useState<string | null>(null);

  // University rule state
  const [showAddUniRule, setShowAddUniRule] = useState(false);
  const [newUniRule, setNewUniRule] = useState({ title: '', summary: '', customPromptRule: '' });
  const [editingUniRuleId, setEditingUniRuleId] = useState<string | null>(null);
  const [editUniDraft, setEditUniDraft] = useState({
    title: '',
    summary: '',
    customPromptRule: '',
  });
  const [confirmDeleteUniRuleId, setConfirmDeleteUniRuleId] = useState<string | null>(null);
  const [promoteCandidate, setPromoteCandidate] = useState<UniversityOfflineRuleItem | null>(null);
  const [confirmRestoreDefaults, setConfirmRestoreDefaults] = useState(false);

  const importInputRef = useRef<HTMLInputElement | null>(null);

  const uniRules = useMemo(
    () => (Array.isArray(config.universityOfflineRules) ? config.universityOfflineRules : []),
    [config.universityOfflineRules]
  );

  // Merge uploaded universities + built-in rule universities + custom rule universities
  const allUniversities = useMemo(() => {
    const map = new Map<string, { universityName: string; formCount: number; ruleCount: number; activeCount: number }>();
    const touch = (name: string) => {
      const clean = name.trim();
      const key = normalizeUniKey(clean);
      if (!key) return null;
      if (!map.has(key)) {
        map.set(key, { universityName: clean, formCount: 0, ruleCount: 0, activeCount: 0 });
      }
      return map.get(key)!;
    };

    for (const u of uploadedUniversityNames) {
      const entry = touch(u.universityName);
      if (entry) entry.formCount += u.formCount;
    }
    for (const d of DEFAULT_UNIVERSITY_OFFLINE_RULES) {
      touch(d.universityName);
    }
    for (const r of uniRules) {
      const entry = touch(r.universityName);
      if (entry) {
        entry.ruleCount += 1;
        if (r.enabled) entry.activeCount += 1;
      }
    }

    return Array.from(map.values()).sort((a, b) =>
      a.universityName.localeCompare(b.universityName)
    );
  }, [uploadedUniversityNames, uniRules]);

  const filteredUniversities = useMemo(() => {
    const q = uniSearch.trim().toLowerCase();
    if (!q) return allUniversities;
    return allUniversities.filter((u) => u.universityName.toLowerCase().includes(q));
  }, [allUniversities, uniSearch]);

  const activeUniName = useMemo(() => {
    if (selectedUni && allUniversities.some((u) => normalizeUniKey(u.universityName) === normalizeUniKey(selectedUni))) {
      return allUniversities.find((u) => normalizeUniKey(u.universityName) === normalizeUniKey(selectedUni))!.universityName;
    }
    return allUniversities[0]?.universityName || '';
  }, [selectedUni, allUniversities]);

  const activeUniKey = normalizeUniKey(activeUniName);
  const activeUniRules = useMemo(
    () => uniRules.filter((r) => normalizeUniKey(r.universityName) === activeUniKey),
    [uniRules, activeUniKey]
  );

  const excludedIdsForActiveUni = useMemo(() => {
    const map = config.excludedGlobalRulesByUniversity || {};
    const list = map[activeUniKey] || map[activeUniName.trim().toLowerCase()] || [];
    return new Set(list);
  }, [config.excludedGlobalRulesByUniversity, activeUniKey, activeUniName]);

  const promoteConflicts = useMemo(
    () => (promoteCandidate ? findPotentialConflicts(promoteCandidate, uniRules) : []),
    [promoteCandidate, uniRules]
  );

  // --- Global CRUD ---
  async function handleToggleGlobal(ruleId: string) {
    const next = config.offlineFormRules.map((r) =>
      r.id === ruleId ? { ...r, enabled: !r.enabled } : r
    );
    await onPersistConfig({ ...config, offlineFormRules: next }, 'Global rule update hoyeche.');
  }

  async function handleAddGlobal(e: React.FormEvent) {
    e.preventDefault();
    if (!newGlobal.title.trim()) {
      onNotify('Rule-er nam likhun.', 'error');
      return;
    }
    const item: OfflineRuleConfigItem = {
      id: `global_${Date.now()}`,
      title: newGlobal.title.trim(),
      summary: newGlobal.summary.trim() || newGlobal.customPromptRule.trim(),
      customPromptRule: newGlobal.customPromptRule.trim() || undefined,
      enabled: true,
      isBuiltIn: false,
    };
    setNewGlobal({ title: '', summary: '', customPromptRule: '' });
    setShowAddGlobal(false);
    await onPersistConfig(
      { ...config, offlineFormRules: [...config.offlineFormRules, item] },
      'Notun Global rule save hoyeche!'
    );
  }

  async function handleSaveGlobalEdit(ruleId: string) {
    if (!editGlobalDraft.title.trim()) {
      onNotify('Rule-er nam khali rakha jabe na.', 'error');
      return;
    }
    const next = config.offlineFormRules.map((r) =>
      r.id === ruleId
        ? {
            ...r,
            title: editGlobalDraft.title.trim(),
            summary: editGlobalDraft.summary.trim(),
            customPromptRule: editGlobalDraft.customPromptRule.trim() || undefined,
          }
        : r
    );
    setEditingGlobalId(null);
    await onPersistConfig({ ...config, offlineFormRules: next }, 'Global rule save hoyeche.');
  }

  async function handleDeleteGlobal(ruleId: string) {
    const next = config.offlineFormRules.filter((r) => r.id !== ruleId);
    setConfirmDeleteGlobalId(null);
    await onPersistConfig({ ...config, offlineFormRules: next }, 'Global rule delete kora hoyeche.');
  }

  // --- University-specific CRUD ---
  async function handleToggleUniRule(ruleId: string) {
    const next = uniRules.map((r) =>
      r.id === ruleId ? { ...r, enabled: !r.enabled } : r
    );
    await onPersistConfig({ ...config, universityOfflineRules: next }, 'University rule update hoyeche.');
  }

  async function handleAddUniRule(e: React.FormEvent) {
    e.preventDefault();
    if (!activeUniName || !newUniRule.title.trim()) {
      onNotify('University select kore rule-er nam likhun.', 'error');
      return;
    }
    const item: UniversityOfflineRuleItem = {
      id: `uni_${Date.now()}`,
      universityName: activeUniName,
      title: newUniRule.title.trim(),
      summary: newUniRule.summary.trim() || newUniRule.customPromptRule.trim(),
      customPromptRule: newUniRule.customPromptRule.trim() || undefined,
      enabled: true,
      isBuiltIn: false,
    };
    setNewUniRule({ title: '', summary: '', customPromptRule: '' });
    setShowAddUniRule(false);
    await onPersistConfig(
      { ...config, universityOfflineRules: [...uniRules, item] },
      `${activeUniName}-er notun rule save hoyeche!`
    );
  }

  async function handleSaveUniEdit(ruleId: string) {
    if (!editUniDraft.title.trim()) {
      onNotify('Rule-er nam khali rakha jabe na.', 'error');
      return;
    }
    const next = uniRules.map((r) =>
      r.id === ruleId
        ? {
            ...r,
            title: editUniDraft.title.trim(),
            summary: editUniDraft.summary.trim(),
            customPromptRule: editUniDraft.customPromptRule.trim() || undefined,
          }
        : r
    );
    setEditingUniRuleId(null);
    await onPersistConfig({ ...config, universityOfflineRules: next }, 'University rule update hoyeche.');
  }

  async function handleDeleteUniRule(ruleId: string) {
    const next = uniRules.filter((r) => r.id !== ruleId);
    setConfirmDeleteUniRuleId(null);
    await onPersistConfig({ ...config, universityOfflineRules: next }, 'University rule delete kora hoyeche.');
  }

  async function handleToggleExcludeGlobal(globalRuleId: string) {
    if (!activeUniKey) return;
    const prevMap = { ...(config.excludedGlobalRulesByUniversity || {}) };
    const currentSet = new Set(prevMap[activeUniKey] || []);
    if (currentSet.has(globalRuleId)) {
      currentSet.delete(globalRuleId);
    } else {
      currentSet.add(globalRuleId);
    }
    if (currentSet.size === 0) {
      delete prevMap[activeUniKey];
    } else {
      prevMap[activeUniKey] = Array.from(currentSet);
    }
    await onPersistConfig(
      { ...config, excludedGlobalRulesByUniversity: prevMap },
      currentSet.has(globalRuleId)
        ? `Ei global rule "${activeUniName}"-er jonno bondho kora hoyeche.`
        : `Ei global rule "${activeUniName}"-e abar chalu kora hoyeche.`
    );
  }

  async function handleConfirmPromote(rule: UniversityOfflineRuleItem) {
    const globalId = `global_from_${rule.id}_${Date.now()}`;
    const newGlobalItem: OfflineRuleConfigItem = {
      id: globalId,
      title: rule.title,
      summary: `${rule.summary} (Promoted from ${rule.universityName})`,
      customPromptRule: rule.customPromptRule,
      enabled: true,
      isBuiltIn: false,
    };
    const nextUniRules = uniRules.map((r) =>
      r.id === rule.id ? { ...r, promotedGlobalRuleId: globalId } : r
    );
    setPromoteCandidate(null);
    await onPersistConfig(
      {
        ...config,
        offlineFormRules: [...config.offlineFormRules, newGlobalItem],
        universityOfflineRules: nextUniRules,
      },
      `"${rule.title}" ekhon sob university-r Global Rules-e add hoyeche!`
    );
  }

  async function handleRestoreBanglishDefaults() {
    // Upgrade built-in global rules to Banglish while keeping custom rules & enabled states
    const existingGlobalById = new Map(config.offlineFormRules.map((r) => [r.id, r]));
    const mergedGlobals: OfflineRuleConfigItem[] = [];
    const seenIds = new Set<string>();
    for (const def of PERMANENT_OFFLINE_AUTOFILL_RULES) {
      const prev = existingGlobalById.get(def.id);
      mergedGlobals.push({
        id: def.id,
        title: def.title,
        summary: def.summary,
        enabled: prev ? prev.enabled : true,
        customPromptRule: prev?.customPromptRule,
        isBuiltIn: true,
      });
      seenIds.add(def.id);
    }
    for (const r of config.offlineFormRules) {
      if (!seenIds.has(r.id)) mergedGlobals.push(r);
    }

    // Add missing built-in university rules while keeping user edits & custom rules
    const existingUniById = new Map(uniRules.map((r) => [r.id, r]));
    const mergedUniRules: UniversityOfflineRuleItem[] = [...uniRules];
    for (const def of DEFAULT_UNIVERSITY_OFFLINE_RULES) {
      if (!existingUniById.has(def.id)) {
        mergedUniRules.push({ ...def });
      }
    }

    setConfirmRestoreDefaults(false);
    await onPersistConfig(
      {
        ...config,
        offlineFormRules: mergedGlobals,
        universityOfflineRules: mergedUniRules,
      },
      'Sob built-in rules Banglish-e update o missing default rules load hoyeche!'
    );
  }

  // --- Backup Export / Import ---
  function handleExportBackup() {
    const payload = {
      exportedAt: new Date().toISOString(),
      version: 1,
      offlineFormRules: config.offlineFormRules,
      universityOfflineRules: uniRules,
      excludedGlobalRulesByUniversity: config.excludedGlobalRulesByUniversity || {},
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const dateStamp = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `offline-form-rules-backup-${dateStamp}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify('Rules JSON backup download hoyeche!', 'success');
  }

  function handleImportFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}'));
        if (!Array.isArray(parsed.offlineFormRules) || !Array.isArray(parsed.universityOfflineRules)) {
          onNotify('Ei backup file-ta valid na. Sothik JSON backup file din.', 'error');
          return;
        }
        await onPersistConfig(
          {
            ...config,
            offlineFormRules: parsed.offlineFormRules,
            universityOfflineRules: parsed.universityOfflineRules,
            excludedGlobalRulesByUniversity:
              parsed.excludedGlobalRulesByUniversity &&
              typeof parsed.excludedGlobalRulesByUniversity === 'object'
                ? parsed.excludedGlobalRulesByUniversity
                : config.excludedGlobalRulesByUniversity || {},
          },
          'JSON backup theke sob rules safely restore hoyeche!'
        );
      } catch {
        onNotify('JSON file pora jayni. Valid backup file select korun.', 'error');
      }
    };
    reader.readAsText(file);
  }

  return (
    <div className="neu-inset mt-5 rounded-2xl border border-[#CBD5E1]/70 p-4 dark:border-white/10">
      {/* Header + Backup Tools */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-bold text-[#1E293B] dark:text-[#FFF0F6]">
            <ShieldCheck className="h-4.5 w-4.5 text-[#2563EB] dark:text-[#FF8EB4]" />
            Sob Form-er Rules Manager (Banglish)
          </h3>
          <p className="mt-0.5 text-[11px] text-[#475569] dark:text-[#E3AFC6]">
            {config.offlineFormRules.length} Global Rules · {uniRules.length} University Rules ·{' '}
            {allUniversities.length} Universities — ekhan theke sohojei edit, add, delete ba global korte parben.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busyKey === 'save-config'}
            onClick={() => setConfirmRestoreDefaults((v) => !v)}
            className="neu-pill inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold text-[#1E293B] transition hover:text-[#2563EB] disabled:opacity-50 dark:text-[#FFF0F6]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Banglish Default Load
          </button>
          <button
            type="button"
            onClick={handleExportBackup}
            className="neu-pill inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold text-[#1E293B] transition hover:text-[#2563EB] dark:text-[#FFF0F6]"
          >
            <Download className="h-3.5 w-3.5" />
            Backup Export
          </button>
          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            className="neu-pill inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold text-[#1E293B] transition hover:text-[#2563EB] dark:text-[#FFF0F6]"
          >
            <Upload className="h-3.5 w-3.5" />
            Backup Import
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleImportFile}
            className="hidden"
          />
        </div>
      </div>

      {/* Inline confirm for loading Banglish defaults */}
      {confirmRestoreDefaults && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-950 dark:border-blue-500/30 dark:bg-blue-950/30 dark:text-blue-100">
          <span>
            Built-in rule gula Banglish-e update hobe ebong missing default university rule load hobe. Apnar nijero banano custom rule delete hobe na.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busyKey === 'save-config'}
              onClick={() => void handleRestoreBanglishDefaults()}
              className="cursor-pointer rounded-lg bg-[#2563EB] px-3 py-1 text-[11px] font-bold text-white hover:bg-[#1d4ed8]"
            >
              Ha, Update Korun
            </button>
            <button
              type="button"
              onClick={() => setConfirmRestoreDefaults(false)}
              className="neu-pill cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-semibold text-[#1E293B] dark:text-[#FFF0F6]"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Sub-Tabs */}
      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setSubTab('university')}
          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
            subTab === 'university'
              ? 'bg-[#2563EB] text-white shadow-[3px_3px_8px_rgba(37,99,235,0.28)] dark:bg-[#FF8EB4] dark:text-[#141414]'
              : 'neu-pill text-[#1E293B] dark:text-[#FFF0F6]'
          }`}
        >
          <Building2 className="h-3.5 w-3.5" />
          University-Wise Rules ({allUniversities.length})
        </button>
        <button
          type="button"
          onClick={() => setSubTab('global')}
          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
            subTab === 'global'
              ? 'bg-[#2563EB] text-white shadow-[3px_3px_8px_rgba(37,99,235,0.28)] dark:bg-[#FF8EB4] dark:text-[#141414]'
              : 'neu-pill text-[#1E293B] dark:text-[#FFF0F6]'
          }`}
        >
          <Globe className="h-3.5 w-3.5" />
          Global Rules — Sob University ({config.offlineFormRules.length})
        </button>
      </div>

      {/* TAB 1: UNIVERSITY-WISE RULES */}
      {subTab === 'university' && (
        <div className="mt-4 grid gap-4 lg:grid-cols-[290px_1fr]">
          {/* University List */}
          <div className="neu-card rounded-xl p-3">
            <div className="relative mb-2.5">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B] dark:text-[#E3AFC6]" />
              <input
                type="text"
                value={uniSearch}
                onChange={(e) => setUniSearch(e.target.value)}
                placeholder="University khujun..."
                className="neu-inset w-full rounded-lg py-1.5 pl-8 pr-2.5 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
              />
            </div>
            <div className="max-h-[430px] space-y-1.5 overflow-y-auto pr-1">
              {filteredUniversities.map((u) => {
                const isSelected = normalizeUniKey(u.universityName) === activeUniKey;
                return (
                  <button
                    key={u.universityName}
                    type="button"
                    onClick={() => {
                      setSelectedUni(u.universityName);
                      setShowAddUniRule(false);
                      setEditingUniRuleId(null);
                      setPromoteCandidate(null);
                    }}
                    className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition ${
                      isSelected
                        ? 'bg-[#2563EB] text-white dark:bg-[#FF8EB4] dark:text-[#141414]'
                        : 'bg-white/60 text-[#1E293B] hover:bg-white dark:bg-white/5 dark:text-[#FFF0F6] dark:hover:bg-white/10'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-[11px] font-bold">{u.universityName}</p>
                      <p
                        className={`text-[10px] ${
                          isSelected ? 'text-white/85 dark:text-[#141414]/75' : 'text-[#64748B] dark:text-[#E3AFC6]'
                        }`}
                      >
                        {u.formCount > 0 ? `${u.formCount} form uploaded` : 'Built-in template'}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                        isSelected
                          ? 'bg-white/25 text-white dark:bg-black/15 dark:text-[#141414]'
                          : 'bg-[#2563EB]/10 text-[#2563EB] dark:bg-[#FF8EB4]/15 dark:text-[#FF8EB4]'
                      }`}
                    >
                      {u.activeCount}/{u.ruleCount}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Selected University Rules Detail */}
          <div className="space-y-4">
            <div className="neu-card rounded-xl p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                    {activeUniName}
                  </h4>
                  <p className="text-[11px] text-[#475569] dark:text-[#E3AFC6]">
                    Ei rule gula sudhu ei university-r form-ei kaj korbe — onno kono university-r sathe clash korbe na.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddUniRule((v) => !v)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[#2563EB] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1d4ed8] dark:bg-[#FF8EB4] dark:text-[#141414]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Notun Rule Add Korun
                </button>
              </div>

              {showAddUniRule && (
                <form
                  onSubmit={handleAddUniRule}
                  className="neu-inset mt-3 space-y-2.5 rounded-xl p-3"
                >
                  <input
                    type="text"
                    required
                    value={newUniRule.title}
                    onChange={(e) => setNewUniRule({ ...newUniRule, title: e.target.value })}
                    placeholder="Rule-er choto nam (Banglish-e likhun, jemon: Awards ghor khali thakbe)"
                    className="neu-inset w-full rounded-lg px-3 py-2 text-xs font-semibold text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                  />
                  <textarea
                    rows={2}
                    value={newUniRule.summary}
                    onChange={(e) => setNewUniRule({ ...newUniRule, summary: e.target.value })}
                    placeholder="Bistarito niyom (kothay ki bosbe ba ki blank thakbe)..."
                    className="neu-inset w-full rounded-lg px-3 py-2 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                  />
                  <input
                    type="text"
                    value={newUniRule.customPromptRule}
                    onChange={(e) =>
                      setNewUniRule({ ...newUniRule, customPromptRule: e.target.value })
                    }
                    placeholder="Optional AI instruction (dorkar na thakle khali rakhun)"
                    className="neu-inset w-full rounded-lg px-3 py-2 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                  />
                  <div className="flex gap-2">
                    <button
                      type="submit"
                      disabled={busyKey === 'save-config'}
                      className="cursor-pointer rounded-lg bg-[#2563EB] px-3.5 py-1.5 text-xs font-bold text-white hover:bg-[#1d4ed8] dark:bg-[#FF8EB4] dark:text-[#141414]"
                    >
                      Save Rule
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowAddUniRule(false)}
                      className="neu-pill cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold text-[#1E293B] dark:text-[#FFF0F6]"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}

              {/* Promote to Global Confirmation + Conflict Warning */}
              {promoteCandidate && (
                <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 dark:border-amber-500/40 dark:bg-amber-950/30 dark:text-amber-100">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                      <div>
                        <p className="font-bold">
                          &ldquo;{promoteCandidate.title}&rdquo; ki sob university-r Global Rules-e pathaben?
                        </p>
                        {promoteConflicts.length > 0 ? (
                          <div className="mt-1 space-y-1 text-[11px]">
                            <p className="font-semibold text-amber-800 dark:text-amber-300">
                              Sabadhan! Eirokom rule aro {promoteConflicts.length}ta university-te ache — clash check korun:
                            </p>
                            <ul className="list-disc pl-4">
                              {promoteConflicts.map((c, idx) => (
                                <li key={`${c.universityName}_${idx}`}>
                                  <strong>{c.universityName}:</strong> {c.title} ({c.reason})
                                </li>
                              ))}
                            </ul>
                          </div>
                        ) : (
                          <p className="mt-1 text-[11px] text-emerald-800 dark:text-emerald-300">
                            Kono direct clash pawa jayni — Global-e pathate safe mone hocche. Pore chaile jekono university-te ei rule alada kore bondho (Exclude) korte parben.
                          </p>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPromoteCandidate(null)}
                      className="cursor-pointer rounded p-0.5 text-amber-700 hover:bg-amber-200/60"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="mt-2.5 flex gap-2">
                    <button
                      type="button"
                      disabled={busyKey === 'save-config'}
                      onClick={() => void handleConfirmPromote(promoteCandidate)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[#2563EB] px-3 py-1 text-[11px] font-bold text-white hover:bg-[#1d4ed8]"
                    >
                      <Check className="h-3.5 w-3.5" />
                      Ha, Global Rule Banao
                    </button>
                    <button
                      type="button"
                      onClick={() => setPromoteCandidate(null)}
                      className="neu-pill cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-semibold text-[#1E293B] dark:text-[#FFF0F6]"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {/* University Rule Cards */}
              {activeUniRules.length === 0 ? (
                <p className="mt-4 rounded-xl border border-dashed border-[#CBD5E1] p-4 text-center text-xs text-[#64748B] dark:border-white/15 dark:text-[#E3AFC6]">
                  Ei university-r jonno ekhono alada rule add kora hoyni. Uporer &ldquo;Notun Rule Add Korun&rdquo; button-e click kore Banglish-e rule likhun.
                </p>
              ) : (
                <div className="mt-3 space-y-2.5">
                  {activeUniRules.map((rule) => {
                    const isEditing = editingUniRuleId === rule.id;
                    const isConfirmDel = confirmDeleteUniRuleId === rule.id;
                    return (
                      <div
                        key={rule.id}
                        className={`rounded-xl border p-3 transition ${
                          rule.enabled
                            ? 'border-[#CBD5E1]/70 bg-white/80 dark:border-white/10 dark:bg-white/5'
                            : 'border-[#CBD5E1]/50 bg-slate-100/70 opacity-70 dark:border-white/5 dark:bg-black/20'
                        }`}
                      >
                        {isEditing ? (
                          <div className="space-y-2">
                            <input
                              type="text"
                              value={editUniDraft.title}
                              onChange={(e) =>
                                setEditUniDraft({ ...editUniDraft, title: e.target.value })
                              }
                              className="neu-inset w-full rounded-lg px-2.5 py-1.5 text-xs font-semibold text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                            />
                            <textarea
                              rows={2}
                              value={editUniDraft.summary}
                              onChange={(e) =>
                                setEditUniDraft({ ...editUniDraft, summary: e.target.value })
                              }
                              className="neu-inset w-full rounded-lg px-2.5 py-1.5 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                            />
                            <input
                              type="text"
                              value={editUniDraft.customPromptRule}
                              onChange={(e) =>
                                setEditUniDraft({
                                  ...editUniDraft,
                                  customPromptRule: e.target.value,
                                })
                              }
                              placeholder="Optional AI instruction..."
                              className="neu-inset w-full rounded-lg px-2.5 py-1.5 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                            />
                            <div className="flex gap-2">
                              <button
                                type="button"
                                onClick={() => void handleSaveUniEdit(rule.id)}
                                className="cursor-pointer rounded-lg bg-[#2563EB] px-3 py-1 text-xs font-bold text-white dark:bg-[#FF8EB4] dark:text-[#141414]"
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingUniRuleId(null)}
                                className="neu-pill cursor-pointer rounded-lg px-2.5 py-1 text-xs text-[#1E293B] dark:text-[#FFF0F6]"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div>
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                                  {rule.title}
                                </p>
                                <p className="mt-1 text-[11px] leading-relaxed text-[#475569] dark:text-[#E3AFC6]">
                                  {rule.summary}
                                </p>
                                {rule.customPromptRule && (
                                  <p className="mt-1 rounded bg-blue-50 px-2 py-0.5 text-[10px] text-blue-900 dark:bg-blue-950/40 dark:text-blue-200">
                                    AI Instruction: {rule.customPromptRule}
                                  </p>
                                )}
                              </div>
                              <label className="flex shrink-0 cursor-pointer items-center gap-1 text-[10px] font-bold text-[#475569] dark:text-[#E3AFC6]">
                                <input
                                  type="checkbox"
                                  checked={rule.enabled}
                                  onChange={() => void handleToggleUniRule(rule.id)}
                                  className="h-4 w-4 accent-[#2563EB]"
                                />
                                {rule.enabled ? 'ON' : 'OFF'}
                              </label>
                            </div>

                            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-[#CBD5E1]/60 pt-2 text-[11px] dark:border-white/10">
                              <span className="font-medium text-[#2563EB] dark:text-[#F5EE9D]">
                                {rule.promotedGlobalRuleId
                                  ? 'Promoted to Global'
                                  : rule.isBuiltIn
                                  ? 'Built-in Form Rule'
                                  : 'Custom Form Rule'}
                              </span>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setPromoteCandidate(rule)}
                                  className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-500/30 dark:bg-emerald-950/40 dark:text-emerald-300"
                                >
                                  <ArrowUpRight className="h-3 w-3" />
                                  Global-e Pathan
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingUniRuleId(rule.id);
                                    setEditUniDraft({
                                      title: rule.title,
                                      summary: rule.summary,
                                      customPromptRule: rule.customPromptRule || '',
                                    });
                                  }}
                                  className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-[#CBD5E1] px-2 py-0.5 text-[10px] font-semibold text-[#1E293B] hover:bg-slate-100 dark:border-white/15 dark:text-[#FFF0F6] dark:hover:bg-white/10"
                                >
                                  <Pencil className="h-3 w-3" />
                                  Edit
                                </button>
                                {isConfirmDel ? (
                                  <span className="inline-flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() => void handleDeleteUniRule(rule.id)}
                                      className="cursor-pointer rounded bg-red-600 px-2 py-0.5 text-[10px] font-bold text-white"
                                    >
                                      Confirm Delete
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteUniRuleId(null)}
                                      className="cursor-pointer rounded border border-[#CBD5E1] px-1.5 py-0.5 text-[10px]"
                                    >
                                      No
                                    </button>
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteUniRuleId(rule.id)}
                                    className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-red-200 px-2 py-0.5 text-[10px] font-semibold text-red-600 hover:bg-red-50 dark:border-red-500/30 dark:text-red-300 dark:hover:bg-red-950/30"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                    Delete
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Global Rules Applied / Excluded for this University */}
            <div className="neu-card rounded-xl p-4">
              <h4 className="text-xs font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                Ei University-te Chola Global Rules ({config.offlineFormRules.length})
              </h4>
              <p className="mt-0.5 text-[11px] text-[#475569] dark:text-[#E3AFC6]">
                Kono Global rule sudhu <strong>{activeUniName}</strong>-r jonno bondho (Exclude) korte chaile pashe click korun — baki sob university-te chalu thakbe.
              </p>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {config.offlineFormRules.map((g) => {
                  const isExcluded = excludedIdsForActiveUni.has(g.id);
                  return (
                    <div
                      key={g.id}
                      className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-[11px] ${
                        !g.enabled || isExcluded
                          ? 'border-slate-200 bg-slate-100/70 opacity-65 dark:border-white/10 dark:bg-black/20'
                          : 'border-emerald-200/80 bg-emerald-50/40 dark:border-emerald-500/20 dark:bg-emerald-950/20'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-[#1E293B] dark:text-[#FFF0F6]">
                          {g.title}
                        </p>
                        <p className="truncate text-[10px] text-[#64748B] dark:text-[#E3AFC6]">
                          {!g.enabled
                            ? 'Global-e OFF ache'
                            : isExcluded
                            ? 'Ei form-e Exclude kora'
                            : 'Active ache'}
                        </p>
                      </div>
                      {g.enabled && (
                        <button
                          type="button"
                          onClick={() => void handleToggleExcludeGlobal(g.id)}
                          className={`shrink-0 cursor-pointer rounded-md px-2 py-1 text-[10px] font-bold transition ${
                            isExcluded
                              ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                              : 'border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 dark:border-amber-500/30 dark:bg-amber-950/40 dark:text-amber-200'
                          }`}
                        >
                          {isExcluded ? 'Chalu Korun' : 'Ei Form-e Bondho'}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: GLOBAL RULES (ALL UNIVERSITIES) */}
      {subTab === 'global' && (
        <div className="mt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] text-[#475569] dark:text-[#E3AFC6]">
              Ei rules gula prottekta university-r form-ei kaj kore (jodi kono university-te alada kore Exclude kora na thake).
            </p>
            <button
              type="button"
              onClick={() => setShowAddGlobal((v) => !v)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[#2563EB] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1d4ed8] dark:bg-[#FF8EB4] dark:text-[#141414]"
            >
              <Plus className="h-3.5 w-3.5" />
              Notun Global Rule
            </button>
          </div>

          {showAddGlobal && (
            <form
              onSubmit={handleAddGlobal}
              className="neu-card mt-3 space-y-2.5 rounded-xl p-4"
            >
              <input
                type="text"
                required
                value={newGlobal.title}
                onChange={(e) => setNewGlobal({ ...newGlobal, title: e.target.value })}
                placeholder="Rule-er nam (jemon: Sob passport number capital letter hobe)"
                className="neu-inset w-full rounded-lg px-3 py-2 text-xs font-semibold text-[#1E293B] outline-none dark:text-[#FFF0F6]"
              />
              <input
                type="text"
                value={newGlobal.summary}
                onChange={(e) => setNewGlobal({ ...newGlobal, summary: e.target.value })}
                placeholder="Banglish-e choto biboron..."
                className="neu-inset w-full rounded-lg px-3 py-2 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
              />
              <textarea
                rows={2}
                value={newGlobal.customPromptRule}
                onChange={(e) =>
                  setNewGlobal({ ...newGlobal, customPromptRule: e.target.value })
                }
                placeholder="Optional AI prompt rule instruction..."
                className="neu-inset w-full rounded-lg px-3 py-2 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
              />
              <div className="flex gap-2">
                <button
                  type="submit"
                  className="cursor-pointer rounded-lg bg-[#2563EB] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#1d4ed8] dark:bg-[#FF8EB4] dark:text-[#141414]"
                >
                  Save Global Rule
                </button>
                <button
                  type="button"
                  onClick={() => setShowAddGlobal(false)}
                  className="neu-pill cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold text-[#1E293B] dark:text-[#FFF0F6]"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {config.offlineFormRules.map((rule) => {
              const isEditing = editingGlobalId === rule.id;
              const isConfirmDel = confirmDeleteGlobalId === rule.id;
              return (
                <div
                  key={rule.id}
                  className={`rounded-xl p-3.5 transition ${
                    rule.enabled ? 'neu-card' : 'neu-inset opacity-70'
                  }`}
                >
                  {isEditing ? (
                    <div className="space-y-2">
                      <input
                        type="text"
                        value={editGlobalDraft.title}
                        onChange={(e) =>
                          setEditGlobalDraft({ ...editGlobalDraft, title: e.target.value })
                        }
                        className="neu-inset w-full rounded px-2.5 py-1.5 text-xs font-semibold text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                      />
                      <textarea
                        rows={2}
                        value={editGlobalDraft.summary}
                        onChange={(e) =>
                          setEditGlobalDraft({ ...editGlobalDraft, summary: e.target.value })
                        }
                        className="neu-inset w-full rounded px-2.5 py-1.5 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                      />
                      <input
                        type="text"
                        value={editGlobalDraft.customPromptRule}
                        onChange={(e) =>
                          setEditGlobalDraft({
                            ...editGlobalDraft,
                            customPromptRule: e.target.value,
                          })
                        }
                        placeholder="Optional AI instruction..."
                        className="neu-inset w-full rounded px-2.5 py-1.5 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => void handleSaveGlobalEdit(rule.id)}
                          className="cursor-pointer rounded bg-[#2563EB] px-3 py-1 text-xs font-semibold text-white dark:bg-[#FF8EB4] dark:text-[#141414]"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingGlobalId(null)}
                          className="neu-pill cursor-pointer rounded px-2.5 py-1 text-xs text-[#1E293B] dark:text-[#FFF0F6]"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex h-full flex-col justify-between gap-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-xs font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                            {rule.title}
                          </p>
                          <p className="mt-1 text-[11px] leading-relaxed text-[#475569] dark:text-[#E3AFC6]">
                            {rule.summary}
                          </p>
                          {rule.customPromptRule && (
                            <p className="mt-1 rounded bg-blue-50 px-2 py-0.5 text-[10px] text-blue-900 dark:bg-blue-950/40 dark:text-blue-200">
                              AI Instruction: {rule.customPromptRule}
                            </p>
                          )}
                        </div>
                        <input
                          type="checkbox"
                          checked={rule.enabled}
                          onChange={() => void handleToggleGlobal(rule.id)}
                          title={rule.enabled ? 'Disable rule' : 'Enable rule'}
                          className="mt-0.5 h-4 w-4 shrink-0 accent-[#2563EB]"
                        />
                      </div>

                      <div className="flex items-center justify-between gap-2 border-t border-[#CBD5E1]/70 pt-2 text-[11px] dark:border-white/10">
                        <span className="font-medium text-[#2563EB] dark:text-[#F5EE9D]">
                          {rule.isBuiltIn ? 'Core Built-in Rule' : 'Custom Global Rule'}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingGlobalId(rule.id);
                              setEditGlobalDraft({
                                title: rule.title,
                                summary: rule.summary,
                                customPromptRule: rule.customPromptRule || '',
                              });
                            }}
                            className="inline-flex cursor-pointer items-center gap-1 rounded border border-[#CBD5E1] px-2 py-0.5 text-[10px] font-semibold text-[#1E293B] hover:bg-slate-100 dark:border-white/15 dark:text-[#FFF0F6] dark:hover:bg-white/10"
                          >
                            <Pencil className="h-3 w-3" />
                            Edit
                          </button>
                          {isConfirmDel ? (
                            <span className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => void handleDeleteGlobal(rule.id)}
                                className="cursor-pointer rounded bg-red-600 px-2 py-0.5 text-[10px] font-bold text-white"
                              >
                                Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteGlobalId(null)}
                                className="cursor-pointer rounded border border-[#CBD5E1] px-1.5 py-0.5 text-[10px]"
                              >
                                No
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteGlobalId(rule.id)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded border border-red-200 px-2 py-0.5 text-[10px] font-semibold text-red-600 hover:bg-red-50 dark:border-red-500/30 dark:text-red-300"
                            >
                              <Trash2 className="h-3 w-3" />
                              Delete
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
