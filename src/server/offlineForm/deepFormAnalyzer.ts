import { GoogleGenAI } from '@google/genai';
import {
  OFFLINE_FORM_FIELD_OPTIONS,
  type DeepAnalyzedSlotItem,
  type OfflineFormDeepAnalysisResult,
  type OfflineFormFormat,
  type OfflineFormSlot,
  type OfflineRuleConfigItem,
  type SuggestedUniversityRuleDraft,
  type UniversityOfflineRuleItem,
} from '../../types/crm.ts';
import { VALID_FIELD_KEYS } from './fieldMapping.ts';

const PROTECTED_IDENTITY_KEYS = new Set([
  'fullName',
  'surname',
  'givenName',
  'passportNumber',
  'passportIssueDate',
  'passportExpiryDate',
  'dateOfBirth',
  'nationality',
]);

const FIELD_LABEL_BY_KEY = new Map(
  OFFLINE_FORM_FIELD_OPTIONS.map((opt) => [opt.key, opt.label])
);

const BANGLISH_FIELD_HINT: Record<string, string> = {
  fullName: 'Student-er puro nam (Passport onojayi)',
  surname: 'Student-er Family Name / Surname (Passport)',
  givenName: 'Student-er Given Name (Passport)',
  passportNumber: 'Student-er Passport Number',
  passportIssueDate: 'Passport issue date',
  passportExpiryDate: 'Passport expiry / Valid until date',
  nationality: 'Student-er desh / Nationality',
  gender: 'Gender (Male / Female)',
  maritalStatus: 'Marital status (Single / Married)',
  religion: 'Religion / Dhormo',
  dateOfBirth: 'Jonmo tarikh (Date of Birth)',
  dobYear: 'Jonmo sal (Year)',
  dobMonth: 'Jonmo mas (Month)',
  dobDay: 'Jonmo din (Day)',
  birthPlace: 'Jonmo sthan (Place of Birth)',
  phone: 'Student-er phone number',
  email: 'Student-er email address',
  address: 'Student-er present/home address',
  homeAddress: 'Student-er home/permanent address',
  nativeLanguage: 'Matri bhasha (Native Language)',
  studentPhoto: 'Student-er passport size photo (sada background)',
  targetUniversity: 'Apply kora university-er nam',
  targetMajor: 'Apply kora subject / major',
  teachingLanguage: 'Teaching language (English / Chinese)',
  studyStartYear: 'Study shurur sal (Year)',
  studyStartMonth: 'Study shurur mas (Month)',
  studyStartDay: 'Study shurur din (Day)',
  studyEndYear: 'Study shesher sal (Year)',
  studyEndMonth: 'Study shesher mas (Month)',
  studyEndDay: 'Study shesher din (Day)',
  seniorHighSchool: 'Senior High School-er nam',
  seniorHighStart: 'Senior High shurur date',
  seniorHighEnd: 'Senior High shesher date',
  seniorHighMajor: 'Senior High subject / field of study',
  seniorHighStatus: 'Senior High certificate / diploma',
  juniorHighSchool: 'Junior High School-er nam',
  juniorHighStart: 'Junior High shurur date',
  juniorHighEnd: 'Junior High shesher date',
  fatherName: 'Baba / Guardian-er nam',
  fatherIdOrPassport: 'Baba / Guardian-er NID ba Passport No',
  fatherPhone: 'Baba / Guardian-er phone number',
  fatherEmail: 'Baba / Guardian-er email',
  fatherAddress: 'Baba / Guardian-er address',
  fatherNationality: 'Baba / Guardian-er nationality',
  fatherGender: 'Baba / Guardian-er gender',
  sponsorRelation: 'Student-er sathe somporko (Father/Mother)',
  motherName: 'Mayer nam',
  motherPhone: 'Mayer phone number',
  motherEmail: 'Mayer email',
  motherIdOrPassport: 'Mayer NID ba Passport No',
  refereeName: 'Guarantor / Agency referee nam',
  refereePhone: 'Guarantor / Agency phone number',
  refereeEmail: 'Guarantor / Agency email',
  refereeAddress: 'Guarantor / Agency address',
  refereeTitle: 'Guarantor / Agency title',
  todayDate: 'Ajker tarikh (signature date)',
  todayYear: 'Ajker sal (Year)',
  todayMonth: 'Ajker mas (Month)',
  todayDay: 'Ajker din (Day)',
  todayDmy: 'Ajker tarikh (DD/MM/YYYY)',
  todayYmdSlash: 'Ajker tarikh (YYYY/MM/DD)',
  todayYmdSpacedUnits: 'Ajker tarikh (YYYY / MM / DD)',
  studentAge: 'Student-er boyos (years)',
  custom: 'Special / custom text (check kore nin)',
};

