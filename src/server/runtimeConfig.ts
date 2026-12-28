import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { crmSettings } from '../db/schema.ts';
import {
  DEFAULT_CRM_CONTROL_CONFIG,
  DEFAULT_REFEREE_PROFILE,
  type CrmControlConfig,
  type OfflineRuleConfigItem,
  type UniversityOfflineRuleItem,
} from '../types/crm.ts';

const GLOBAL_CONFIG_KEY = 'global_config';

let cachedConfig: CrmControlConfig = cloneDefaultConfig();

function cloneDefaultConfig(): CrmControlConfig {
  return {
    agencyName: DEFAULT_CRM_CONTROL_CONFIG.agencyName,
    agencySubtitle: DEFAULT_CRM_CONTROL_CONFIG.agencySubtitle,
    heroTheme: DEFAULT_CRM_CONTROL_CONFIG.heroTheme,
    heroBloodDripEnabled: Boolean(DEFAULT_CRM_CONTROL_CONFIG.heroBloodDripEnabled),
    heroClickRippleEnabled: Boolean(DEFAULT_CRM_CONTROL_CONFIG.heroClickRippleEnabled),
    heroHighlightScrollEnabled: Boolean(DEFAULT_CRM_CONTROL_CONFIG.heroHighlightScrollEnabled),
    scanAnimationMode: DEFAULT_CRM_CONTROL_CONFIG.scanAnimationMode,
    heroFlagCountries: [...DEFAULT_CRM_CONTROL_CONFIG.heroFlagCountries],
    referee: { ...DEFAULT_REFEREE_PROFILE },
    aiEngine: { ...DEFAULT_CRM_CONTROL_CONFIG.aiEngine },
    compliance: { ...DEFAULT_CRM_CONTROL_CONFIG.compliance },
    offlineFormRules: DEFAULT_CRM_CONTROL_CONFIG.offlineFormRules.map((r) => ({ ...r })),
    universityOfflineRules: (DEFAULT_CRM_CONTROL_CONFIG.universityOfflineRules || []).map((r) => ({ ...r })),
    excludedGlobalRulesByUniversity: {},
    enableOfflineSignaturePad: Boolean(DEFAULT_CRM_CONTROL_CONFIG.enableOfflineSignaturePad),
    offlineFormRatings: { ...(DEFAULT_CRM_CONTROL_CONFIG.offlineFormRatings || {}) },
  };
}

