import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Loader2,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../lib/authContext';
import {
  OFFLINE_FORM_FIELD_OPTIONS,
  PERMANENT_OFFLINE_AUTOFILL_RULES,
  type CrmControlConfig,
  type DeepAnalyzedSlotItem,
  type OfflineFormDeepAnalysisResult,
  type OfflineFormTemplate,
  type SuggestedUniversityRuleDraft,
} from '../types/crm';

interface OfflineFormReviewModalProps {
  formId: number;
  formTitle?: string;
  universityName?: string;
  globalRules?: Array<{ id: string; title: string }>;
  isAdmin: boolean;
  onClose: () => void;
  onApproved: (params: {
    form?: OfflineFormTemplate | null;
    addedRulesCount: number;
    config?: CrmControlConfig;
  }) => void;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

const BADGE_LABEL: Record<DeepAnalyzedSlotItem['highlightBadge'], string> = {
  yellow_highlight: 'Yellow Highlight',
  sample_replace: 'Sample Replace',
  photo: 'Photo Box',
  blank: 'Underline Blank',
  ai_detected: 'Auto Detected',
};

const BADGE_CLASS: Record<DeepAnalyzedSlotItem['highlightBadge'], string> = {
  yellow_highlight:
    'bg-amber-100 text-amber-800 border-amber-300/70 dark:bg-amber-500/20 dark:text-amber-200 dark:border-amber-400/30',
  sample_replace:
    'bg-blue-100 text-blue-800 border-blue-300/70 dark:bg-blue-500/20 dark:text-blue-200 dark:border-blue-400/30',
  photo:
    'bg-purple-100 text-purple-800 border-purple-300/70 dark:bg-purple-500/20 dark:text-purple-200 dark:border-purple-400/30',
  blank:
    'bg-slate-100 text-slate-700 border-slate-300/70 dark:bg-white/10 dark:text-slate-200 dark:border-white/15',
  ai_detected:
    'bg-emerald-100 text-emerald-800 border-emerald-300/70 dark:bg-emerald-500/20 dark:text-emerald-200 dark:border-emerald-400/30',
};

export function OfflineFormReviewModal({
  formId,
  formTitle,
  universityName,
  globalRules,
  isAdmin,
  onClose,
  onApproved,
  onNotify,
}: OfflineFormReviewModalProps) {
  const { apiFetch } = useAuth();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<OfflineFormDeepAnalysisResult | null>(null);
  const [items, setItems] = useState<DeepAnalyzedSlotItem[]>([]);
  const [draftRules, setDraftRules] = useState<SuggestedUniversityRuleDraft[]>([]);
  const [newRuleTitle, setNewRuleTitle] = useState('');
  const [newRuleSummary, setNewRuleSummary] = useState('');
  const [showAddDraft, setShowAddDraft] = useState(false);

  const globalRuleMap = useMemo(() => {
    const map = new Map<string, string>();
    const source =
      globalRules && globalRules.length > 0
        ? globalRules
        : PERMANENT_OFFLINE_AUTOFILL_RULES;
    for (const r of source) {
      map.set(r.id, r.title);
    }
    return map;
  }, [globalRules]);

  useEffect(() => {
    let active = true;
    async function run() {
      setLoading(true);
      setError(null);
      try {
        const res = await apiFetch<{ analysis: OfflineFormDeepAnalysisResult }>(
          `/api/offline-forms/${formId}/deep-analyze`,
          { method: 'POST' }
        );
        if (!active) return;
        setAnalysis(res.analysis);
        setItems(res.analysis.items || []);
        setDraftRules(res.analysis.suggestedRules || []);
      } catch (err) {
        if (!active) return;
        setError(
          err instanceof Error
            ? err.message
            : 'Form deep analysis kora jayni. Abar try korun.'
        );
      } finally {
        if (active) setLoading(false);
      }
    }
    void run();
    return () => {
      active = false;
    };
  }, [formId, apiFetch]);

  const includedCount = items.filter((it) => it.include).length;
  const selectedRulesCount = draftRules.filter((r) => r.selected).length;

  function handleAddQuickDraftRule() {
    if (!newRuleTitle.trim() || !newRuleSummary.trim()) {
      onNotify('Rule title ebong Banglish description duitai din.', 'error');
      return;
    }
    setDraftRules((prev) => [
      ...prev,
      {
        id: `manual_draft_${Date.now()}`,
        title: newRuleTitle.trim(),
        summary: newRuleSummary.trim(),
        customPromptRule: newRuleSummary.trim(),
        reasonBanglish: 'Apni nije add korechen.',
        selected: true,
      },
    ]);
    setNewRuleTitle('');
    setNewRuleSummary('');
    setShowAddDraft(false);
  }

  async function handleApprove() {
    if (!isAdmin) {
      onNotify('Shudhu Admin ei review approve o save korte parben.', 'error');
      return;
    }
    setSaving(true);
    try {
      const approvedSlots = items
        .filter((it) => it.include)
        .map((it) => it.slot);

      const approvedRules = draftRules
        .filter((r) => r.selected && r.title.trim() && r.summary.trim())
        .map((r) => ({
          title: r.title.trim(),
          summary: r.summary.trim(),
          customPromptRule: r.customPromptRule?.trim() || undefined,
        }));

      const res = await apiFetch<{
        ok: boolean;
        form?: OfflineFormTemplate | null;
        addedRulesCount: number;
        config?: CrmControlConfig;
      }>(`/api/offline-forms/${formId}/approve-analysis`, {
        method: 'POST',
        body: JSON.stringify({
          slots: approvedSlots,
          approvedRules,
        }),
      });

      if (res.config) {
        window.dispatchEvent(
          new CustomEvent('crm-config-updated', { detail: res.config })
        );
      }

      onApproved({
        form: res.form,
        addedRulesCount: res.addedRulesCount || 0,
        config: res.config,
      });

      onNotify(
        res.addedRulesCount > 0
          ? `Approved! ${approvedSlots.length}ta field ebong ${res.addedRulesCount}ta notun Banglish rule ei university-te save hoyeche.`
          : `Approved! ${approvedSlots.length}ta highlighted field ei form-e save hoyeche.`,
        'success'
      );
      onClose();
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Approve save korte somossa hoyeche.',
        'error'
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/60 p-3 backdrop-blur-xs sm:p-5">
      <div className="neu-card flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-white/70 bg-[#F8FAFC] shadow-2xl dark:border-white/10 dark:bg-[#19161D]">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#CBD5E1]/70 px-5 py-4 dark:border-white/10">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[#2563EB]/10 text-[#2563EB] dark:bg-[#FF8EB4]/15 dark:text-[#FF8EB4]">
                <Sparkles className="h-4 w-4" />
              </span>
              <h2 className="font-serif-display text-base font-bold text-[#1E293B] sm:text-lg dark:text-[#FFF0F6]">
                Deep Form Analysis &amp; Banglish Rule Review
              </h2>
              {analysis && (
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                    analysis.analysisMode === 'ai'
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-400/30 dark:bg-emerald-500/15 dark:text-emerald-300'
                      : 'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-400/30 dark:bg-amber-500/15 dark:text-amber-300'
                  }`}
                >
                  {analysis.analysisMode === 'ai' ? 'AI Analysis' : 'Smart Local Analysis'}
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-[#475569] dark:text-[#E3AFC6]">
              <strong>{analysis?.universityName || universityName || 'University'}</strong> —{' '}
              {analysis?.formTitle || formTitle || `Form #${formId}`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close review modal"
            className="neu-pill cursor-pointer rounded-xl p-2 text-[#475569] hover:text-red-600 dark:text-[#E3AFC6]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {loading ? (
            <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
              <Loader2 className="h-8 w-8 animate-spin text-[#2563EB] dark:text-[#FF8EB4]" />
              <p className="text-sm font-semibold text-[#1E293B] dark:text-[#FFF0F6]">
                Form-er shob highlighted jaiga o header analysis hocche...
              </p>
              <p className="text-xs text-[#64748B] dark:text-[#E3AFC6]">
                Koyek second wait korun—ki info, kon format, ebong kon notun rule lagte pare seta Banglish-e toiri hocche.
              </p>
            </div>
          ) : error ? (
            <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-700 dark:border-red-500/30 dark:bg-red-950/30 dark:text-red-300">
              <p className="font-bold">Analysis somossa:</p>
              <p className="mt-1">{error}</p>
            </div>
          ) : (
            analysis && (
              <>
                {/* Banglish Summary Banner */}
                <div className="rounded-xl border border-[#2563EB]/20 bg-[#2563EB]/5 p-3.5 dark:border-[#FF8EB4]/25 dark:bg-[#FF8EB4]/10">
                  <p className="text-xs font-semibold leading-relaxed text-[#1E293B] dark:text-[#FFF0F6]">
                    {analysis.summaryBanglish}
                  </p>
                  {analysis.aiNotice && (
                    <p className="mt-1.5 flex items-center gap-1.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      {analysis.aiNotice}
                    </p>
                  )}
                </div>

                {/* Matched Global Rules */}
                {analysis.matchedGlobalRuleIds.length > 0 && (
                  <div className="neu-inset rounded-xl p-3.5">
                    <p className="flex items-center gap-1.5 text-xs font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                      <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                      Ager Global Rules jeigula ei form-e auto milche ({analysis.matchedGlobalRuleIds.length})
                    </p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {analysis.matchedGlobalRuleIds.map((rid) => (
                        <span
                          key={rid}
                          className="inline-flex items-center gap-1 rounded-full border border-emerald-300/70 bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-800 dark:border-emerald-400/25 dark:bg-emerald-500/15 dark:text-emerald-200"
                        >
                          <Check className="h-3 w-3" />
                          {globalRuleMap.get(rid) || rid}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Highlighted Spots Review Table */}
                <div className="neu-inset overflow-hidden rounded-xl border border-[#CBD5E1]/70 dark:border-white/10">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#CBD5E1]/70 px-4 py-2.5 dark:border-white/10">
                    <p className="text-xs font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                      Highlighted / Fillable Jaiga ({includedCount}/{items.length} active)
                    </p>
                    <p className="text-[11px] text-[#64748B] dark:text-[#E3AFC6]">
                      Kono jaigay bhul mapping dekhle dropdown theke thik kore din.
                    </p>
                  </div>
                  {items.length === 0 ? (
                    <div className="p-6 text-center text-xs text-[#64748B] dark:text-[#E3AFC6]">
                      Ei form-e ekhono kono yellow highlight ba fillable box pawa jayni. Form-ta highlight kore abar upload korun.
                    </div>
                  ) : (
                    <div className="max-h-[300px] overflow-auto">
                      <table className="w-full min-w-[680px] text-left text-xs">
                        <thead className="sticky top-0 bg-slate-100 text-[10px] uppercase tracking-wider text-[#475569] dark:bg-[#231F28] dark:text-[#E3AFC6]">
                          <tr>
                            <th className="w-10 px-3 py-2 text-center">Use</th>
                            <th className="px-3 py-2">Header / Jaiga (Banglish)</th>
                            <th className="px-3 py-2">Student Info Bosbe</th>
                            <th className="px-3 py-2">Format / Type</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#CBD5E1]/50 dark:divide-white/10">
                          {items.map((it, idx) => (
                            <tr
                              key={it.slot.id || idx}
                              className={it.include ? '' : 'opacity-50'}
                            >
                              <td className="px-3 py-2 text-center align-top">
                                <input
                                  type="checkbox"
                                  checked={it.include}
                                  disabled={it.isProtectedIdentity}
                                  title={
                                    it.isProtectedIdentity
                                      ? 'Student passport/name safety lock — bandho kora jabena'
                                      : 'Include or skip this spot'
                                  }
                                  onChange={(e) =>
                                    setItems((prev) =>
                                      prev.map((row, i) =>
                                        i === idx
                                          ? { ...row, include: e.target.checked }
                                          : row
                                      )
                                    )
                                  }
                                  className="mt-1 h-4 w-4 accent-[#2563EB]"
                                />
                              </td>
                              <td className="px-3 py-2 align-top">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                                    {it.banglishHeader}
                                  </span>
                                  {it.isProtectedIdentity && (
                                    <span className="inline-flex items-center gap-0.5 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200">
                                      <ShieldCheck className="h-2.5 w-2.5" />
                                      Locked
                                    </span>
                                  )}
                                </div>
                                <p className="mt-0.5 text-[11px] text-[#64748B] dark:text-[#E3AFC6]">
                                  {it.banglishNote}
                                </p>
                                {it.slot.detectedLabel &&
                                  it.slot.detectedLabel !== it.banglishHeader && (
                                    <p className="mt-0.5 text-[10px] text-slate-400">
                                      Form label: {it.slot.detectedLabel}
                                    </p>
                                  )}
                              </td>
                              <td className="px-3 py-2 align-top">
                                <select
                                  value={it.slot.mappedFieldKey}
                                  disabled={it.isProtectedIdentity}
                                  onChange={(e) => {
                                    const nextKey = e.target.value;
                                    setItems((prev) =>
                                      prev.map((row, i) =>
                                        i === idx
                                          ? {
                                              ...row,
                                              slot: {
                                                ...row.slot,
                                                mappedFieldKey: nextKey,
                                              },
                                            }
                                          : row
                                      )
                                    );
                                  }}
                                  className="neu-inset w-full rounded-lg px-2 py-1.5 text-[11px] font-semibold text-[#1E293B] outline-none disabled:opacity-75 dark:bg-[#141118] dark:text-[#FFF0F6]"
                                >
                                  {OFFLINE_FORM_FIELD_OPTIONS.map((opt) => (
                                    <option key={opt.key} value={opt.key}>
                                      {opt.label}
                                    </option>
                                  ))}
                                </select>
                              </td>
                              <td className="px-3 py-2 align-top">
                                <span
                                  className={`inline-block rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                                    BADGE_CLASS[it.highlightBadge]
                                  }`}
                                >
                                  {BADGE_LABEL[it.highlightBadge]}
                                </span>
                                <p className="mt-1 text-[10px] font-medium text-[#475569] dark:text-[#E3AFC6]">
                                  {it.formatLabel}
                                </p>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Suggested Banglish University Rules */}
                <div className="neu-inset rounded-xl border border-[#CBD5E1]/70 p-4 dark:border-white/10">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="flex items-center gap-1.5 text-xs font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                        <CheckCircle2 className="h-4 w-4 text-[#2563EB] dark:text-[#FF8EB4]" />
                        Notun University Rules Suggestion (Draft — shudhu {analysis.universityName}-te save hobe)
                      </p>
                      <p className="mt-0.5 text-[11px] text-[#64748B] dark:text-[#E3AFC6]">
                        Apnar approve chara kono rule save hobena. Edit kore ba tick tule nijer moto select korun.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowAddDraft((v) => !v)}
                      className="neu-pill inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold text-[#1E293B] hover:text-[#2563EB] dark:text-[#FFF0F6]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Notun Rule Add
                    </button>
                  </div>

                  {showAddDraft && (
                    <div className="mt-3 space-y-2 rounded-xl border border-[#CBD5E1]/60 bg-white/70 p-3 dark:border-white/10 dark:bg-white/5">
                      <input
                        type="text"
                        value={newRuleTitle}
                        onChange={(e) => setNewRuleTitle(e.target.value)}
                        placeholder="Rule Title (Banglish-e, jemon: Email sobsomoy lowercase)"
                        className="neu-inset w-full rounded-lg px-3 py-1.5 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                      />
                      <textarea
                        rows={2}
                        value={newRuleSummary}
                        onChange={(e) => setNewRuleSummary(e.target.value)}
                        placeholder="Kivabe fill hobe likhun..."
                        className="neu-inset w-full rounded-lg px-3 py-1.5 text-xs text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={handleAddQuickDraftRule}
                          className="cursor-pointer rounded-lg bg-[#2563EB] px-3 py-1 text-xs font-semibold text-white dark:bg-[#FF8EB4] dark:text-[#141414]"
                        >
                          Draft-e Jukto Korun
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowAddDraft(false)}
                          className="neu-pill cursor-pointer rounded-lg px-3 py-1 text-xs text-[#475569] dark:text-[#E3AFC6]"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}

                  {draftRules.length === 0 ? (
                    <p className="mt-3 text-xs text-[#64748B] dark:text-[#E3AFC6]">
                      Ei form-er jonno kono extra notun rule dorkar nai—ager Global o University rules-e cover hoye geche!
                    </p>
                  ) : (
                    <div className="mt-3 space-y-2.5">
                      {draftRules.map((rule, idx) => (
                        <div
                          key={rule.id}
                          className={`rounded-xl border p-3 transition ${
                            rule.selected
                              ? 'border-[#2563EB]/30 bg-white/85 dark:border-[#FF8EB4]/30 dark:bg-white/5'
                              : 'border-[#CBD5E1]/50 bg-white/40 opacity-60 dark:border-white/10 dark:bg-transparent'
                          }`}
                        >
                          <div className="flex items-start gap-2.5">
                            <input
                              type="checkbox"
                              checked={rule.selected}
                              onChange={(e) =>
                                setDraftRules((prev) =>
                                  prev.map((r, i) =>
                                    i === idx ? { ...r, selected: e.target.checked } : r
                                  )
                                )
                              }
                              className="mt-1 h-4 w-4 shrink-0 accent-[#2563EB]"
                            />
                            <div className="min-w-0 flex-1 space-y-1.5">
                              <input
                                type="text"
                                value={rule.title}
                                onChange={(e) =>
                                  setDraftRules((prev) =>
                                    prev.map((r, i) =>
                                      i === idx ? { ...r, title: e.target.value } : r
                                    )
                                  )
                                }
                                className="neu-inset w-full rounded-lg px-2.5 py-1 text-xs font-bold text-[#1E293B] outline-none dark:text-[#FFF0F6]"
                              />
                              <textarea
                                rows={2}
                                value={rule.summary}
                                onChange={(e) =>
                                  setDraftRules((prev) =>
                                    prev.map((r, i) =>
                                      i === idx ? { ...r, summary: e.target.value } : r
                                    )
                                  )
                                }
                                className="neu-inset w-full rounded-lg px-2.5 py-1 text-[11px] text-[#475569] outline-none dark:text-[#E3AFC6]"
                              />
                              <p className="text-[10px] font-medium text-[#2563EB] dark:text-[#F5EE9D]">
                                Keno suggest kora holo: {rule.reasonBanglish}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                setDraftRules((prev) => prev.filter((_, i) => i !== idx))
                              }
                              aria-label="Remove draft rule"
                              className="cursor-pointer rounded p-1 text-slate-400 hover:text-red-500"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#CBD5E1]/70 px-5 py-3.5 dark:border-white/10">
          <p className="text-[11px] text-[#64748B] dark:text-[#E3AFC6]">
            {loading
              ? 'Wait korun...'
              : `${includedCount}ta field ebong ${selectedRulesCount}ta notun rule save hobe.`}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="neu-pill cursor-pointer rounded-xl px-4 py-2 text-xs font-semibold text-[#475569] dark:text-[#E3AFC6]"
            >
              Pore Korbo
            </button>
            {isAdmin && (
              <button
                type="button"
                disabled={loading || saving || Boolean(error)}
                onClick={() => void handleApprove()}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[#2563EB] px-4 py-2 text-xs font-bold text-white shadow transition hover:bg-[#1d4ed8] disabled:opacity-50 dark:bg-[#FF8EB4] dark:text-[#141414]"
              >
                {saving ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Check className="h-3.5 w-3.5" />
                )}
                Approve &amp; Save
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