const normalizeUniKey = (name: string) => name.trim().toLowerCase().replace(/\s+/g, ' ');

function getFormatLabel(slot: OfflineFormSlot): string {
  if (slot.mappedFieldKey === 'studentPhoto' || slot.docxReplaceMode === 'photo') {
    return 'Photo Box';
  }
  if (slot.docxReplaceMode === 'checkbox') {
    return 'Checkbox Tick';
  }
  const target = slot.docxTargetText || '';
  if (target.includes('__BEFORE_UNIT__')) {
    return 'Split Date (Unit-er age)';
  }
  if (target.includes('__UNDERLINE_BLANK__')) {
    return 'Underline Blank';
  }
  if (slot.formatHint === 'uppercase') {
    return 'UPPERCASE';
  }
  if (slot.formatHint === 'date_ymd') {
    return 'YYYY-MM-DD';
  }
  if (slot.formatHint === 'date_dmy') {
    return 'DD/MM/YYYY';
  }
  if (slot.docxReplaceMode === 'replace_after_label') {
    return 'Label rekhe replace';
  }
  if (slot.docxReplaceMode === 'replace_sample') {
    return 'Sample value replace';
  }
  if (slot.docxReplaceMode === 'clear') {
    return 'Khali rakhun';
  }
  return 'Normal text';
}

function getHighlightBadge(
  slot: OfflineFormSlot
): DeepAnalyzedSlotItem['highlightBadge'] {
  if (slot.mappedFieldKey === 'studentPhoto' || slot.docxReplaceMode === 'photo') {
    return 'photo';
  }
  if (slot.highlightSource === 'word_highlight' || slot.highlightSource === 'user') {
    return 'yellow_highlight';
  }
  if (
    slot.docxReplaceMode === 'replace_sample' ||
    slot.docxReplaceMode === 'replace_after_label'
  ) {
    return 'sample_replace';
  }
  if (slot.docxTargetText?.includes('__UNDERLINE_BLANK__')) {
    return 'blank';
  }
  return 'ai_detected';
}