export function mergeControlConfig(partial: Partial<CrmControlConfig> | null | undefined): CrmControlConfig {
  const base = cloneDefaultConfig();
  if (!partial || typeof partial !== 'object') return base;

  const agencyName =
    typeof partial.agencyName === 'string' && partial.agencyName.trim()
      ? partial.agencyName.trim()
      : base.agencyName;
  const agencySubtitle =
    typeof partial.agencySubtitle === 'string' && partial.agencySubtitle.trim()
      ? partial.agencySubtitle.trim()
      : base.agencySubtitle;
  const heroTheme =
    partial.heroTheme === 'neon_globe' ||
    partial.heroTheme === 'blood_drop' ||
    partial.heroTheme === 'flag_balls' ||
    partial.heroTheme === 'china_admission'
      ? partial.heroTheme
      : base.heroTheme;
  const scanAnimationMode =
    partial.scanAnimationMode === 'agent_pipeline' ||
    partial.scanAnimationMode === 'shredder' ||
    partial.scanAnimationMode === 'both'
      ? partial.scanAnimationMode
      : base.scanAnimationMode;
  const heroFlagCountries =
    Array.isArray(partial.heroFlagCountries) && partial.heroFlagCountries.length > 0
      ? Array.from(
          new Set(
            partial.heroFlagCountries
              .map((c) => String(c || '').trim().toUpperCase())
              .filter(Boolean)
          )
        ).slice(0, 32)
      : base.heroFlagCountries;

  const ref: Partial<CrmControlConfig['referee']> =
    partial.referee && typeof partial.referee === 'object' ? partial.referee : {};
  const referee = {
    name: typeof ref.name === 'string' && ref.name.trim() ? ref.name.trim() : base.referee.name,
    institution:
      typeof ref.institution === 'string' && ref.institution.trim()
        ? ref.institution.trim()
        : base.referee.institution,
    title: typeof ref.title === 'string' && ref.title.trim() ? ref.title.trim() : base.referee.title,
    phone: typeof ref.phone === 'string' && ref.phone.trim() ? ref.phone.trim() : base.referee.phone,
    email: typeof ref.email === 'string' && ref.email.trim() ? ref.email.trim() : base.referee.email,
    address:
      typeof ref.address === 'string' && ref.address.trim() ? ref.address.trim() : base.referee.address,
  };

  const ai: Partial<CrmControlConfig['aiEngine']> =
    partial.aiEngine && typeof partial.aiEngine === 'object' ? partial.aiEngine : {};
  const provider = ai.provider === 'openai' ? ('openai' as const) : ('gemini' as const);
  const normalizeGeminiModel = (rawModel: string | undefined, fallbackVal: string): string => {
    const trimmed = typeof rawModel === 'string' ? rawModel.trim() : '';
    if (!trimmed) return fallbackVal;
    if (provider !== 'gemini') return trimmed;
    const lower = trimmed.toLowerCase();
    if (lower === 'gemini-3.1-flash-lite') return 'gemini-3.5-flash-lite';
    if (lower === 'gemini-2.5-flash' || lower === 'gemini-2.0-flash' || lower === 'gemini-1.5-flash') {
      return 'gemini-4-hydrogen';
    }
    if (
      lower === 'gemini-3.1-pro' ||
      lower === 'gemini-2.5-pro' ||
      lower === 'gemini-2.0-pro' ||
      lower === 'gemini-1.5-pro' ||
      lower === 'gemini-pro'
    ) {
      return 'gemini-4-neon';
    }
    return trimmed;
  };
  const aiEngine = {
    provider,
    primaryModel: normalizeGeminiModel(ai.primaryModel, base.aiEngine.primaryModel),
    fallbackModel: normalizeGeminiModel(ai.fallbackModel, base.aiEngine.fallbackModel),
    maxConcurrency:
      typeof ai.maxConcurrency === 'number' && Number.isFinite(ai.maxConcurrency)
        ? Math.min(20, Math.max(1, Math.round(ai.maxConcurrency)))
        : base.aiEngine.maxConcurrency,
    fastLiteClassification:
      typeof ai.fastLiteClassification === 'boolean'
        ? ai.fastLiteClassification
        : base.aiEngine.fastLiteClassification,
    hybridMultiEngine:
      typeof ai.hybridMultiEngine === 'boolean'
        ? ai.hybridMultiEngine
        : base.aiEngine.hybridMultiEngine,
    autoPhotoWhiteBg:
      typeof ai.autoPhotoWhiteBg === 'boolean'
        ? ai.autoPhotoWhiteBg
        : base.aiEngine.autoPhotoWhiteBg,
    keepPhotoOnlyAfterSave:
      typeof ai.keepPhotoOnlyAfterSave === 'boolean'
        ? ai.keepPhotoOnlyAfterSave
        : base.aiEngine.keepPhotoOnlyAfterSave,
  };

  const comp: Partial<CrmControlConfig['compliance']> =
    partial.compliance && typeof partial.compliance === 'object' ? partial.compliance : {};
  const clampMonths = (val: unknown, min: number, max: number, def: number) =>
    typeof val === 'number' && Number.isFinite(val) ? Math.min(max, Math.max(min, Math.round(val))) : def;
  const compliance = {
    medicalAlertMonths: clampMonths(comp.medicalAlertMonths, 1, 24, base.compliance.medicalAlertMonths),
    nonCriminalAlertMonths: clampMonths(
      comp.nonCriminalAlertMonths,
      1,
      24,
      base.compliance.nonCriminalAlertMonths
    ),
    defaultMedicalValidityMonths: clampMonths(
      comp.defaultMedicalValidityMonths,
      1,
      36,
      base.compliance.defaultMedicalValidityMonths
    ),
    defaultNonCriminalValidityMonths: clampMonths(
      comp.defaultNonCriminalValidityMonths,
      1,
      36,
      base.compliance.defaultNonCriminalValidityMonths
    ),
  };

  let offlineFormRules: OfflineRuleConfigItem[] = base.offlineFormRules;
  if (Array.isArray(partial.offlineFormRules) && partial.offlineFormRules.length > 0) {
    const cleaned = partial.offlineFormRules
      .filter((r): r is OfflineRuleConfigItem => Boolean(r && typeof r === 'object' && r.id && r.title))
      .map((r) => ({
        id: String(r.id).trim().slice(0, 80),
        title: String(r.title).trim().slice(0, 140),
        summary: String(r.summary || '').trim().slice(0, 500),
        enabled: r.enabled !== false,
        customPromptRule:
          typeof r.customPromptRule === 'string' && r.customPromptRule.trim()
            ? r.customPromptRule.trim().slice(0, 600)
            : undefined,
        isBuiltIn: Boolean(r.isBuiltIn),
      }));
    if (cleaned.length > 0) {
      offlineFormRules = cleaned;
    }
  }

  let universityOfflineRules: UniversityOfflineRuleItem[] = base.universityOfflineRules;
  if (Array.isArray(partial.universityOfflineRules)) {
    universityOfflineRules = partial.universityOfflineRules
      .filter(
        (r): r is UniversityOfflineRuleItem =>
          Boolean(r && typeof r === 'object' && r.id && r.universityName && r.title)
      )
      .slice(0, 500)
      .map((r) => ({
        id: String(r.id).trim().slice(0, 100),
        universityName: String(r.universityName).trim().slice(0, 160),
        title: String(r.title).trim().slice(0, 160),
        summary: String(r.summary || '').trim().slice(0, 800),
        enabled: r.enabled !== false,
        customPromptRule:
          typeof r.customPromptRule === 'string' && r.customPromptRule.trim()
            ? r.customPromptRule.trim().slice(0, 800)
            : undefined,
        isBuiltIn: Boolean(r.isBuiltIn),
        promotedGlobalRuleId:
          typeof r.promotedGlobalRuleId === 'string' && r.promotedGlobalRuleId.trim()
            ? r.promotedGlobalRuleId.trim().slice(0, 100)
            : undefined,
      }));
  }

  const excludedGlobalRulesByUniversity: Record<string, string[]> = {};
  if (
    partial.excludedGlobalRulesByUniversity &&
    typeof partial.excludedGlobalRulesByUniversity === 'object'
  ) {
    for (const [rawUni, rawIds] of Object.entries(partial.excludedGlobalRulesByUniversity).slice(0, 300)) {
      const uniKey = String(rawUni || '').trim().toLowerCase().slice(0, 160);
      if (!uniKey || !Array.isArray(rawIds)) continue;
      const cleanIds = Array.from(
        new Set(rawIds.map((id) => String(id || '').trim().slice(0, 100)).filter(Boolean))
      ).slice(0, 100);
      if (cleanIds.length > 0) {
        excludedGlobalRulesByUniversity[uniKey] = cleanIds;
      }
    }
  }

  const offlineFormRatings: Record<string, number> = {};
  if (partial.offlineFormRatings && typeof partial.offlineFormRatings === 'object') {
    const entries = Object.entries(partial.offlineFormRatings).slice(0, 500);
    for (const [rawKey, rawVal] of entries) {
      const key = String(rawKey || '').trim().slice(0, 140);
      const num = typeof rawVal === 'number' ? Math.round(rawVal) : Number(rawVal);
      if (key && Number.isFinite(num) && num >= 1 && num <= 5) {
        offlineFormRatings[key] = Math.min(5, Math.max(1, Math.round(num)));
      }
    }
  }

  return {
    agencyName,
    agencySubtitle,
    heroTheme,
    heroBloodDripEnabled:
      typeof partial.heroBloodDripEnabled === 'boolean'
        ? partial.heroBloodDripEnabled
        : base.heroBloodDripEnabled,
    heroClickRippleEnabled:
      typeof partial.heroClickRippleEnabled === 'boolean'
        ? partial.heroClickRippleEnabled
        : base.heroClickRippleEnabled,
    heroHighlightScrollEnabled:
      typeof partial.heroHighlightScrollEnabled === 'boolean'
        ? partial.heroHighlightScrollEnabled
        : base.heroHighlightScrollEnabled,
    scanAnimationMode,
    heroFlagCountries:
      heroFlagCountries.length > 0 ? heroFlagCountries : base.heroFlagCountries,
    referee,
    aiEngine,
    compliance,
    offlineFormRules,
    universityOfflineRules,
    excludedGlobalRulesByUniversity,
    enableOfflineSignaturePad:
      typeof partial.enableOfflineSignaturePad === 'boolean'
        ? partial.enableOfflineSignaturePad
        : base.enableOfflineSignaturePad,
    offlineFormRatings,
  };
}