function buildLocalMatchedGlobalRules(
  slots: OfflineFormSlot[],
  globalRules: OfflineRuleConfigItem[],
  excludedIds: Set<string>,
  plainText: string
): string[] {
  const haystack = `${plainText} ${slots
    .map((s) => `${s.detectedLabel} ${s.docxLabelPrefix || ''} ${s.docxTargetText || ''}`)
    .join(' ')}`.toLowerCase();

  const matched: string[] = [];
  for (const r of globalRules) {
    if (!r.enabled || excludedIds.has(r.id)) continue;
    const id = r.id.toLowerCase();
    if (
      id.includes('identity') ||
      id.includes('passport') ||
      slots.some((s) => PROTECTED_IDENTITY_KEYS.has(s.mappedFieldKey))
    ) {
      if (id.includes('identity') || id.includes('passport')) {
        matched.push(r.id);
        continue;
      }
    }
    if (
      (id.includes('date') || id.includes('split')) &&
      (haystack.includes('__before_unit__') ||
        /(?:year|month|day|年|月|日|dob|birth|duration)/i.test(haystack))
    ) {
      matched.push(r.id);
      continue;
    }
    if (
      id.includes('photo') &&
      (slots.some((s) => s.mappedFieldKey === 'studentPhoto') ||
        /(?:photo|照片)/i.test(haystack))
    ) {
      matched.push(r.id);
      continue;
    }
    if (
      id.includes('checkbox') &&
      (slots.some((s) => s.docxReplaceMode === 'checkbox') || /[□☐☑]/.test(haystack))
    ) {
      matched.push(r.id);
      continue;
    }
    if (
      id.includes('emergency') &&
      /(?:emergency|sponsor|guarantor|紧急联系人|担保人)/i.test(haystack)
    ) {
      matched.push(r.id);
      continue;
    }
    if (
      id.includes('styling') ||
      id.includes('static') ||
      id.includes('blank') ||
      id.includes('sect') ||
      id.includes('highlight')
    ) {
      matched.push(r.id);
      continue;
    }
    if (
      id.includes('degree') &&
      /(?:degree|mailing|address|language|sect|education|school)/i.test(haystack)
    ) {
      matched.push(r.id);
    }
  }
  return Array.from(new Set(matched));
}

function buildLocalDraftRules(
  universityName: string,
  slots: OfflineFormSlot[],
  plainText: string,
  existingUniRules: UniversityOfflineRuleItem[]
): SuggestedUniversityRuleDraft[] {
  const existingTitles = new Set(existingUniRules.map((r) => r.title.toLowerCase().trim()));
  const drafts: SuggestedUniversityRuleDraft[] = [];

  const pushIfNew = (
    suffix: string,
    title: string,
    summary: string,
    customPromptRule: string,
    reasonBanglish: string
  ) => {
    if (existingTitles.has(title.toLowerCase().trim())) return;
    drafts.push({
      id: `draft_${suffix}_${Date.now()}`,
      title,
      summary,
      customPromptRule,
      reasonBanglish,
      selected: true,
    });
  };

  const hasYellow = slots.some((s) => s.highlightSource === 'word_highlight');
  if (hasYellow) {
    pushIfNew(
      'hl_only',
      `${universityName} — Shudhu Yellow Highlight Replace`,
      'Ei form-e je jaigagulo yellow highlight kora ache shudhu segulote student info bosbe; baki fixed text change hobena.',
      `Only fill and replace highlighted spots in ${universityName} forms. Leave all unhighlighted printed labels, headers, and static agency text untouched.`,
      'Form-e yellow highlight pawa geche, tai unhighlighted text safe rakhte ei rule deya holo.'
    );
  }

  const hasSplitUnits = slots.some(
    (s) => (s.docxTargetText || '').includes('__BEFORE_UNIT__')
  );
  if (hasSplitUnits) {
    pushIfNew(
      'split_date',
      `${universityName} — Split Date (Year / Month / Day)`,
      'Date of Birth, Passport Expiry, ba Study Duration ekline-e na likhe Year, Month, Day alada box/unit-er age bosbe.',
      `Always split dates into Year, Month, and Day matching the exact template units in ${universityName} forms. Never insert a combined YYYY-MM-DD into a split unit slot.`,
      'Ei form-e split date unit (年/月/日 ba Year/Month/Day) dekha geche.'
    );
  }

  const hasCheckbox =
    slots.some((s) => s.docxReplaceMode === 'checkbox') ||
    /[□☐]/.test(plainText);
  if (hasCheckbox) {
    pushIfNew(
      'checkbox',
      `${universityName} — Checkbox Check Kora (Auto-Check Bandho)`,
      'Kono checkbox-e bhul tick jeno na pore—shudhu nirdishto instruction thakle tick bosbe (10pt size).',
      `Only check explicitly mapped checkboxes matching the student's actual data (e.g., Gender, Marital Status). Do not modify unrelated checkboxes.`,
      'Form-e checkbox (□/☐) pawa geche.'
    );
  }

  const hasIdentityLine = slots.some((s) =>
    PROTECTED_IDENTITY_KEYS.has(s.mappedFieldKey)
  );
  if (hasIdentityLine) {
    pushIfNew(
      'id_guard',
      `${universityName} — Passport Name o Number Lock`,
      'Student-er passport name o passport number kakhono operator ba onno karo nam diye replace kora jabena.',
      `Never replace student fullName, surname, givenName, or passportNumber with operator, referee, or sponsor info on ${universityName} forms.`,
      'Passport/identity field pawa geche—safety-er jonno recommended.'
    );
  }

  const hasEducationMulti =
    slots.some((s) => s.mappedFieldKey === 'seniorHighSchool') &&
    slots.some((s) => s.mappedFieldKey === 'juniorHighSchool');
  if (hasEducationMulti) {
    pushIfNew(
      'edu_split',
      `${universityName} — Senior & Junior High Alada Line`,
      'Senior High o Junior High-er school nam, study duration, major, ar certificate nijer nijer header-er niche alada vabe bosbe.',
      `Place Senior High and Junior High school name, dates, field of study, and certificate obtained strictly under their own headers—never repeat the school name across other columns.`,
      'Form-e Senior High ar Junior High duita section pawa geche.'
    );
  }

  const hasSampleReplace = slots.some(
    (s) =>
      s.docxReplaceMode === 'replace_after_label' ||
      s.docxReplaceMode === 'replace_sample'
  );
  if (hasSampleReplace) {
    pushIfNew(
      'keep_prefix',
      `${universityName} — Printed Label Rekhe Old Value Replace`,
      'Je cell-e age theke label + sample nam/value ache, okhane label thik rekhe shudhu purano sample text replace hobe.',
      `Preserve all printed label prefixes in ${universityName} forms and replace only the sample or underlined value after the label.`,
      'Form-e label-er pore purano/sample text replace korar pattern pawa geche.'
    );
  }

  return drafts.slice(0, 6);
}

const DEEP_ANALYSIS_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    summaryBanglish: {
      type: 'string',
      description: 'Short 1-2 sentence summary in simple Banglish explaining what this form asks for and how it will be filled.',
    },
    slotAnalyses: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          banglishHeader: {
            type: 'string',
            description: 'Simple Banglish name of the form header/label where this info belongs.',
          },
          banglishNote: {
            type: 'string',
            description: 'Short Banglish note explaining what student info goes here and any formatting care.',
          },
          mappedFieldKey: {
            type: 'string',
            description: 'Best matching canonical field key from the provided catalog.',
          },
          formatHint: {
            type: 'string',
            description: 'Short format hint like uppercase, date_ymd, date_dmy, or normal.',
          },
          include: {
            type: 'boolean',
            description: 'True if this spot should be filled with student info; false if static/skip/printed header.',
          },
        },
        required: ['id', 'banglishHeader', 'banglishNote', 'mappedFieldKey', 'include'],
      },
    },
    matchedGlobalRuleIds: {
      type: 'array',
      items: { type: 'string' },
    },
    suggestedRules: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: {
            type: 'string',
            description: 'Short Banglish title prefixed with university name.',
          },
          summary: {
            type: 'string',
            description: 'Clear 1-sentence Banglish explanation of the rule.',
          },
          customPromptRule: {
            type: 'string',
            description: 'Concise English instruction used safely during autofill.',
          },
          reasonBanglish: {
            type: 'string',
            description: 'Short Banglish reason why this form needs this rule.',
          },
        },
        required: ['title', 'summary', 'customPromptRule', 'reasonBanglish'],
      },
    },
  },
  required: ['summaryBanglish', 'slotAnalyses', 'matchedGlobalRuleIds', 'suggestedRules'],
} as const;