export function getRuntimeCrmConfig(): CrmControlConfig {
  return cachedConfig;
}

export function setRuntimeCrmConfig(next: Partial<CrmControlConfig>): CrmControlConfig {
  cachedConfig = mergeControlConfig(next);
  return cachedConfig;
}

export async function loadCrmConfigFromDb(): Promise<CrmControlConfig> {
  try {
    const rows = await db
      .select()
      .from(crmSettings)
      .where(eq(crmSettings.key, GLOBAL_CONFIG_KEY))
      .limit(1);
    if (rows[0]?.valueJson && typeof rows[0].valueJson === 'object') {
      cachedConfig = mergeControlConfig(rows[0].valueJson as Partial<CrmControlConfig>);
      return cachedConfig;
    }
  } catch {
    // Fallback cleanly when DB isn't migrated yet or in offline unit test environments
  }
  return cachedConfig;
}

export async function saveCrmConfigToDb(
  next: Partial<CrmControlConfig>,
  updatedByUid: string
): Promise<CrmControlConfig> {
  const merged = mergeControlConfig(next);
  await db
    .insert(crmSettings)
    .values({
      key: GLOBAL_CONFIG_KEY,
      valueJson: merged,
      updatedByUid,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: crmSettings.key,
      set: {
        valueJson: merged,
        updatedByUid,
        updatedAt: new Date(),
      },
    });
  cachedConfig = merged;
  return merged;
}

export async function resetCrmConfigInDb(updatedByUid: string): Promise<CrmControlConfig> {
  const fresh = cloneDefaultConfig();
  return saveCrmConfigToDb(fresh, updatedByUid);
}