export async function runDeepFormAnalysis(params: {
  formId: number;
  formTitle: string;
  universityName: string;
  fileName: string;
  fileFormat: OfflineFormFormat;
  fileBuffer: Buffer;
  mimeType: string;
  slots: OfflineFormSlot[];
  docxPlainText?: string;
  fillPrompt?: string;
  globalRules: OfflineRuleConfigItem[];
  universityRules: UniversityOfflineRuleItem[];
  excludedGlobalRuleIds: string[];
}): Promise<OfflineFormDeepAnalysisResult> {
  const uniKey = normalizeUniKey(params.universityName);
  const excludedSet = new Set(params.excludedGlobalRuleIds);
  const activeGlobalRules = params.globalRules.filter(
    (r) => r.enabled && !excludedSet.has(r.id)
  );
  const existingUniRules = params.universityRules.filter(
    (r) => normalizeUniKey(r.universityName) === uniKey
  );

  // Build deterministic baseline items first so every slot always has a safe fallback
  const localMatchedGlobalIds = buildLocalMatchedGlobalRules(
    params.slots,
    params.globalRules,
    excludedSet,
    params.docxPlainText || ''
  );
  const localDraftRules = buildLocalDraftRules(
    params.universityName,
    params.slots,
    params.docxPlainText || '',
    existingUniRules
  );

  const buildItems = (
    aiMap?: Map<
      string,
      {
        banglishHeader: string;
        banglishNote: string;
        mappedFieldKey: string;
        formatHint?: string;
        include: boolean;
      }
    >
  ): DeepAnalyzedSlotItem[] =>
    params.slots.map((slot) => {
      const ai = aiMap?.get(slot.id);
      const isProtected = PROTECTED_IDENTITY_KEYS.has(slot.mappedFieldKey);

      let nextKey = slot.mappedFieldKey;
      if (ai?.mappedFieldKey && VALID_FIELD_KEYS.has(ai.mappedFieldKey)) {
        // Safety lock: never let AI downgrade a protected identity field to custom/operator/referee
        const aiIsSafe = !isProtected || PROTECTED_IDENTITY_KEYS.has(ai.mappedFieldKey);
        if (aiIsSafe) {
          nextKey = ai.mappedFieldKey;
        }
      }

      const nextSlot: OfflineFormSlot = {
        ...slot,
        mappedFieldKey: nextKey,
        formatHint: ai?.formatHint?.trim() || slot.formatHint,
      };

      const defaultHeader =
        slot.detectedLabel ||
        slot.docxLabelPrefix?.replace(/[:：\s]+$/, '') ||
        FIELD_LABEL_BY_KEY.get(nextKey) ||
        'Form Field';

      const defaultNote =
        BANGLISH_FIELD_HINT[nextKey] ||
        `Ei jaigay ${FIELD_LABEL_BY_KEY.get(nextKey) || nextKey} bosbe.`;

      const include = isProtected ? true : ai ? Boolean(ai.include) : true;

      return {
        slot: nextSlot,
        include,
        banglishHeader: ai?.banglishHeader?.trim() || defaultHeader,
        banglishNote: ai?.banglishNote?.trim() || defaultNote,
        formatLabel: getFormatLabel(nextSlot),
        isProtectedIdentity: PROTECTED_IDENTITY_KEYS.has(nextKey),
        highlightBadge: getHighlightBadge(nextSlot),
      };
    });

  // Skip live AI inside unit tests or when no API key is configured
  const apiKey = process.env.GEMINI_API_KEY;
  if (
    !apiKey ||
    (process.env.VITEST === 'true' && process.env.OFFLINE_ALLOW_LIVE_AI_IN_TESTS !== 'true')
  ) {
    return {
      formId: params.formId,
      formTitle: params.formTitle,
      universityName: params.universityName,
      fileFormat: params.fileFormat,
      analysisMode: 'local_fallback',
      aiNotice: !apiKey
        ? 'AI key pawa jayni—smart local rule analysis dekhano hocche. Review kore approve korte parben.'
        : 'Test mode-e local analysis chaliyechi.',
      summaryBanglish: `"${params.formTitle}" (${params.universityName}) form-e ${params.slots.length}ta fillable/highlighted jaiga pawa geche. Niche header, student field, ar format check kore Approve din.`,
      totalHighlightedCount: params.slots.length,
      items: buildItems(),
      matchedGlobalRuleIds: localMatchedGlobalIds,
      suggestedRules: localDraftRules,
      existingUniversityRulesCount: existingUniRules.length,
    };
  }

  const catalogList = OFFLINE_FORM_FIELD_OPTIONS.map((f) => `- ${f.key}: ${f.label}`).join('\n');
  const slotSummary = params.slots.map((s) => ({
    id: s.id,
    page: s.page,
    label: s.detectedLabel,
    prefix: s.docxLabelPrefix || '',
    targetSample: s.docxTargetText || '',
    currentKey: s.mappedFieldKey,
    replaceMode: s.docxReplaceMode || 'auto',
    highlightSource: s.highlightSource || 'ai_detected',
    formatHint: s.formatHint || '',
  }));

  const globalSummary = activeGlobalRules.map((r) => ({
    id: r.id,
    title: r.title,
    summary: r.summary,
  }));

  const uniSummary = existingUniRules.map((r) => ({
    title: r.title,
    summary: r.summary,
  }));

  const prompt = `You are a senior university admission form analyst. Analyze this newly uploaded form for "${params.universityName}" (Form: "${params.formTitle}", File: "${params.fileName}").
Write ALL human-facing explanations (summaryBanglish, banglishHeader, banglishNote, suggestedRules.title, suggestedRules.summary, suggestedRules.reasonBanglish) in very simple, friendly Banglish (Bengali written in English letters) because the user is weak in English.

${params.fillPrompt?.trim() ? `USER EXTRA NOTE:\n"""\n${params.fillPrompt.trim()}\n"""\n` : ''}
CRITICAL SAFETY RULES:
1. Never map student passport fullName, surname, givenName, passportNumber, dateOfBirth, or nationality to operator, agency, referee, or sponsor info.
2. Never overwrite printed headers, static university emails/websites, or unhighlighted legal paragraphs.
3. For each slot, check what the ACTUAL header/label asks for, what canonical field key fits best, what format is expected (e.g. split Year/Month/Day, UPPERCASE, Photo, Replace sample after label), and whether it should be filled (include: true) or skipped (include: false).
4. Match which ACTIVE GLOBAL RULES apply to this form (return their exact IDs in matchedGlobalRuleIds).
5. Suggest 0 to 5 NEW university-specific draft rules (ONLY genuinely useful rules NOT already covered by active Global Rules or existing rules for this university!). Include a concise English customPromptRule for autofill execution.

ACTIVE GLOBAL RULES:
${JSON.stringify(globalSummary, null, 2)}

EXISTING RULES FOR ${params.universityName}:
${JSON.stringify(uniSummary, null, 2)}

CANONICAL FIELD CATALOG:
${catalogList}

SLOTS TO REVIEW:
${JSON.stringify(slotSummary, null, 2)}
${params.docxPlainText ? `\nDOCX TEXT CONTEXT:\n${params.docxPlainText.slice(0, 18000)}` : ''}`;

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    const input:
      | string
      | Array<
          | { type: 'text'; text: string }
          | { type: 'image'; mime_type: string; data: string }
          | { type: 'document'; mime_type: string; data: string }
        > =
      params.fileFormat === 'docx'
        ? prompt
        : [
            {
              type: params.fileFormat === 'pdf' ? 'document' : 'image',
              mime_type:
                params.mimeType === 'image/jpg' ? 'image/jpeg' : params.mimeType,
              data: params.fileBuffer.toString('base64'),
            },
            { type: 'text', text: prompt },
          ];

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input,
      system_instruction:
        'You analyze university offline application forms carefully. Return strictly valid JSON matching the requested schema. Use simple Banglish for all user-facing explanations.',
      generation_config: { thinking_level: 'low' },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: DEEP_ANALYSIS_RESPONSE_SCHEMA,
      },
      store: false,
    });

    const rawText = interaction.output_text?.trim() || '{}';
    const parsed = JSON.parse(rawText) as {
      summaryBanglish?: string;
      slotAnalyses?: Array<{
        id: string;
        banglishHeader: string;
        banglishNote: string;
        mappedFieldKey: string;
        formatHint?: string;
        include: boolean;
      }>;
      matchedGlobalRuleIds?: string[];
      suggestedRules?: Array<{
        title: string;
        summary: string;
        customPromptRule: string;
        reasonBanglish: string;
      }>;
    };

    const aiMap = new Map<
      string,
      {
        banglishHeader: string;
        banglishNote: string;
        mappedFieldKey: string;
        formatHint?: string;
        include: boolean;
      }
    >();
    for (const row of parsed.slotAnalyses || []) {
      if (row && typeof row.id === 'string') {
        aiMap.set(row.id, row);
      }
    }

    const validGlobalIds = new Set(activeGlobalRules.map((r) => r.id));
    const matchedGlobalRuleIds = Array.from(
      new Set([
        ...localMatchedGlobalIds,
        ...(parsed.matchedGlobalRuleIds || []).filter((id) => validGlobalIds.has(id)),
      ])
    );

    const existingTitles = new Set(
      existingUniRules.map((r) => r.title.toLowerCase().trim())
    );
    const aiDrafts: SuggestedUniversityRuleDraft[] = [];
    for (let idx = 0; idx < (parsed.suggestedRules || []).length; idx++) {
      const r = parsed.suggestedRules![idx];
      if (!r?.title?.trim() || !r?.summary?.trim()) continue;
      if (existingTitles.has(r.title.toLowerCase().trim())) continue;
      existingTitles.add(r.title.toLowerCase().trim());
      aiDrafts.push({
        id: `ai_draft_${idx}_${Date.now()}`,
        title: r.title.trim().slice(0, 140),
        summary: r.summary.trim().slice(0, 400),
        customPromptRule: r.customPromptRule?.trim().slice(0, 1000) || undefined,
        reasonBanglish: r.reasonBanglish?.trim() || 'Form analysis theke ei rule suggest kora hoyeche.',
        selected: true,
      });
    }

    return {
      formId: params.formId,
      formTitle: params.formTitle,
      universityName: params.universityName,
      fileFormat: params.fileFormat,
      analysisMode: 'ai',
      summaryBanglish:
        parsed.summaryBanglish?.trim() ||
        `"${params.formTitle}" form-e ${params.slots.length}ta jaiga AI diye analysis kora hoyeche. Review kore Approve din.`,
      totalHighlightedCount: params.slots.length,
      items: buildItems(aiMap),
      matchedGlobalRuleIds,
      suggestedRules: aiDrafts.length > 0 ? aiDrafts : localDraftRules,
      existingUniversityRulesCount: existingUniRules.length,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'AI analysis error';
    return {
      formId: params.formId,
      formTitle: params.formTitle,
      universityName: params.universityName,
      fileFormat: params.fileFormat,
      analysisMode: 'local_fallback',
      aiNotice: `AI analysis-e problem hoyeche (${errMsg.slice(0, 100)}) — smart local analysis dekhano hocche.`,
      summaryBanglish: `"${params.formTitle}" (${params.universityName}) form-e ${params.slots.length}ta fillable/highlighted jaiga pawa geche. Header, student field, ar format check kore Approve din.`,
      totalHighlightedCount: params.slots.length,
      items: buildItems(),
      matchedGlobalRuleIds: localMatchedGlobalIds,
      suggestedRules: localDraftRules,
      existingUniversityRulesCount: existingUniRules.length,
    };
  }
}
