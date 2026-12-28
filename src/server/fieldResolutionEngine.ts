import {
  DEFAULT_REFEREE_PROFILE,
  type ChineseStudyCertificateRecord,
  type ChineseVisaRecord,
  type ComplianceDocKind,
  type CrossDocMismatchWarning,
  type CscaScoreReportRecord,
  type DocumentType,
  type DocumentValidityRecord,
  type EnglishProficiencyRecord,
  type FieldCandidate,
  type FieldGroup,
  type OtherDocMetadata,
  type ParentSourceTag,
  type PortfolioExtendedProfile,
  type ResolvedField,
  type ResolvedFieldsMap,
  type ScanEngineRoute,
  type ScanEngineStats,
  type StudentInChinaStatus,
} from '../types/crm.ts';
import {
  classifyDocumentFromFilename,
  extractEmailFromTextFilename,
  isChineseStudyCertificateFilename,
  isChineseVisaFilename,
  isCscaScoreFilename,
  isEnglishProficiencyFilename,
  isMedicalFilename,
  isNonCriminalFilename,
  isResumeOrCvFilename,
  isStudentPhotoFilename,
} from '../utils/docClassifier.ts';
import { normalizeStoredNativeLanguage } from '../utils/nativeLanguage.ts';
import {
  evaluateDocumentValidity,
  getTodayIsoDate,
  normalizeChineseStudyCertificateRecord,
  normalizeChineseVisaRecord,
  normalizeCscaScoreReportRecord,
  normalizeEnglishProficiencyRecord,
} from '../utils/docValidity.ts';
import {
  EDUCATION_LEVEL_RANK,
  buildAcademicCalendarDuration,
  buildFallbackAddressFromBirthplace,
  computeJuniorHighFromSenior,
  educationDurationService,
  educationLevelDisplayLabel,
  inferCityFromPlaceOrAddress,
  nationalityToCountryName,
  normalizeEducationLevel,
  normalizeFlexibleCompletionDate,
  type DurationLookupResult,
  type EducationLevelKey,
} from './educationDuration.ts';
import type {
  BundleFallbackFinding,
  DocumentInputPayload,
  GapFieldDescriptor,
  GapFinding,
  IMultimodalExtractor,
} from './llmProvider.ts';
import {
  extractCompanionRefsFromText,
  normalizeAnyCalendarDate,
  normalizeStudyDurationCalendar,
  type CalendarNormalizationOptions,
  type CompanionCalendarRef,
} from './calendarNormalization.ts';
import {
  crossValidatePassportVisualAndMrz,
  normalizeIsoDate,
  parseTd3Mrz,
  type PassportVisualExtraction,
} from './mrz.ts';
import { getRuntimeCrmConfig } from './runtimeConfig.ts';

export const IDENTITY_CRITICAL_KEYS = new Set([
  'passportNumber',
  'surname',
  'givenName',
  'dateOfBirth',
  'passportIssueDate',
  'passportExpiryDate',
]);

interface FieldMetaSpec {
  key: string;
  numberLabel?: string;
  label: string;
  group: FieldGroup;
  description: string;
}

export const FIELD_SPECS: FieldMetaSpec[] = [
  // Passport (1-8)
  { key: 'passportNumber', numberLabel: '1', label: 'Passport Number', group: 'passport', description: 'Alphanumeric passport number' },
  { key: 'surname', numberLabel: '2', label: 'Surname', group: 'passport', description: 'Family name / surname in uppercase' },
  { key: 'givenName', numberLabel: '3', label: 'Given Name', group: 'passport', description: 'Given name (with title if printed)' },
  { key: 'nationality', numberLabel: '4', label: 'Nationality', group: 'passport', description: 'Nationality or citizenship' },
  { key: 'placeOfBirth', numberLabel: '5', label: 'Place of Birth', group: 'passport', description: 'City or country of birth' },
  { key: 'dateOfBirth', numberLabel: '6', label: 'Date of Birth', group: 'passport', description: 'ISO YYYY-MM-DD birth date' },
  { key: 'passportIssueDate', numberLabel: '7', label: 'Passport Issue Date', group: 'passport', description: 'ISO YYYY-MM-DD issue date' },
  { key: 'passportExpiryDate', numberLabel: '8', label: 'Passport Expiry Date', group: 'passport', description: 'ISO YYYY-MM-DD expiry date' },
  // Contact / Application Form (9-11)
  { key: 'phone', numberLabel: '9', label: 'Phone Number', group: 'contact', description: 'Phone normalized with country code e.g. +66970765546' },
  { key: 'email', numberLabel: '10', label: 'Email', group: 'contact', description: 'Applicant email address' },
  { key: 'address', numberLabel: '11', label: 'Full Address', group: 'contact', description: 'Single-line UPPERCASE residential address' },
  // Parents (12-13 + DOB/ID)
  { key: 'fatherName', numberLabel: '12', label: 'Father Name', group: 'parents', description: "Father's full name" },
  { key: 'fatherDob', label: 'Father Date of Birth', group: 'parents', description: "Father's DOB YYYY-MM-DD" },
  { key: 'fatherIdOrPassport', label: 'Father NID / Passport No.', group: 'parents', description: "Father's NID or Passport Number" },
  { key: 'motherName', numberLabel: '13', label: 'Mother Name', group: 'parents', description: "Mother's full name" },
  { key: 'motherDob', label: 'Mother Date of Birth', group: 'parents', description: "Mother's DOB YYYY-MM-DD" },
  { key: 'motherIdOrPassport', label: 'Mother NID / Passport No.', group: 'parents', description: "Mother's NID or Passport Number" },
  // Education (14-16)
  { key: 'institutionName', numberLabel: '14', label: 'School / University', group: 'education', description: 'Previous school or university name' },
  { key: 'subjectMajor', numberLabel: '15', label: 'Subject / Major', group: 'education', description: 'Previous program / major' },
  { key: 'duration', numberLabel: '16', label: 'Duration', group: 'education', description: 'Study date range "YYYY-MM-DD to YYYY-MM-DD"' },
];

export function normalizePhoneValue(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/[\s().-]/g, '');
  if (!cleaned) return null;
  if (cleaned.startsWith('00')) return `+${cleaned.slice(2)}`;
  if (/^\+?[0-9]{7,15}$/.test(cleaned)) {
    return cleaned.startsWith('+') ? cleaned : `+${cleaned}`;
  }
  return raw.trim();
}

function normalizeCandidateValue(
  key: string,
  val: string,
  calOptions?: CalendarNormalizationOptions
): string {
  const trimmed = val.trim();
  if (
    key === 'dateOfBirth' ||
    key === 'passportIssueDate' ||
    key === 'passportExpiryDate' ||
    key === 'fatherDob' ||
    key === 'motherDob'
  ) {
    return (
      normalizeIsoDate(trimmed, calOptions) ||
      normalizeAnyCalendarDate(trimmed, calOptions).gregorianValue ||
      trimmed
    );
  }
  if (key === 'duration') {
    if (
      /\b(?:E\.?\s*C\.?|B\.?\s*S\.?|B\.?\s*E\.?|A\.?\s*H\.?|ETHIOPIAN|BUDDHIST|HIJRI|BIKRAM|BENGALI)(?!\w)/i.test(
        trimmed
      ) ||
      /\(\s*\d{4}/.test(trimmed) ||
      /[^\x00-\x7F]/.test(trimmed)
    ) {
      const durNorm = normalizeStudyDurationCalendar(trimmed, calOptions);
      if (durNorm.duration) {
        return durNorm.duration.replace(/\s+TO\s+/g, ' to ');
      }
    }
    return trimmed.replace(/\s+TO\s+/gi, ' to ');
  }
  if (key === 'phone') {
    return normalizePhoneValue(trimmed) || trimmed;
  }
  if (key === 'email') {
    return trimmed.toLowerCase();
  }
  return trimmed.replace(/\s+/g, ' ').toUpperCase();
}

function createEmptyErrorField(spec: FieldMetaSpec, reason: string): ResolvedField {
  return {
    key: spec.key,
    numberLabel: spec.numberLabel,
    label: spec.label,
    group: spec.group,
    value: null,
    confidence: 0,
    source_document: '',
    source_type: 'primary',
    status: 'ERROR',
    reason,
  };
}

export interface ResolutionCallbacks {
  referenceDateIso?: string;
  onPassStarted?: (pass: 'primary' | 'fallback' | 'scholaro', message: string) => void;
  onFileCompleted?: (
    doc: DocumentInputPayload,
    detectedType: DocumentType,
    extracted: Record<string, unknown>,
    engineRoute?: ScanEngineRoute
  ) => void;
  onEngineActivity?: (stats: ScanEngineStats, latestRoute?: ScanEngineRoute) => void;
  onFieldFound?: (field: ResolvedField) => void;
}

export interface ResolutionEngineOutput {
  fields: ResolvedFieldsMap;
  detectedTypesByTempId: Record<string, DocumentType>;
  rawExtractionsByTempId: Record<string, Record<string, unknown>>;
  otherMetadata: OtherDocMetadata[];
  documentValidityAlerts: DocumentValidityRecord[];
  crossDocWarnings: CrossDocMismatchWarning[];
  englishProficiency?: EnglishProficiencyRecord;
  cscaScoreReport?: CscaScoreReportRecord;
  studentInChina?: StudentInChinaStatus;
  chineseStudyCertificate?: ChineseStudyCertificateRecord;
  chineseVisa?: ChineseVisaRecord;
  scholaroInfo: {
    country: string;
    level: string;
    durationYears: number | null;
    source: 'scholaro' | 'cache' | 'manual_fallback' | 'explicit_dates' | 'none';
    sourceUrl: string;
    note: string;
  };
  portfolioProfile: PortfolioExtendedProfile;
  engineStats?: ScanEngineStats;
}

export async function runFieldResolutionEngine(
  docs: DocumentInputPayload[],
  extractor: IMultimodalExtractor,
  callbacks: ResolutionCallbacks = {}
): Promise<ResolutionEngineOutput> {
  const fields: ResolvedFieldsMap = {};
  for (const spec of FIELD_SPECS) {
    fields[spec.key] =
      spec.key === 'subjectMajor'
        ? {
            key: spec.key,
            numberLabel: spec.numberLabel,
            label: spec.label,
            group: spec.group,
            value: null,
            confidence: 1,
            source_document: '',
            source_type: 'primary',
            status: 'OK',
          }
        : createEmptyErrorField(spec, 'Not found in any uploaded document');
  }

  const detectedTypesByTempId: Record<string, DocumentType> = {};
  const rawExtractionsByTempId: Record<string, Record<string, unknown>> = {};
  const otherMetadata: OtherDocMetadata[] = [];
  let bundleFallbacks: BundleFallbackFinding[] = [];
  let usedBundleMode = false;
  const engineStats: ScanEngineStats = {
    fastLite: 0,
    deepVision: 0,
    batch4: 0,
    dualRescue: 0,
  };
  const recordEngine = (route: ScanEngineRoute, count = 1) => {
    if (count <= 0) return;
    if (route === 'fast_lite') engineStats.fastLite += count;
    else if (route === 'deep_vision') engineStats.deepVision += count;
    else if (route === 'batch_4') engineStats.batch4 += count;
    else if (route === 'dual_rescue') engineStats.dualRescue += count;
    callbacks.onEngineActivity?.({ ...engineStats }, route);
  };

  // PASS 1: Single-bundle extraction when supported (1 API call total!), else Hybrid Multi-Lane 20-Worker concurrent scan
  callbacks.onPassStarted?.(
    'primary',
    'Scanning all documents in parallel (Fast Text Lane + 20-Worker Vision Pool)...'
  );

  const isTxtEmailOrEmptyDoc = (doc: DocumentInputPayload): boolean => {
    const lower = doc.fileName.trim().toLowerCase();
    return (
      lower.endsWith('.txt') &&
      (doc.buffer.byteLength === 0 || extractEmailFromTextFilename(doc.fileName) !== null)
    );
  };

  if (extractor.extractStudentBundle) {
    try {
      const bundleInputDocs = docs.filter((d) => !isTxtEmailOrEmptyDoc(d));
      const bundle =
        bundleInputDocs.length > 0
          ? await extractor.extractStudentBundle(bundleInputDocs)
          : { detectedTypes: {}, byFile: {}, fallbackFindings: [] };
      const hasExtractedKeys = Object.values(bundle.byFile || {}).some(
        (v) => v && typeof v === 'object' && Object.keys(v).length > 0
      );
      if (hasExtractedKeys || (bundle.fallbackFindings?.length ?? 0) > 0 || bundleInputDocs.length === 0) {
        usedBundleMode = true;
        bundleFallbacks = bundle.fallbackFindings || [];

        for (const doc of docs) {
          if (isTxtEmailOrEmptyDoc(doc)) {
            detectedTypesByTempId[doc.tempId] = 'Other';
            rawExtractionsByTempId[doc.tempId] = {};
            recordEngine('fast_lite', 1);
            callbacks.onFileCompleted?.(doc, 'Other', {}, 'fast_lite');
            continue;
          }
          const rType = bundle.detectedTypes[doc.fileName] || 'Other';
          const extracted =
            bundle.byFile[doc.fileName] && typeof bundle.byFile[doc.fileName] === 'object'
              ? bundle.byFile[doc.fileName]
              : {};
          detectedTypesByTempId[doc.tempId] = rType;
          rawExtractionsByTempId[doc.tempId] = extracted;
          recordEngine('batch_4', 1);
          callbacks.onFileCompleted?.(doc, rType, extracted, 'batch_4');
        }
      } else {
        console.warn('Bundle scan returned empty extractions; falling back to per-file parallel scan.');
      }
    } catch (bundleErr) {
      const msg = bundleErr instanceof Error ? bundleErr.message : String(bundleErr);
      if (msg.includes('GEMINI_API_KEY') || msg.includes('Daily AI scan quota')) {
        throw bundleErr;
      }
      console.warn('Bundle scan failed; falling back to per-file concurrent extraction:', msg);
      callbacks.onPassStarted?.(
        'primary',
        'Switching to concurrent per-document extraction...'
      );
    }
  }

  const isNonIdentityAdminFile = (fileName: string): boolean => {
    const lower = fileName.toLowerCase();
    return (
      isStudentPhotoFilename(fileName) ||
      lower.includes('signature') ||
      lower.includes('receipt') ||
      lower.includes('rmb') ||
      lower.includes('payment') ||
      lower.includes('invoice') ||
      lower.includes('voucher')
    );
  };

  const CORE_PASS1_TYPES = new Set<DocumentType>([
    'Passport',
    'Application Form',
    'Father NID/Passport',
    'Mother NID/Passport',
    'Transcript',
    'Certificate',
    'Birth Certificate',
  ]);

  const emitField = (f: ResolvedField) => {
    fields[f.key] = f;
    if (f.value) {
      callbacks.onFieldFound?.(f);
    }
  };

  const streamPreliminaryFields = (
    doc: DocumentInputPayload,
    docType: DocumentType,
    raw: Record<string, unknown>
  ) => {
    const emitLive = (key: string, label: string, val: unknown) => {
      if (typeof val !== 'string' || !val.trim()) return;
      const spec = FIELD_SPECS.find((s) => s.key === key);
      if (!spec) return;
      callbacks.onFieldFound?.({
        key,
        numberLabel: spec.numberLabel,
        label,
        group: spec.group,
        value: normalizeCandidateValue(key, val),
        confidence: 0.9,
        source_document: doc.fileName,
        source_type: 'primary',
        status: 'OK',
      });
    };

    if (docType === 'Passport') {
      const validated = crossValidatePassportVisualAndMrz(raw as PassportVisualExtraction);
      for (const k of [
        'passportNumber',
        'surname',
        'givenName',
        'nationality',
        'placeOfBirth',
        'dateOfBirth',
        'passportIssueDate',
        'passportExpiryDate',
      ] as const) {
        if (validated[k].value) emitLive(k, k, validated[k].value);
      }
    } else if (
      docType === 'Application Form' ||
      (docType === 'Other' && isResumeOrCvFilename(doc.fileName))
    ) {
      emitLive('phone', 'Phone Number', raw.phone);
      emitLive('address', 'Full Address', raw.address);
      emitLive('fatherName', 'Father Name', raw.fatherName);
      emitLive('motherName', 'Mother Name', raw.motherName);
    } else if (docType === 'Father NID/Passport') {
      emitLive('fatherName', 'Father Name', raw.name);
      emitLive('fatherDob', 'Father Date of Birth', raw.dateOfBirth);
      emitLive('fatherIdOrPassport', 'Father NID / Passport No.', raw.idOrPassportNumber);
    } else if (docType === 'Mother NID/Passport') {
      emitLive('motherName', 'Mother Name', raw.name);
      emitLive('motherDob', 'Mother Date of Birth', raw.dateOfBirth);
      emitLive('motherIdOrPassport', 'Mother NID / Passport No.', raw.idOrPassportNumber);
    } else if (docType === 'Transcript' || docType === 'Certificate') {
      emitLive('institutionName', 'School / University', raw.institutionName);
      emitLive('subjectMajor', 'Subject / Major', raw.subjectMajor);
    }
  };

  if (!usedBundleMode) {
    const runWithConcurrency = async <T>(
      items: T[],
      limit: number,
      worker: (item: T) => Promise<void>
    ) => {
      if (items.length === 0) return;
      let idx = 0;
      const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (idx < items.length) {
          const current = items[idx++];
          await worker(current);
        }
      });
      await Promise.all(runners);
    };

    const aiCfg = getRuntimeCrmConfig().aiEngine;
    const configuredConcurrency = Math.max(
      8,
      Math.min(20, aiCfg.maxConcurrency || 20)
    );
    const hybridEnabled = Boolean(aiCfg.hybridMultiEngine);

    const isHeavyVisionType = (docType: DocumentType, fileName: string): boolean =>
      docType === 'Passport' ||
      docType === 'Application Form' ||
      docType === 'Father NID/Passport' ||
      docType === 'Mother NID/Passport' ||
      docType === 'Transcript' ||
      docType === 'Certificate' ||
      isChineseStudyCertificateFilename(fileName) ||
      isChineseVisaFilename(fileName) ||
      isCscaScoreFilename(fileName) ||
      isEnglishProficiencyFilename(fileName);

    const runSingleDoc = async (doc: DocumentInputPayload) => {
      const knownType =
        doc.requestedType !== 'Auto-detect'
          ? doc.requestedType
          : classifyDocumentFromFilename(doc.fileName);

      let resolvedType: DocumentType = knownType || 'Other';
      let routeUsed: ScanEngineRoute = isHeavyVisionType(resolvedType, doc.fileName)
        ? 'deep_vision'
        : 'fast_lite';

      try {
        // Single-pass extraction: avoid separate classifyDocument API round-trip when filename is generic
        const extracted = await extractor.extractPrimaryDocument(doc, resolvedType);
        let obj = extracted && typeof extracted === 'object' ? extracted : {};

        if (!knownType && typeof obj.detectedType === 'string') {
          const candType = obj.detectedType as DocumentType;
          const allowed: DocumentType[] = [
            'Passport',
            'Application Form',
            'Father NID/Passport',
            'Mother NID/Passport',
            'Transcript',
            'Certificate',
            'Birth Certificate',
            'Bank Certificate',
            'Other',
          ];
          if (allowed.includes(candType)) {
            resolvedType = candType;
            // Re-run specialized extractor only when generic pass discovers a primary Passport/Form/Academic doc needing deep schema
            if (
              candType === 'Passport' ||
              candType === 'Application Form' ||
              candType === 'Transcript' ||
              candType === 'Certificate' ||
              candType === 'Father NID/Passport' ||
              candType === 'Mother NID/Passport'
            ) {
              routeUsed = 'dual_rescue';
              const deep = await extractor.extractPrimaryDocument(doc, candType);
              if (deep && typeof deep === 'object' && Object.keys(deep).length > 0) {
                obj = deep;
              }
            }
          }
        }

        detectedTypesByTempId[doc.tempId] = resolvedType;
        rawExtractionsByTempId[doc.tempId] = obj;
        recordEngine(routeUsed, 1);
        streamPreliminaryFields(doc, resolvedType, obj);
        callbacks.onFileCompleted?.(doc, resolvedType, obj, routeUsed);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Extraction failed';
        if (msg.includes('GEMINI_API_KEY')) {
          throw err;
        }
        console.warn(`Primary scan warning for ${doc.fileName}:`, msg);
        detectedTypesByTempId[doc.tempId] = resolvedType;
        rawExtractionsByTempId[doc.tempId] = { __error: msg };
        recordEngine(routeUsed, 1);
        callbacks.onFileCompleted?.(doc, resolvedType, rawExtractionsByTempId[doc.tempId], routeUsed);
      }
    };

    const individualDocs: DocumentInputPayload[] = [];
    const batchCandidateItems: Array<{ doc: DocumentInputPayload; resolvedType: DocumentType }> = [];

    for (const doc of docs) {
      if (isTxtEmailOrEmptyDoc(doc)) {
        detectedTypesByTempId[doc.tempId] = 'Other';
        rawExtractionsByTempId[doc.tempId] = {};
        recordEngine('fast_lite', 1);
        callbacks.onFileCompleted?.(doc, 'Other', {}, 'fast_lite');
        continue;
      }

      if (isNonIdentityAdminFile(doc.fileName)) {
        const quickType =
          doc.requestedType !== 'Auto-detect'
            ? doc.requestedType
            : classifyDocumentFromFilename(doc.fileName) || 'Other';
        detectedTypesByTempId[doc.tempId] = quickType;
        rawExtractionsByTempId[doc.tempId] = {};
        recordEngine('fast_lite', 1);
        callbacks.onFileCompleted?.(doc, quickType, {}, 'fast_lite');
        continue;
      }

      const knownType =
        doc.requestedType !== 'Auto-detect'
          ? doc.requestedType
          : classifyDocumentFromFilename(doc.fileName);

      const isBatchEligible =
        hybridEnabled &&
        Boolean(extractor.extractLightDocumentBatch) &&
        knownType !== null &&
        (knownType === 'Other' || knownType === 'Bank Certificate' || knownType === 'Birth Certificate') &&
        !isHeavyVisionType(knownType, doc.fileName) &&
        !isResumeOrCvFilename(doc.fileName);

      if (isBatchEligible && knownType) {
        batchCandidateItems.push({ doc, resolvedType: knownType });
      } else {
        individualDocs.push(doc);
      }
    }

    // Only group into Batch-4 chunks when at least 2 light supporting docs exist; singletons run on Fast-Lite directly
    const batchChunks: Array<Array<{ doc: DocumentInputPayload; resolvedType: DocumentType }>> = [];
    if (batchCandidateItems.length >= 2) {
      for (let i = 0; i < batchCandidateItems.length; i += 4) {
        batchChunks.push(batchCandidateItems.slice(i, i + 4));
      }
    } else {
      for (const item of batchCandidateItems) {
        individualDocs.push(item.doc);
      }
    }

    const tasks: Array<() => Promise<void>> = [
      ...individualDocs.map((doc) => () => runSingleDoc(doc)),
      ...batchChunks.map((chunk) => async () => {
        try {
          const byFile = await extractor.extractLightDocumentBatch!(chunk);
          const missedDocs: DocumentInputPayload[] = [];
          for (const item of chunk) {
            const raw = byFile[item.doc.fileName];
            if (raw && typeof raw === 'object' && Object.keys(raw).length > 0) {
              const candType = typeof raw.detectedType === 'string' ? (raw.detectedType as DocumentType) : item.resolvedType;
              const finalType =
                candType === 'Bank Certificate' || candType === 'Birth Certificate' || candType === 'Other'
                  ? candType
                  : item.resolvedType;
              detectedTypesByTempId[item.doc.tempId] = finalType;
              rawExtractionsByTempId[item.doc.tempId] = raw;
              recordEngine('batch_4', 1);
              streamPreliminaryFields(item.doc, finalType, raw);
              callbacks.onFileCompleted?.(item.doc, finalType, raw, 'batch_4');
            } else {
              missedDocs.push(item.doc);
            }
          }
          if (missedDocs.length > 0) {
            await runWithConcurrency(missedDocs, missedDocs.length, runSingleDoc);
          }
        } catch (batchErr) {
          const msg = batchErr instanceof Error ? batchErr.message : '';
          if (msg.includes('GEMINI_API_KEY')) throw batchErr;
          await runWithConcurrency(
            chunk.map((c) => c.doc),
            chunk.length,
            runSingleDoc
          );
        }
      }),
    ];

    await runWithConcurrency(tasks, configuredConcurrency, async (task) => {
      await task();
    });
  }

  // Helper to get docs of specific types
  const docsOf = (...types: DocumentType[]) =>
    docs.filter((d) => types.includes(detectedTypesByTempId[d.tempId] || 'Other'));

  // Collect dual-calendar Companion References across ALL uploaded documents of the same student
  // (e.g., Leaving Cert showing "2026 (2018 E.C.)" verifies Transcript "2018 E.C." / "AUG 2018 E.C.")
  const companionCalendarRefs: CompanionCalendarRef[] = [];
  const seenCompanionKeys = new Set<string>();
  const collectCompanionStrings = (val: unknown, sourceFile: string, depth = 0) => {
    if (depth > 4 || val === null || val === undefined) return;
    if (typeof val === 'string') {
      for (const ref of extractCompanionRefsFromText(val, sourceFile)) {
        const dedupeKey = `${ref.calendar}:${ref.localYear}:${ref.gregorianYear}:${ref.gregorianMonth || ''}:${ref.gregorianIso || ''}`;
        if (!seenCompanionKeys.has(dedupeKey)) {
          seenCompanionKeys.add(dedupeKey);
          companionCalendarRefs.push(ref);
        }
      }
      return;
    }
    if (Array.isArray(val)) {
      for (const item of val) collectCompanionStrings(item, sourceFile, depth + 1);
      return;
    }
    if (typeof val === 'object') {
      for (const v of Object.values(val as Record<string, unknown>)) {
        collectCompanionStrings(v, sourceFile, depth + 1);
      }
    }
  };
  for (const d of docs) {
    collectCompanionStrings(rawExtractionsByTempId[d.tempId], d.fileName);
  }

  let earlyCountryHint: string | undefined;
  for (const d of docs) {
    const raw = rawExtractionsByTempId[d.tempId] || {};
    if (typeof raw.country === 'string' && raw.country.trim()) {
      earlyCountryHint = raw.country.trim();
      break;
    }
    if (!earlyCountryHint && typeof raw.nationality === 'string' && raw.nationality.trim()) {
      earlyCountryHint = raw.nationality.trim();
    }
  }

  const allOriginalDateNotes: Record<string, string> = {};
  const recordOriginalDateNote = (key: string, note: string | undefined) => {
    const clean = (note || '').trim();
    if (!clean) return;
    if (!allOriginalDateNotes[key]) {
      allOriginalDateNotes[key] = clean;
    }
  };

  const resolveDateWithAudit = (
    rawVal: unknown,
    rawAuditNote: unknown,
    opts: {
      contextSnippet?: string;
      dateRole?: 'start' | 'end' | 'general';
      requireFullIso?: boolean;
    } = {}
  ): { value: string | null; originalDateNote?: string } => {
    const explicitNote = typeof rawAuditNote === 'string' && rawAuditNote.trim() ? rawAuditNote.trim() : undefined;
    if (typeof rawVal !== 'string' || !rawVal.trim()) {
      return { value: null, originalDateNote: explicitNote };
    }
    const calOpts: CalendarNormalizationOptions = {
      countryHint: earlyCountryHint,
      companionRefs: companionCalendarRefs,
      contextSnippet: opts.contextSnippet,
      dateRole: opts.dateRole || 'general',
    };
    const res = normalizeAnyCalendarDate(rawVal, calOpts);
    let value = opts.requireFullIso
      ? res.isoDate || normalizeIsoDate(rawVal, calOpts)
      : res.gregorianValue || normalizeIsoDate(rawVal, calOpts);

    let note = res.originalDateNote || explicitNote;
    if (!note && opts.contextSnippet) {
      const snipRes = normalizeAnyCalendarDate(opts.contextSnippet, {
        ...calOpts,
        contextSnippet: undefined,
      });
      if (snipRes.convertedFromLocal && snipRes.gregorianValue) {
        if (!value || (res.yearOnly && snipRes.yearOnly && res.yearOnly === snipRes.yearOnly)) {
          value = opts.requireFullIso ? snipRes.isoDate || value : snipRes.gregorianValue || value;
        }
        note = `${opts.contextSnippet.trim()} converted to Gregorian ${value || snipRes.gregorianValue}`;
      }
    }
    return { value: value || null, originalDateNote: note };
  };

  // --- A. PASSPORT PRIMARY RESOLUTION (Fields 1-8) ---
  const passportDocs = docsOf('Passport');
  if (passportDocs.length > 0) {
    const pDoc = passportDocs[0];
    const raw = (rawExtractionsByTempId[pDoc.tempId] || {}) as PassportVisualExtraction & {
      __error?: string;
    };
    const validated = crossValidatePassportVisualAndMrz(raw);
    const snippets =
      raw?.contextSnippets && typeof raw.contextSnippets === 'object'
        ? raw.contextSnippets
        : {};
    const rawDateNotes =
      raw?.originalDateNotes && typeof raw.originalDateNotes === 'object'
        ? raw.originalDateNotes
        : {};

    const keys: Array<keyof typeof validated> = [
      'passportNumber',
      'surname',
      'givenName',
      'nationality',
      'placeOfBirth',
      'dateOfBirth',
      'passportIssueDate',
      'passportExpiryDate',
    ];

    for (const k of keys) {
      const spec = FIELD_SPECS.find((s) => s.key === k)!;
      const res = validated[k];
      let finalVal = res.value;
      let dateNote: string | undefined;
      if (k === 'dateOfBirth' || k === 'passportIssueDate' || k === 'passportExpiryDate') {
        const audit = resolveDateWithAudit(raw[k], rawDateNotes[k], {
          contextSnippet: snippets[k],
          requireFullIso: true,
        });
        if (!finalVal && audit.value) {
          finalVal = audit.value;
        }
        dateNote = audit.originalDateNote;
        recordOriginalDateNote(k, dateNote);
      }

      if (finalVal) {
        emitField({
          key: k,
          numberLabel: spec.numberLabel,
          label: spec.label,
          group: 'passport',
          value: finalVal,
          confidence: res.confidence || 0.86,
          source_document: pDoc.fileName,
          source_type: 'primary',
          status: (res.confidence || 0.86) < 0.8 ? 'LOW_CONFIDENCE' : 'OK',
          contextSnippet: snippets[k],
          originalDateNote: dateNote,
        });
      } else {
        fields[k] = createEmptyErrorField(
          spec,
          raw.__error
            ? `Passport scan failed: ${raw.__error}`
            : res.conflictReason || 'Unreadable in primary passport'
        );
      }
    }
  }

  // --- B. APPLICATION FORM & CV/RESUME PRIMARY RESOLUTION (Fields 9-11 + Fallback parent names) ---
  const appDocs = docsOf('Application Form');
  const cvDocs = docs.filter(
    (d) =>
      (detectedTypesByTempId[d.tempId] || 'Other') !== 'Application Form' &&
      isResumeOrCvFilename(d.fileName)
  );
  const personalSourceDocs = [...appDocs, ...cvDocs];

  let appFormFatherName: { value: string; confidence: number; file: string; snippet?: string } | null = null;
  let appFormMotherName: { value: string; confidence: number; file: string; snippet?: string } | null = null;

  for (const sDoc of personalSourceDocs) {
    const raw = rawExtractionsByTempId[sDoc.tempId] || {};
    const conf = (raw.confidences as Record<string, number> | undefined) || {};
    const snippets = (raw.contextSnippets as Record<string, string> | undefined) || {};
    const srcType = sDoc.fileName && isResumeOrCvFilename(sDoc.fileName) && detectedTypesByTempId[sDoc.tempId] !== 'Application Form' ? 'fallback' : 'primary';

    if (!fields.phone.value) {
      const phone = normalizePhoneValue(raw.phone as string | undefined);
      if (phone) {
        const c = conf.phone ?? 0.9;
        emitField({
          key: 'phone',
          numberLabel: '9',
          label: 'Phone Number',
          group: 'contact',
          value: phone,
          confidence: c,
          source_document: sDoc.fileName,
          source_type: srcType,
          status: c < 0.8 ? 'LOW_CONFIDENCE' : 'OK',
          contextSnippet: snippets.phone,
        });
      }
    }

    if (!fields.address.value) {
      const address =
        typeof raw.address === 'string' && raw.address.trim()
          ? raw.address.trim().replace(/\s+/g, ' ').toUpperCase()
          : null;
      if (address) {
        const c = conf.address ?? 0.88;
        emitField({
          key: 'address',
          numberLabel: '11',
          label: 'Full Address',
          group: 'contact',
          value: address,
          confidence: c,
          source_document: sDoc.fileName,
          source_type: srcType,
          status: c < 0.8 ? 'LOW_CONFIDENCE' : 'OK',
          contextSnippet: snippets.address,
        });
      }
    }

    if (!fields.nationality.value && typeof raw.nationality === 'string' && raw.nationality.trim()) {
      emitField({
        key: 'nationality',
        numberLabel: '4',
        label: 'Nationality',
        group: 'passport',
        value: raw.nationality.trim().toUpperCase(),
        confidence: conf.nationality ?? 0.85,
        source_document: sDoc.fileName,
        source_type: srcType,
        status: 'OK',
      });
    }

    if (!fields.placeOfBirth.value && typeof raw.placeOfBirth === 'string' && raw.placeOfBirth.trim()) {
      emitField({
        key: 'placeOfBirth',
        numberLabel: '5',
        label: 'Place of Birth',
        group: 'passport',
        value: raw.placeOfBirth.trim().toUpperCase(),
        confidence: conf.placeOfBirth ?? 0.85,
        source_document: sDoc.fileName,
        source_type: srcType,
        status: 'OK',
      });
    }

    if (!fields.dateOfBirth.value && typeof raw.dateOfBirth === 'string') {
      const rawNotes = (raw.originalDateNotes as Record<string, string> | undefined) || {};
      const dobRes = resolveDateWithAudit(raw.dateOfBirth, rawNotes.dateOfBirth, {
        contextSnippet: snippets.dateOfBirth,
        requireFullIso: true,
      });
      if (dobRes.value) {
        recordOriginalDateNote('dateOfBirth', dobRes.originalDateNote);
        emitField({
          key: 'dateOfBirth',
          numberLabel: '6',
          label: 'Date of Birth',
          group: 'passport',
          value: dobRes.value,
          confidence: conf.dateOfBirth ?? 0.85,
          source_document: sDoc.fileName,
          source_type: srcType,
          status: 'OK',
          contextSnippet: snippets.dateOfBirth,
          originalDateNote: dobRes.originalDateNote,
        });
      }
    }

    if (!appFormFatherName && typeof raw.fatherName === 'string' && raw.fatherName.trim()) {
      appFormFatherName = {
        value: raw.fatherName.trim().toUpperCase(),
        confidence: conf.fatherName ?? 0.86,
        file: sDoc.fileName,
        snippet: snippets.fatherName,
      };
    }
    if (!appFormMotherName && typeof raw.motherName === 'string' && raw.motherName.trim()) {
      appFormMotherName = {
        value: raw.motherName.trim().toUpperCase(),
        confidence: conf.motherName ?? 0.86,
        file: sDoc.fileName,
        snippet: snippets.motherName,
      };
    }
  }

  // --- B2. EMAIL RESOLUTION (EXCLUSIVELY FROM UPLOADED .TXT FILENAME) ---
  const txtEmailCandidates: Array<{ email: string; fileName: string }> = [];
  for (const doc of docs) {
    const parsedEmail = extractEmailFromTextFilename(doc.fileName);
    if (parsedEmail) {
      txtEmailCandidates.push({ email: parsedEmail, fileName: doc.fileName });
    }
  }
  const uniqueTxtEmails = new Map<string, string[]>();
  for (const item of txtEmailCandidates) {
    const list = uniqueTxtEmails.get(item.email) || [];
    list.push(item.fileName);
    uniqueTxtEmails.set(item.email, list);
  }
  const emailSpec = FIELD_SPECS.find((s) => s.key === 'email')!;
  if (uniqueTxtEmails.size === 1) {
    const [resolvedEmail, fileNames] = Array.from(uniqueTxtEmails.entries())[0];
    emitField({
      key: 'email',
      numberLabel: emailSpec.numberLabel,
      label: emailSpec.label,
      group: emailSpec.group,
      value: resolvedEmail,
      confidence: 1.0,
      source_document: fileNames[0],
      source_type: 'primary',
      status: 'OK',
      contextSnippet: `Renamed .txt file: ${fileNames[0]}`,
    });
  } else if (uniqueTxtEmails.size > 1) {
    const candidates: FieldCandidate[] = Array.from(uniqueTxtEmails.entries()).map(
      ([email, fileNames]) => ({
        value: email,
        confidence: 0.9,
        source_document: fileNames[0],
        source_document_type: 'Other',
      })
    );
    fields.email = {
      key: 'email',
      numberLabel: emailSpec.numberLabel,
      label: emailSpec.label,
      group: emailSpec.group,
      value: null,
      confidence: 0.9,
      source_document: candidates.map((c) => c.source_document).join(', '),
      source_type: 'primary',
      status: 'CONFLICT',
      reason: `Multiple .txt files with different email filenames (${candidates.length})`,
      candidates,
    };
  } else {
    fields.email = createEmptyErrorField(
      emailSpec,
      'No .txt file with student email in filename uploaded'
    );
  }

  // --- C. PARENTS RESOLUTION (Priority 1: NID/Passport -> Priority 2: Application Form -> Priority 3: Other docs) ---
  const resolveParent = (
    prefix: 'father' | 'mother',
    numberLabel: string,
    idDocType: DocumentType,
    appFormName: { value: string; confidence: number; file: string; snippet?: string } | null
  ) => {
    const idDocs = docsOf(idDocType);
    const nameKey = `${prefix}Name`;
    const dobKey = `${prefix}Dob`;
    const idKey = `${prefix}IdOrPassport`;
    const titlePrefix = prefix === 'father' ? 'Father' : 'Mother';

    if (idDocs.length > 0) {
      const pDoc = idDocs[0];
      const raw = rawExtractionsByTempId[pDoc.tempId] || {};
      const conf = (raw.confidences as Record<string, number> | undefined) || {};
      const snippets = (raw.contextSnippets as Record<string, string> | undefined) || {};
      const tag: ParentSourceTag =
        raw.idDocumentKind === 'passport' ? 'passport' : 'nid';

      if (typeof raw.name === 'string' && raw.name.trim()) {
        const c = conf.name ?? 0.92;
        emitField({
          key: nameKey,
          numberLabel,
          label: `${titlePrefix} Name`,
          group: 'parents',
          value: raw.name.trim().toUpperCase(),
          confidence: c,
          source_document: pDoc.fileName,
          source_type: 'primary',
          status: c < 0.8 ? 'LOW_CONFIDENCE' : 'OK',
          parentSourceTag: tag,
          contextSnippet: snippets.name,
        });
      }

      const rawDateNotes =
        (raw.originalDateNotes as Record<string, string> | undefined) || {};
      const dobAudit = resolveDateWithAudit(raw.dateOfBirth, rawDateNotes.dateOfBirth, {
        contextSnippet: snippets.dateOfBirth,
        requireFullIso: true,
      });
      if (dobAudit.value) {
        const c = conf.dateOfBirth ?? 0.9;
        recordOriginalDateNote(dobKey, dobAudit.originalDateNote);
        emitField({
          key: dobKey,
          label: `${titlePrefix} Date of Birth`,
          group: 'parents',
          value: dobAudit.value,
          confidence: c,
          source_document: pDoc.fileName,
          source_type: 'primary',
          status: c < 0.8 ? 'LOW_CONFIDENCE' : 'OK',
          parentSourceTag: tag,
          contextSnippet: snippets.dateOfBirth,
          originalDateNote: dobAudit.originalDateNote,
        });
      }

      if (typeof raw.idOrPassportNumber === 'string' && raw.idOrPassportNumber.trim()) {
        const c = conf.idOrPassportNumber ?? 0.9;
        emitField({
          key: idKey,
          label: `${titlePrefix} NID / Passport No.`,
          group: 'parents',
          value: raw.idOrPassportNumber.trim().toUpperCase(),
          confidence: c,
          source_document: pDoc.fileName,
          source_type: 'primary',
          status: c < 0.8 ? 'LOW_CONFIDENCE' : 'OK',
          parentSourceTag: tag,
          contextSnippet: snippets.idOrPassportNumber,
        });
      }
      return;
    }

    // Priority 2: Application Form (name only; DOB/ID stay empty flagged "Not provided")
    if (appFormName) {
      emitField({
        key: nameKey,
        numberLabel,
        label: `${titlePrefix} Name`,
        group: 'parents',
        value: appFormName.value,
        confidence: appFormName.confidence,
        source_document: appFormName.file,
        source_type: 'primary',
        status: appFormName.confidence < 0.8 ? 'LOW_CONFIDENCE' : 'OK',
        parentSourceTag: 'application_form',
        contextSnippet: appFormName.snippet,
      });
      fields[dobKey] = {
        ...fields[dobKey],
        value: null,
        status: 'LOW_CONFIDENCE',
        reason: 'Not provided (no parent NID/Passport uploaded)',
        parentSourceTag: 'application_form',
      };
      fields[idKey] = {
        ...fields[idKey],
        value: null,
        status: 'LOW_CONFIDENCE',
        reason: 'Not provided (no parent NID/Passport uploaded)',
        parentSourceTag: 'application_form',
      };
    }
  };

  resolveParent('father', '12', 'Father NID/Passport', appFormFatherName);
  resolveParent('mother', '13', 'Mother NID/Passport', appFormMotherName);

  // --- D. EDUCATION PRIMARY RESOLUTION (Fields 14-16: Masters > Honours/Bachelor > Diploma > Senior High/A-Level > Junior High/O-Level) ---
  const eduDocs = docsOf('Transcript', 'Certificate');
  let explicitStartDate: string | null = null;
  let explicitEndDate: string | null = null;
  let detectedEduLevel: EducationLevelKey = 'unknown';
  let eduSourceDocName = '';

  const isGenericBoardOrMinistry = (name: string): boolean =>
    /(ministry|ministere|minist[eè]re|examination|exam\s*board|education\s*board|board\s*of\s*intermediate|national\s*center|direction\s*des\s*examens|cambridge\s+international|university\s+of\s+cambridge|pearson\s+edexcel)/i.test(
      name
    );

  const cleanSchoolName = (rawVal: unknown): string => {
    if (typeof rawVal !== 'string') return '';
    return rawVal
      .trim()
      .replace(/^of\s+(?=[a-z0-9])/i, '')
      .replace(/\s+/g, ' ')
      .toUpperCase();
  };

  const sanitizeSubjectMajor = (rawVal: unknown): string => {
    if (typeof rawVal !== 'string') return '';
    const cleaned = rawVal.trim().replace(/\s+/g, ' ').toUpperCase();
    if (
      !cleaned ||
      cleaned === 'N/A' ||
      cleaned === 'NA' ||
      cleaned === 'NONE' ||
      cleaned === 'NULL' ||
      cleaned === 'NOT FOUND' ||
      cleaned === 'NOT SPECIFIED' ||
      cleaned === 'UNKNOWN' ||
      cleaned === '-' ||
      cleaned === '—'
    ) {
      return '';
    }
    return cleaned;
  };

  const inferDocEducationLevel = (
    eDoc: DocumentInputPayload,
    raw: Record<string, unknown>
  ): EducationLevelKey => {
    const rawStr = typeof raw.educationLevel === 'string' ? raw.educationLevel : '';
    const fromRaw = normalizeEducationLevel(rawStr);
    const fromDiploma = normalizeEducationLevel(
      typeof raw.diplomaReceived === 'string' ? raw.diplomaReceived : ''
    );
    const fromName = normalizeEducationLevel(eDoc.fileName);

    const fLower = eDoc.fileName.toLowerCase();
    if (/(\bmasters?\b|\bm\.?sc\b|\bmba\b|\bmphil\b)/i.test(fLower)) return 'master';
    if (/(\bhonou?rs\b|\bbachelor\b|\bb\.?sc\b|\bb\.?eng\b|\bbba\b)/i.test(fLower)) return 'bachelor';
    if (/(\ba[\s-]*level\b|\bas[\s-]*level\b|\bhsc\b|senior\s*high|terminale|baccalaur)/i.test(fLower)) {
      return 'senior_high';
    }
    if (/(\bo[\s-]*level\b|\bigcse\b|\bgcse\b|\bssc\b|junior\s*high|middle\s*school|matric)/i.test(fLower)) {
      return 'junior_high';
    }

    if (fromRaw !== 'unknown') return fromRaw;
    if (fromDiploma !== 'unknown') return fromDiploma;
    return fromName;
  };

  const validEduDocs = eduDocs
    .filter((eDoc) => {
      const raw = rawExtractionsByTempId[eDoc.tempId] || {};
      return !(
        raw.docCategory === 'english_proficiency' ||
        raw.docCategory === 'csca_score_report' ||
        raw.docCategory === 'chinese_study_certificate' ||
        raw.docCategory === 'chinese_visa' ||
        raw.docCategory === 'medical' ||
        raw.docCategory === 'non_criminal' ||
        isEnglishProficiencyFilename(eDoc.fileName) ||
        isCscaScoreFilename(eDoc.fileName) ||
        isChineseStudyCertificateFilename(eDoc.fileName) ||
        isChineseVisaFilename(eDoc.fileName) ||
        isMedicalFilename(eDoc.fileName) ||
        isNonCriminalFilename(eDoc.fileName) ||
        Boolean(raw.chineseStudyCertificate && typeof raw.chineseStudyCertificate === 'object') ||
        Boolean(raw.chineseVisa && typeof raw.chineseVisa === 'object')
      );
    })
    .map((doc) => {
      const raw = rawExtractionsByTempId[doc.tempId] || {};
      const level = inferDocEducationLevel(doc, raw);
      const inst = cleanSchoolName(raw.institutionName);
      const hasRealSchool = Boolean(inst) && !isGenericBoardOrMinistry(inst);
      return {
        doc,
        raw,
        level,
        rank: EDUCATION_LEVEL_RANK[level] ?? 0,
        inst,
        hasRealSchool,
      };
    })
    .sort((a, b) => {
      if (b.rank !== a.rank) return b.rank - a.rank;
      if (a.hasRealSchool !== b.hasRealSchool) return a.hasRealSchool ? -1 : 1;
      return 0;
    });

  interface EduTierRecord {
    level: EducationLevelKey;
    institutionName: string;
    institutionSource: string;
    institutionConfidence: number;
    institutionSnippet?: string;
    subjectMajor: string;
    majorSource: string;
    majorConfidence: number;
    majorSnippet?: string;
    explicitStartDate: string | null;
    explicitEndDate: string | null;
    explicitDurationText: string;
    originalDateNote?: string;
    sourceDocName: string;
    fromCertOrTranscript: boolean;
  }

  const tierRecords: Partial<Record<EducationLevelKey, EduTierRecord>> = {};
  const ensureTier = (level: EducationLevelKey): EduTierRecord => {
    if (!tierRecords[level]) {
      tierRecords[level] = {
        level,
        institutionName: '',
        institutionSource: '',
        institutionConfidence: 0,
        subjectMajor: '',
        majorSource: '',
        majorConfidence: 0,
        explicitStartDate: null,
        explicitEndDate: null,
        explicitDurationText: '',
        sourceDocName: '',
        fromCertOrTranscript: false,
      };
    }
    return tierRecords[level]!;
  };

  for (const item of validEduDocs) {
    const { doc, raw, level, inst } = item;
    const targetLevel: EducationLevelKey = level === 'unknown' ? 'senior_high' : level;
    const tier = ensureTier(targetLevel);
    tier.fromCertOrTranscript = true;
    const conf = (raw.confidences as Record<string, number> | undefined) || {};
    const snippets = (raw.contextSnippets as Record<string, string> | undefined) || {};
    const rawDateNotes = (raw.originalDateNotes as Record<string, string> | undefined) || {};

    if (inst) {
      const shouldReplace =
        !tier.institutionName ||
        (isGenericBoardOrMinistry(tier.institutionName) && !isGenericBoardOrMinistry(inst));
      if (shouldReplace) {
        tier.institutionName = inst;
        tier.institutionSource = doc.fileName;
        tier.institutionConfidence = conf.institutionName ?? 0.9;
        tier.institutionSnippet = snippets.institutionName;
      }
    }

    const maj = sanitizeSubjectMajor(raw.subjectMajor);
    if (maj && !tier.subjectMajor) {
      tier.subjectMajor = maj;
      tier.majorSource = doc.fileName;
      tier.majorConfidence = conf.subjectMajor ?? 0.9;
      tier.majorSnippet = snippets.subjectMajor;
    }

    const startAudit = resolveDateWithAudit(raw.explicitStartDate, rawDateNotes.explicitStartDate, {
      contextSnippet: snippets.explicitStartDate,
      dateRole: 'start',
      requireFullIso: true,
    });
    const endAudit = resolveDateWithAudit(
      raw.graduationOrEndDate,
      rawDateNotes.graduationOrEndDate,
      {
        contextSnippet: snippets.graduationOrEndDate,
        dateRole: 'end',
        requireFullIso: false,
      }
    );

    const rawStart = startAudit.value;
    const rawEnd = normalizeFlexibleCompletionDate(
      endAudit.value || (typeof raw.graduationOrEndDate === 'string' ? raw.graduationOrEndDate : undefined),
      {
        countryHint: earlyCountryHint,
        companionRefs: companionCalendarRefs,
        contextSnippet: snippets.graduationOrEndDate,
        dateRole: 'end',
      }
    );
    const minDaysRequired = targetLevel === 'master' || targetLevel === 'phd' ? 270 : 500;
    const validStart =
      rawStart && rawEnd && (Date.parse(rawEnd) - Date.parse(rawStart)) / 86400000 >= minDaysRequired
        ? rawStart
        : null;

    if (!tier.explicitStartDate && validStart) {
      tier.explicitStartDate = validStart;
    }
    if (!tier.explicitEndDate && rawEnd) {
      tier.explicitEndDate = rawEnd;
    }
    const combinedTierNote = [startAudit.originalDateNote, endAudit.originalDateNote]
      .filter(Boolean)
      .join('; ');
    if (combinedTierNote && !tier.originalDateNote) {
      tier.originalDateNote = combinedTierNote;
      recordOriginalDateNote(`${targetLevel}_graduation`, combinedTierNote);
    }
    if (!tier.sourceDocName) {
      tier.sourceDocName = doc.fileName;
    }
  }

  // Merge Application Form / CV per-tier education entries (backfilling missing cert school names or adding missing tiers)
  const formTierKeys: Array<{
    level: EducationLevelKey;
    nameKey: string;
    durKey: string;
    majorKey: string;
  }> = [
    { level: 'master', nameKey: 'masterName', durKey: 'masterDuration', majorKey: 'masterMajor' },
    { level: 'bachelor', nameKey: 'bachelorName', durKey: 'bachelorDuration', majorKey: 'bachelorMajor' },
    { level: 'senior_high', nameKey: 'seniorHighName', durKey: 'seniorHighDuration', majorKey: 'seniorHighMajor' },
    { level: 'junior_high', nameKey: 'juniorHighName', durKey: 'juniorHighDuration', majorKey: 'juniorHighMajor' },
  ];

  for (const spec of formTierKeys) {
    let fName = '';
    let fDur = '';
    let fDurNote = '';
    let fMaj = '';
    let fSource = '';
    for (const sDoc of personalSourceDocs) {
      const raw = rawExtractionsByTempId[sDoc.tempId] || {};
      const snippets = (raw.contextSnippets as Record<string, string> | undefined) || {};
      const rawNotes = (raw.originalDateNotes as Record<string, string> | undefined) || {};
      if (!fName) {
        const cand = cleanSchoolName(raw[spec.nameKey]);
        if (cand) {
          fName = cand;
          fSource = sDoc.fileName;
        }
      }
      if (!fDur && typeof raw[spec.durKey] === 'string' && raw[spec.durKey]?.toString().trim()) {
        const durNormalized = normalizeStudyDurationCalendar(raw[spec.durKey]!.toString(), {
          countryHint: earlyCountryHint,
          companionRefs: companionCalendarRefs,
          contextSnippet: snippets[spec.durKey],
        });
        fDur = (durNormalized.duration || raw[spec.durKey]!.toString())
          .trim()
          .replace(/\s+/g, ' ')
          .toUpperCase();
        const combinedDurNote =
          durNormalized.notes.join('; ') ||
          (typeof rawNotes[spec.durKey] === 'string' ? rawNotes[spec.durKey] : '');
        if (combinedDurNote) {
          fDurNote = combinedDurNote;
        }
        if (!fSource) fSource = sDoc.fileName;
      }
      if (!fMaj) {
        const maj = sanitizeSubjectMajor(raw[spec.majorKey]);
        if (maj) fMaj = maj;
      }
    }
    if (fName || fDur || fMaj) {
      const tier = ensureTier(spec.level);
      if (fName && (!tier.institutionName || isGenericBoardOrMinistry(tier.institutionName))) {
        tier.institutionName = fName;
        tier.institutionSource = fSource || 'Application Form / CV';
        tier.institutionConfidence = 0.85;
      }
      if (fDur && !tier.explicitDurationText) {
        tier.explicitDurationText = fDur;
      }
      if (fDurNote && !tier.originalDateNote) {
        tier.originalDateNote = fDurNote;
        recordOriginalDateNote(`${spec.level}_duration`, fDurNote);
      }
      if (fMaj && !tier.subjectMajor) {
        tier.subjectMajor = fMaj;
        tier.majorSource = fSource || 'Application Form / CV';
        tier.majorConfidence = 0.84;
      }
      if (!tier.sourceDocName && fSource) {
        tier.sourceDocName = fSource;
      }
    }
  }

  // If senior_high cert was board-only/missing school name while junior_high cert/form in the same school system has a real high school/college name
  if (
    tierRecords.senior_high &&
    (!tierRecords.senior_high.institutionName ||
      isGenericBoardOrMinistry(tierRecords.senior_high.institutionName)) &&
    tierRecords.junior_high?.institutionName &&
    !isGenericBoardOrMinistry(tierRecords.junior_high.institutionName) &&
    !tierRecords.master &&
    !tierRecords.bachelor
  ) {
    tierRecords.senior_high.institutionName = tierRecords.junior_high.institutionName;
    tierRecords.senior_high.institutionSource = tierRecords.junior_high.institutionSource;
    tierRecords.senior_high.institutionConfidence = Math.min(
      0.85,
      tierRecords.junior_high.institutionConfidence || 0.85
    );
  }

  const orderedTiersDesc: EducationLevelKey[] = [
    'phd',
    'master',
    'bachelor',
    'diploma',
    'senior_high',
    'junior_high',
  ];

  const primaryTierKey =
    orderedTiersDesc.find((lvl) => tierRecords[lvl]?.fromCertOrTranscript) ||
    orderedTiersDesc.find(
      (lvl) =>
        Boolean(tierRecords[lvl]?.institutionName) ||
        Boolean(tierRecords[lvl]?.explicitDurationText) ||
        Boolean(tierRecords[lvl]?.explicitEndDate)
    ) ||
    'unknown';

  const primaryTier = primaryTierKey !== 'unknown' ? tierRecords[primaryTierKey] : undefined;
  if (primaryTier) {
    detectedEduLevel = primaryTier.level;
    eduSourceDocName = primaryTier.institutionSource || primaryTier.sourceDocName;
    explicitStartDate = primaryTier.explicitStartDate;
    explicitEndDate = primaryTier.explicitEndDate;

    if (primaryTier.institutionName) {
      const c = primaryTier.institutionConfidence || 0.9;
      emitField({
        key: 'institutionName',
        numberLabel: '14',
        label: 'School / University',
        group: 'education',
        value: primaryTier.institutionName,
        confidence: c,
        source_document: primaryTier.institutionSource || primaryTier.sourceDocName || 'Certificate',
        source_type: primaryTier.fromCertOrTranscript ? 'primary' : 'fallback',
        status: c < 0.8 ? 'LOW_CONFIDENCE' : 'OK',
        contextSnippet: primaryTier.institutionSnippet,
      });
    }

    if (primaryTier.subjectMajor) {
      const c = primaryTier.majorConfidence || 0.9;
      emitField({
        key: 'subjectMajor',
        numberLabel: '15',
        label: 'Subject / Major',
        group: 'education',
        value: primaryTier.subjectMajor,
        confidence: c,
        source_document: primaryTier.majorSource || primaryTier.sourceDocName || 'Certificate',
        source_type: primaryTier.fromCertOrTranscript ? 'primary' : 'fallback',
        status: c < 0.8 ? 'LOW_CONFIDENCE' : 'OK',
        contextSnippet: primaryTier.majorSnippet,
      });
    }

    if (!explicitStartDate && !explicitEndDate && primaryTier.explicitDurationText) {
      emitField({
        key: 'duration',
        numberLabel: '16',
        label: 'Duration',
        group: 'education',
        value: primaryTier.explicitDurationText.replace(/\s+TO\s+/gi, ' to '),
        confidence: 0.86,
        source_document: primaryTier.sourceDocName || 'Application Form / CV',
        source_type: 'fallback',
        status: 'OK',
        originalDateNote: primaryTier.originalDateNote,
      });
    }
  }

  // --- E. OTHER DOCS METADATA, COMPLIANCE VALIDITY (MEDICAL / NON-CRIMINAL), ENGLISH PROFICIENCY, CSCA, CHINA STUDY CERT & VISA ---
  const referenceDateIso = callbacks.referenceDateIso || getTodayIsoDate();
  const validityByKind = new Map<ComplianceDocKind, DocumentValidityRecord>();
  const englishCandidates: EnglishProficiencyRecord[] = [];
  const cscaCandidates: CscaScoreReportRecord[] = [];
  const chineseStudyCandidates: ChineseStudyCertificateRecord[] = [];
  const chineseVisaCandidates: ChineseVisaRecord[] = [];

  for (const oDoc of docs) {
    const oType = detectedTypesByTempId[oDoc.tempId] || 'Other';
    const raw = rawExtractionsByTempId[oDoc.tempId] || {};
    const rawCategory =
      typeof raw.docCategory === 'string' ? raw.docCategory.trim().toLowerCase() : '';
    const isMedicalDoc = rawCategory === 'medical' || isMedicalFilename(oDoc.fileName);
    const isNonCriminalDoc =
      rawCategory === 'non_criminal' || isNonCriminalFilename(oDoc.fileName);
    const isEnglishDoc =
      rawCategory === 'english_proficiency' ||
      isEnglishProficiencyFilename(oDoc.fileName) ||
      Boolean(raw.englishProficiency && typeof raw.englishProficiency === 'object');
    const isCscaDoc =
      rawCategory === 'csca_score_report' ||
      isCscaScoreFilename(oDoc.fileName) ||
      Boolean(raw.cscaScoreReport && typeof raw.cscaScoreReport === 'object');
    const isChineseStudyDoc =
      rawCategory === 'chinese_study_certificate' ||
      isChineseStudyCertificateFilename(oDoc.fileName) ||
      Boolean(raw.chineseStudyCertificate && typeof raw.chineseStudyCertificate === 'object');
    const isChineseVisaDoc =
      rawCategory === 'chinese_visa' ||
      isChineseVisaFilename(oDoc.fileName) ||
      Boolean(raw.chineseVisa && typeof raw.chineseVisa === 'object');

    const snippets = (raw.contextSnippets as Record<string, string> | undefined) || {};
    const rawDateNotes = (raw.originalDateNotes as Record<string, string> | undefined) || {};
    const docOriginalNotes: Record<string, string> = {};
    for (const [nk, nv] of Object.entries(rawDateNotes)) {
      if (typeof nv === 'string' && nv.trim()) {
        docOriginalNotes[nk] = nv.trim();
        recordOriginalDateNote(`${oDoc.fileName}:${nk}`, nv.trim());
      }
    }

    const issueRes = resolveDateWithAudit(raw.issueDate, rawDateNotes.issueDate, {
      contextSnippet: snippets.issueDate,
    });
    if (issueRes.originalDateNote) {
      docOriginalNotes.issueDate = issueRes.originalDateNote;
      recordOriginalDateNote(`${oDoc.fileName}:issueDate`, issueRes.originalDateNote);
    }
    const issueDateIso =
      issueRes.value || (typeof raw.issueDate === 'string' ? raw.issueDate.trim() : '');

    const expiryRes = resolveDateWithAudit(raw.expiryDate, rawDateNotes.expiryDate, {
      contextSnippet: snippets.expiryDate,
    });
    if (expiryRes.originalDateNote) {
      docOriginalNotes.expiryDate = expiryRes.originalDateNote;
      recordOriginalDateNote(`${oDoc.fileName}:expiryDate`, expiryRes.originalDateNote);
    }
    const expiryDateIso =
      expiryRes.value || (typeof raw.expiryDate === 'string' ? raw.expiryDate.trim() : '');

    const dobOtherRes = resolveDateWithAudit(raw.dateOfBirth, rawDateNotes.dateOfBirth, {
      contextSnippet: snippets.dateOfBirth,
      requireFullIso: true,
    });
    if (dobOtherRes.originalDateNote) {
      docOriginalNotes.dateOfBirth = dobOtherRes.originalDateNote;
      recordOriginalDateNote(`${oDoc.fileName}:dateOfBirth`, dobOtherRes.originalDateNote);
    }
    const dobOtherIso =
      dobOtherRes.value ||
      (typeof raw.dateOfBirth === 'string' ? raw.dateOfBirth.trim() : undefined);

    const validityMonthsNum =
      typeof raw.validityMonths === 'number' && Number.isFinite(raw.validityMonths)
        ? raw.validityMonths
        : undefined;

    if (isMedicalDoc || isNonCriminalDoc) {
      const kind: ComplianceDocKind = isMedicalDoc ? 'medical' : 'non_criminal';
      const compCfg = getRuntimeCrmConfig().compliance;
      const defaultMonths =
        kind === 'medical'
          ? compCfg.defaultMedicalValidityMonths
          : compCfg.defaultNonCriminalValidityMonths;
      const alertMonths =
        kind === 'medical' ? compCfg.medicalAlertMonths : compCfg.nonCriminalAlertMonths;
      const evaluated = evaluateDocumentValidity({
        docKind: kind,
        fileName: oDoc.fileName,
        issueDate: issueDateIso || null,
        expiryDate: expiryDateIso || null,
        validityMonths: validityMonthsNum ?? defaultMonths,
        referenceDateIso,
        alertMonths,
      });
      const existing = validityByKind.get(kind);
      if (
        !existing ||
        (existing.status === 'date_missing' && evaluated.status !== 'date_missing') ||
        (!existing.expiryDate && Boolean(evaluated.expiryDate))
      ) {
        validityByKind.set(kind, evaluated);
      }
    }

    let parsedEnglish: EnglishProficiencyRecord | null = null;
    if (isEnglishDoc) {
      parsedEnglish = normalizeEnglishProficiencyRecord(raw, oDoc.fileName);
      if (parsedEnglish) {
        const engTestRes = resolveDateWithAudit(parsedEnglish.testDate, rawDateNotes.testDate, {
          contextSnippet: snippets.testDate,
        });
        if (engTestRes.originalDateNote) {
          docOriginalNotes.testDate = engTestRes.originalDateNote;
          recordOriginalDateNote(`${oDoc.fileName}:testDate`, engTestRes.originalDateNote);
        }
        const engExpRes = resolveDateWithAudit(parsedEnglish.expiryDate, rawDateNotes.expiryDate, {
          contextSnippet: snippets.expiryDate,
        });
        if (engExpRes.originalDateNote) {
          docOriginalNotes.expiryDate = engExpRes.originalDateNote;
          recordOriginalDateNote(`${oDoc.fileName}:expiryDate`, engExpRes.originalDateNote);
        }
        parsedEnglish.testDate = engTestRes.value || parsedEnglish.testDate || issueDateIso;
        parsedEnglish.expiryDate = engExpRes.value || parsedEnglish.expiryDate || expiryDateIso;
        englishCandidates.push(parsedEnglish);
      }
    }

    let parsedCsca: CscaScoreReportRecord | null = null;
    if (isCscaDoc) {
      parsedCsca = normalizeCscaScoreReportRecord(raw, oDoc.fileName);
      if (parsedCsca) {
        const cscaTestRes = resolveDateWithAudit(parsedCsca.testDate, rawDateNotes.testDate, {
          contextSnippet: snippets.testDate,
        });
        const cscaIssueRes = resolveDateWithAudit(parsedCsca.issueDate, rawDateNotes.issueDate, {
          contextSnippet: snippets.issueDate,
        });
        const cscaDobRes = resolveDateWithAudit(parsedCsca.dateOfBirth, rawDateNotes.dateOfBirth, {
          contextSnippet: snippets.dateOfBirth,
          requireFullIso: true,
        });
        if (cscaTestRes.originalDateNote) docOriginalNotes.testDate = cscaTestRes.originalDateNote;
        if (cscaIssueRes.originalDateNote) docOriginalNotes.issueDate = cscaIssueRes.originalDateNote;
        if (cscaDobRes.originalDateNote) docOriginalNotes.dateOfBirth = cscaDobRes.originalDateNote;
        parsedCsca.testDate = cscaTestRes.value || parsedCsca.testDate;
        parsedCsca.issueDate = cscaIssueRes.value || parsedCsca.issueDate || issueDateIso;
        parsedCsca.dateOfBirth = cscaDobRes.value || parsedCsca.dateOfBirth;
        cscaCandidates.push(parsedCsca);
      }
    }

    let parsedChineseStudy: ChineseStudyCertificateRecord | null = null;
    if (isChineseStudyDoc) {
      parsedChineseStudy = normalizeChineseStudyCertificateRecord(raw, oDoc.fileName);
      if (parsedChineseStudy) {
        const enrollRes = resolveDateWithAudit(
          parsedChineseStudy.enrollmentDate,
          rawDateNotes.enrollmentDate,
          { contextSnippet: snippets.enrollmentDate, dateRole: 'start' }
        );
        const gradRes = resolveDateWithAudit(
          parsedChineseStudy.expectedGraduationDate,
          rawDateNotes.expectedGraduationDate,
          { contextSnippet: snippets.expectedGraduationDate, dateRole: 'end' }
        );
        const csIssueRes = resolveDateWithAudit(
          parsedChineseStudy.issueDate,
          rawDateNotes.issueDate,
          { contextSnippet: snippets.issueDate }
        );
        if (enrollRes.originalDateNote) docOriginalNotes.enrollmentDate = enrollRes.originalDateNote;
        if (gradRes.originalDateNote) docOriginalNotes.expectedGraduationDate = gradRes.originalDateNote;
        if (csIssueRes.originalDateNote) docOriginalNotes.issueDate = csIssueRes.originalDateNote;
        parsedChineseStudy.enrollmentDate = enrollRes.value || parsedChineseStudy.enrollmentDate;
        parsedChineseStudy.expectedGraduationDate =
          gradRes.value || parsedChineseStudy.expectedGraduationDate;
        parsedChineseStudy.issueDate =
          csIssueRes.value || parsedChineseStudy.issueDate || issueDateIso;
        if (parsedChineseStudy.studyDuration) {
          const sdNorm = normalizeStudyDurationCalendar(parsedChineseStudy.studyDuration, {
            countryHint: earlyCountryHint,
            companionRefs: companionCalendarRefs,
          });
          if (sdNorm.duration) parsedChineseStudy.studyDuration = sdNorm.duration;
          if (sdNorm.notes.length > 0) docOriginalNotes.studyDuration = sdNorm.notes.join('; ');
        } else if (parsedChineseStudy.enrollmentDate && parsedChineseStudy.expectedGraduationDate) {
          parsedChineseStudy.studyDuration = `${parsedChineseStudy.enrollmentDate} TO ${parsedChineseStudy.expectedGraduationDate}`;
        }
        chineseStudyCandidates.push(parsedChineseStudy);
      }
    }

    let parsedChineseVisa: ChineseVisaRecord | null = null;
    if (isChineseVisaDoc) {
      parsedChineseVisa = normalizeChineseVisaRecord(raw, oDoc.fileName);
      if (parsedChineseVisa) {
        const cvIssueRes = resolveDateWithAudit(parsedChineseVisa.issueDate, rawDateNotes.issueDate, {
          contextSnippet: snippets.issueDate,
        });
        const cvExpRes = resolveDateWithAudit(parsedChineseVisa.expiryDate, rawDateNotes.expiryDate, {
          contextSnippet: snippets.expiryDate,
        });
        if (cvIssueRes.originalDateNote) docOriginalNotes.issueDate = cvIssueRes.originalDateNote;
        if (cvExpRes.originalDateNote) docOriginalNotes.expiryDate = cvExpRes.originalDateNote;
        parsedChineseVisa.issueDate =
          cvIssueRes.value || parsedChineseVisa.issueDate || issueDateIso;
        parsedChineseVisa.expiryDate =
          cvExpRes.value || parsedChineseVisa.expiryDate || expiryDateIso;
        chineseVisaCandidates.push(parsedChineseVisa);
      }
    }

    if (
      oType !== 'Birth Certificate' &&
      oType !== 'Bank Certificate' &&
      oType !== 'Other' &&
      !parsedChineseStudy &&
      !parsedChineseVisa
    ) {
      continue;
    }

    const docAuditSummary = Object.values(docOriginalNotes).filter(Boolean).join('; ');
    otherMetadata.push({
      fileName: oDoc.fileName,
      documentType: oType,
      docCategory:
        rawCategory ||
        (isMedicalDoc
          ? 'medical'
          : isNonCriminalDoc
          ? 'non_criminal'
          : isEnglishDoc
          ? 'english_proficiency'
          : isCscaDoc
          ? 'csca_score_report'
          : isChineseStudyDoc
          ? 'chinese_study_certificate'
          : isChineseVisaDoc
          ? 'chinese_visa'
          : undefined),
      personName: typeof raw.personName === 'string' ? raw.personName : undefined,
      dateOfBirth: dobOtherIso,
      accountHolder: typeof raw.accountHolder === 'string' ? raw.accountHolder : undefined,
      balance: typeof raw.balance === 'string' ? raw.balance : undefined,
      issueDate: issueDateIso || undefined,
      expiryDate: expiryDateIso || undefined,
      validityMonths: validityMonthsNum ?? null,
      englishProficiency: parsedEnglish || undefined,
      cscaScoreReport: parsedCsca || undefined,
      chineseStudyCertificate: parsedChineseStudy || undefined,
      chineseVisa: parsedChineseVisa || undefined,
      ...(docAuditSummary ? { original_date_note: docAuditSummary } : {}),
      ...(Object.keys(docOriginalNotes).length > 0 ? { originalDateNotes: docOriginalNotes } : {}),
    });

    if (parsedChineseVisa?.passportNumber && !fields.passportNumber.value) {
      emitField({
        key: 'passportNumber',
        numberLabel: '1',
        label: 'Passport Number',
        group: 'passport',
        value: parsedChineseVisa.passportNumber.trim().toUpperCase(),
        confidence: 0.85,
        source_document: oDoc.fileName,
        source_type: 'fallback',
        status: 'OK',
      });
    }

    if (parsedCsca) {
      if (!fields.passportNumber.value && parsedCsca.passportNumber) {
        emitField({
          key: 'passportNumber',
          numberLabel: '1',
          label: 'Passport Number',
          group: 'passport',
          value: parsedCsca.passportNumber.trim().toUpperCase(),
          confidence: 0.85,
          source_document: oDoc.fileName,
          source_type: 'fallback',
          status: 'OK',
        });
      }
      if (!fields.dateOfBirth.value && parsedCsca.dateOfBirth) {
        const dobIso = normalizeIsoDate(parsedCsca.dateOfBirth);
        if (dobIso) {
          emitField({
            key: 'dateOfBirth',
            numberLabel: '6',
            label: 'Date of Birth',
            group: 'passport',
            value: dobIso,
            confidence: 0.85,
            source_document: oDoc.fileName,
            source_type: 'fallback',
            status: 'OK',
          });
        }
      }
      if (!fields.nationality.value && parsedCsca.nationality) {
        emitField({
          key: 'nationality',
          numberLabel: '4',
          label: 'Nationality',
          group: 'passport',
          value: parsedCsca.nationality.trim().toUpperCase(),
          confidence: 0.82,
          source_document: oDoc.fileName,
          source_type: 'fallback',
          status: 'OK',
        });
      }
    }

    if (!fields.phone.value) {
      const otherPhone = normalizePhoneValue(raw.phone as string | undefined);
      if (otherPhone) {
        emitField({
          key: 'phone',
          numberLabel: '9',
          label: 'Phone Number',
          group: 'contact',
          value: otherPhone,
          confidence: 0.82,
          source_document: oDoc.fileName,
          source_type: 'fallback',
          status: 'OK',
        });
      }
    }

    if (!fields.address.value && typeof raw.address === 'string' && raw.address.trim()) {
      emitField({
        key: 'address',
        numberLabel: '11',
        label: 'Full Address',
        group: 'contact',
        value: raw.address.trim().replace(/\s+/g, ' ').toUpperCase(),
        confidence: 0.82,
        source_document: oDoc.fileName,
        source_type: 'fallback',
        status: 'OK',
      });
    }

    if (!fields.fatherName.value && typeof raw.fatherName === 'string' && raw.fatherName.trim()) {
      emitField({
        key: 'fatherName',
        numberLabel: '12',
        label: 'Father Name',
        group: 'parents',
        value: raw.fatherName.trim().toUpperCase(),
        confidence: 0.84,
        source_document: oDoc.fileName,
        source_type: 'fallback',
        status: 'OK',
        parentSourceTag: 'other_document',
      });
    }
    if (!fields.motherName.value && typeof raw.motherName === 'string' && raw.motherName.trim()) {
      emitField({
        key: 'motherName',
        numberLabel: '13',
        label: 'Mother Name',
        group: 'parents',
        value: raw.motherName.trim().toUpperCase(),
        confidence: 0.84,
        source_document: oDoc.fileName,
        source_type: 'fallback',
        status: 'OK',
        parentSourceTag: 'other_document',
      });
    }
    if (!fields.fatherDob.value && typeof raw.fatherDob === 'string') {
      const fDobRes = resolveDateWithAudit(raw.fatherDob, rawDateNotes.fatherDob, {
        contextSnippet: snippets.fatherDob,
        requireFullIso: true,
      });
      if (fDobRes.value) {
        recordOriginalDateNote('fatherDob', fDobRes.originalDateNote);
        emitField({
          key: 'fatherDob',
          label: 'Father Date of Birth',
          group: 'parents',
          value: fDobRes.value,
          confidence: 0.8,
          source_document: oDoc.fileName,
          source_type: 'fallback',
          status: 'OK',
          parentSourceTag: 'other_document',
          originalDateNote: fDobRes.originalDateNote,
        });
      }
    }
    if (!fields.motherDob.value && typeof raw.motherDob === 'string') {
      const mDobRes = resolveDateWithAudit(raw.motherDob, rawDateNotes.motherDob, {
        contextSnippet: snippets.motherDob,
        requireFullIso: true,
      });
      if (mDobRes.value) {
        recordOriginalDateNote('motherDob', mDobRes.originalDateNote);
        emitField({
          key: 'motherDob',
          label: 'Mother Date of Birth',
          group: 'parents',
          value: mDobRes.value,
          confidence: 0.8,
          source_document: oDoc.fileName,
          source_type: 'fallback',
          status: 'OK',
          parentSourceTag: 'other_document',
          originalDateNote: mDobRes.originalDateNote,
        });
      }
    }
    if (!fields.fatherIdOrPassport.value && typeof raw.fatherIdOrPassport === 'string' && raw.fatherIdOrPassport.trim()) {
      emitField({
        key: 'fatherIdOrPassport',
        label: 'Father NID / Passport No.',
        group: 'parents',
        value: raw.fatherIdOrPassport.trim().toUpperCase(),
        confidence: 0.8,
        source_document: oDoc.fileName,
        source_type: 'fallback',
        status: 'OK',
        parentSourceTag: 'other_document',
      });
    }
    if (!fields.motherIdOrPassport.value && typeof raw.motherIdOrPassport === 'string' && raw.motherIdOrPassport.trim()) {
      emitField({
        key: 'motherIdOrPassport',
        label: 'Mother NID / Passport No.',
        group: 'parents',
        value: raw.motherIdOrPassport.trim().toUpperCase(),
        confidence: 0.8,
        source_document: oDoc.fileName,
        source_type: 'fallback',
        status: 'OK',
        parentSourceTag: 'other_document',
      });
    }
  }

  const upperTrim = (val: unknown): string =>
    typeof val === 'string' && val.trim() ? val.trim().replace(/\s+/g, ' ').toUpperCase() : '';

  const pickPersonalExt = (key: string): string => {
    for (const sDoc of personalSourceDocs) {
      const raw = rawExtractionsByTempId[sDoc.tempId] || {};
      const val = upperTrim(raw[key]);
      if (val) return val;
    }
    for (const d of docs) {
      if (personalSourceDocs.includes(d)) continue;
      const raw = rawExtractionsByTempId[d.tempId] || {};
      const val = upperTrim(raw[key]);
      if (val) return val;
    }
    return '';
  };

  // --- SCHOLARO + 12TH GRADE CALENDAR DURATION CALCULATION (Field 16 BEFORE Pass 2 so Gap-Fill doesn't stall on already-computable duration!) ---
  callbacks.onPassStarted?.('scholaro', 'Calculating study duration & verifying extracted fields...');

  let scholaroMeta: DurationLookupResult | null = null;
  let scholaroSourceType: 'scholaro' | 'cache' | 'manual_fallback' | 'explicit_dates' | 'none' = 'none';
  const passportCountryHint =
    passportDocs.length > 0
      ? upperTrim(
          ((rawExtractionsByTempId[passportDocs[0].tempId] || {}) as { country?: string }).country
        )
      : '';
  const nationalityForScholaro =
    passportCountryHint || fields.nationality.value || pickPersonalExt('country') || 'international';

  const scholaroCalendarOptions: CalendarNormalizationOptions = {
    countryHint: nationalityForScholaro !== 'international' ? nationalityForScholaro : earlyCountryHint,
    companionRefs: companionCalendarRefs,
    dateRole: 'end',
  };

  if (explicitStartDate && explicitEndDate) {
    scholaroSourceType = 'explicit_dates';
    emitField({
      key: 'duration',
      numberLabel: '16',
      label: 'Duration',
      group: 'education',
      value: `${explicitStartDate} to ${explicitEndDate}`,
      confidence: 0.95,
      source_document: eduSourceDocName || 'Transcript / Certificate',
      source_type: 'primary',
      status: 'OK',
      durationCalculatedVerify: false,
      originalDateNote: primaryTier?.originalDateNote,
    });
  } else if (explicitEndDate && !fields.duration.value) {
    scholaroMeta = await educationDurationService.resolveDurationYears(
      nationalityForScholaro,
      detectedEduLevel
    );
    scholaroSourceType = scholaroMeta.source;

    const calendarDur = buildAcademicCalendarDuration({
      completionDateIso: explicitEndDate,
      durationYears: scholaroMeta.durationYears,
      startMonth: scholaroMeta.startMonth,
      endMonth: scholaroMeta.endMonth,
      calendarOptions: scholaroCalendarOptions,
    });

    if (calendarDur?.duration) {
      emitField({
        key: 'duration',
        numberLabel: '16',
        label: 'Duration',
        group: 'education',
        value: calendarDur.duration,
        confidence: scholaroMeta.calculatedVerify ? 0.78 : 0.9,
        source_document: eduSourceDocName || 'Transcript / Certificate',
        source_type: 'primary',
        status: scholaroMeta.calculatedVerify ? 'LOW_CONFIDENCE' : 'OK',
        durationCalculatedVerify: scholaroMeta.calculatedVerify,
        reason: scholaroMeta.calculatedVerify ? 'Calculated - verify' : undefined,
        originalDateNote: primaryTier?.originalDateNote,
      });
    }
  }

  // Also backfill parent DOB/ID from Application Form / CV if missing from parent NID/Passport
  if (!fields.fatherDob.value) {
    const fDobRes = resolveDateWithAudit(pickPersonalExt('fatherDob'), undefined, {
      requireFullIso: true,
    });
    if (fDobRes.value) {
      recordOriginalDateNote('fatherDob', fDobRes.originalDateNote);
      emitField({
        key: 'fatherDob',
        label: 'Father Date of Birth',
        group: 'parents',
        value: fDobRes.value,
        confidence: 0.82,
        source_document: personalSourceDocs[0]?.fileName || 'Application Form / CV',
        source_type: 'fallback',
        status: 'OK',
        originalDateNote: fDobRes.originalDateNote,
      });
    }
  }
  if (!fields.fatherIdOrPassport.value) {
    const fId = pickPersonalExt('fatherIdOrPassport');
    if (fId) {
      emitField({
        key: 'fatherIdOrPassport',
        label: 'Father NID / Passport No.',
        group: 'parents',
        value: fId,
        confidence: 0.82,
        source_document: personalSourceDocs[0]?.fileName || 'Application Form / CV',
        source_type: 'fallback',
        status: 'OK',
      });
    }
  }
  if (!fields.motherDob.value) {
    const mDobRes = resolveDateWithAudit(pickPersonalExt('motherDob'), undefined, {
      requireFullIso: true,
    });
    if (mDobRes.value) {
      recordOriginalDateNote('motherDob', mDobRes.originalDateNote);
      emitField({
        key: 'motherDob',
        label: 'Mother Date of Birth',
        group: 'parents',
        value: mDobRes.value,
        confidence: 0.82,
        source_document: personalSourceDocs[0]?.fileName || 'Application Form / CV',
        source_type: 'fallback',
        status: 'OK',
        originalDateNote: mDobRes.originalDateNote,
      });
    }
  }
  if (!fields.motherIdOrPassport.value) {
    const mId = pickPersonalExt('motherIdOrPassport');
    if (mId) {
      emitField({
        key: 'motherIdOrPassport',
        label: 'Mother NID / Passport No.',
        group: 'parents',
        value: mId,
        confidence: 0.82,
        source_document: personalSourceDocs[0]?.fileName || 'Application Form / CV',
        source_type: 'fallback',
        status: 'OK',
      });
    }
  }

  // --- PASS 2: FAST TARGETED GAP-FILLING ONLY FOR CRITICAL UNRESOLVED FIELDS ---
  const unresolvedSpecs: GapFieldDescriptor[] = FIELD_SPECS.filter((spec) => {
    if (spec.key === 'email') {
      return false;
    }
    const current = fields[spec.key];
    // Skip optional parent DOB/ID in Pass 2 unless dedicated parent ID doc exists without those fields
    if (
      (spec.key === 'fatherDob' || spec.key === 'fatherIdOrPassport') &&
      docsOf('Father NID/Passport').length === 0
    ) {
      return false;
    }
    if (
      (spec.key === 'motherDob' || spec.key === 'motherIdOrPassport') &&
      docsOf('Mother NID/Passport').length === 0
    ) {
      return false;
    }
    // Subject / Major is optional — keep cleanly blank when certificates/forms omit it
    if (spec.key === 'subjectMajor') {
      return false;
    }
    if (spec.key === 'duration' && current.value && current.durationCalculatedVerify) {
      return false;
    }
    return (
      !current.value ||
      current.status === 'ERROR' ||
      current.status === 'LOW_CONFIDENCE'
    );
  }).map((s) => ({ key: s.key, label: s.label, description: s.description }));

  if (unresolvedSpecs.length > 0 && docs.length > 0) {
    callbacks.onPassStarted?.(
      'fallback',
      `Resolving ${unresolvedSpecs.length} missing field(s)...`
    );

    const candidatesByKey: Record<string, FieldCandidate[]> = {};

    if (usedBundleMode) {
      const unresolvedKeys = new Set(unresolvedSpecs.map((u) => u.key));
      for (const f of bundleFallbacks) {
        if (!unresolvedKeys.has(f.key) || !f.value || !String(f.value).trim()) continue;
        const normalizedVal = normalizeCandidateValue(f.key, String(f.value), {
          countryHint: nationalityForScholaro !== 'international' ? nationalityForScholaro : earlyCountryHint,
          companionRefs: companionCalendarRefs,
        });
        if (!candidatesByKey[f.key]) candidatesByKey[f.key] = [];
        candidatesByKey[f.key].push({
          value: normalizedVal,
          confidence: typeof f.confidence === 'number' ? f.confidence : 0.8,
          source_document: f.sourceDocument || 'Supporting Document',
          source_document_type: f.sourceDocumentType || 'Other',
        });
      }
    } else {
      const primaryGapDocs = docs.filter((doc) => {
        if (isNonIdentityAdminFile(doc.fileName) || isTxtEmailOrEmptyDoc(doc)) {
          return false;
        }
        if (
          isMedicalFilename(doc.fileName) ||
          isNonCriminalFilename(doc.fileName) ||
          isEnglishProficiencyFilename(doc.fileName) ||
          doc.fileName.toLowerCase().includes('recommend')
        ) {
          return false;
        }
        const docType = detectedTypesByTempId[doc.tempId] || 'Other';
        return (
          docType === 'Application Form' ||
          docType === 'Passport' ||
          docType === 'Birth Certificate' ||
          isResumeOrCvFilename(doc.fileName) ||
          isChineseVisaFilename(doc.fileName) ||
          isChineseStudyCertificateFilename(doc.fileName) ||
          docType === 'Transcript' ||
          docType === 'Certificate'
        );
      });
      const gapDocs = primaryGapDocs.slice(0, 4);

      if (gapDocs.length > 0) {
        let gapPassTimedOut = false;
        const gapWork = Promise.allSettled(
          gapDocs.map(async (doc) => {
            const docType = detectedTypesByTempId[doc.tempId] || 'Other';
            const filteredMissing = unresolvedSpecs.filter((m) => {
              if (docType === 'Passport' && FIELD_SPECS.find((s) => s.key === m.key)?.group === 'passport') {
                return false;
              }
              if (docType === 'Application Form' && FIELD_SPECS.find((s) => s.key === m.key)?.group === 'contact') {
                return false;
              }
              return true;
            });

            if (filteredMissing.length === 0) return;

            recordEngine('dual_rescue', 1);
            const findings: GapFinding[] = await extractor.extractGapFields(
              doc,
              docType,
              filteredMissing
            );
            if (gapPassTimedOut) return;

            const allowedKeys = new Set(filteredMissing.map((m) => m.key));
            for (const f of findings) {
              if (f.key === 'email' || !allowedKeys.has(f.key) || !f.value || !String(f.value).trim()) continue;
              const normalizedVal = normalizeCandidateValue(f.key, String(f.value), {
                countryHint: nationalityForScholaro !== 'international' ? nationalityForScholaro : earlyCountryHint,
                companionRefs: companionCalendarRefs,
                contextSnippet: f.contextSnippet,
              });
              if (!candidatesByKey[f.key]) candidatesByKey[f.key] = [];
              candidatesByKey[f.key].push({
                value: normalizedVal,
                confidence: typeof f.confidence === 'number' ? f.confidence : 0.78,
                source_document: doc.fileName,
                source_document_type: docType,
              });
            }
          })
        );

        let softTimer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
          gapWork,
          new Promise<void>((resolve) => {
            softTimer = setTimeout(() => {
              gapPassTimedOut = true;
              resolve();
            }, 3500);
          }),
        ]);
        if (softTimer) clearTimeout(softTimer);
      }
    }

    for (const [key, list] of Object.entries(candidatesByKey)) {
      if (key === 'email' || list.length === 0) continue;
      const spec = FIELD_SPECS.find((s) => s.key === key);
      if (!spec) continue;

      // Group unique normalized values
      const uniqueMap = new Map<string, FieldCandidate>();
      for (const item of list) {
        const existing = uniqueMap.get(item.value);
        if (!existing || item.confidence > existing.confidence) {
          uniqueMap.set(item.value, item);
        }
      }
      const uniqueCandidates = Array.from(uniqueMap.values()).sort(
        (a, b) => b.confidence - a.confidence
      );

      if (uniqueCandidates.length > 1) {
        // CONFLICT: do not auto-pick! Return status CONFLICT + all candidates
        fields[key] = {
          key,
          numberLabel: spec.numberLabel,
          label: spec.label,
          group: spec.group,
          value: null,
          confidence: uniqueCandidates[0].confidence,
          source_document: uniqueCandidates.map((c) => c.source_document).join(', '),
          source_type: 'fallback',
          status: 'CONFLICT',
          reason: `Conflicting values found across ${uniqueCandidates.length} documents`,
          identityCriticalFallback: IDENTITY_CRITICAL_KEYS.has(key),
          candidates: uniqueCandidates,
        };
      } else {
        const best = uniqueCandidates[0];
        const isIdentityFallback = IDENTITY_CRITICAL_KEYS.has(key);
        const parentTag: ParentSourceTag | undefined =
          spec.group === 'parents'
            ? best.source_document_type === 'Application Form'
              ? 'application_form'
              : 'other_document'
            : undefined;

        emitField({
          key,
          numberLabel: spec.numberLabel,
          label: spec.label,
          group: spec.group,
          value: best.value,
          confidence: best.confidence,
          source_document: best.source_document,
          source_type: 'fallback',
          status: best.confidence < 0.8 ? 'LOW_CONFIDENCE' : 'OK',
          identityCriticalFallback: isIdentityFallback,
          parentSourceTag: parentTag,
        });
      }
    }
  }

  // Fallback Address from Place of Birth + Country when Form & CV did not provide an address
  let usedAddressFallback = false;
  if (!fields.address.value) {
    const addrCountryHint =
      pickPersonalExt('country') ||
      pickPersonalExt('addressCountry') ||
      fields.nationality.value ||
      '';
    const fallbackAddr = buildFallbackAddressFromBirthplace(
      fields.placeOfBirth.value,
      addrCountryHint
    );
    if (fallbackAddr.address) {
      usedAddressFallback = true;
      emitField({
        key: 'address',
        numberLabel: '11',
        label: 'Full Address',
        group: 'contact',
        value: fallbackAddr.address,
        confidence: 0.82,
        source_document:
          fields.placeOfBirth.source_document ||
          fields.nationality.source_document ||
          'Passport',
        source_type: 'fallback',
        status: 'OK',
        reason: 'Auto-built from Place of Birth & Country',
      });
    }
  }

  const pRaw =
    passportDocs.length > 0
      ? (rawExtractionsByTempId[passportDocs[0].tempId] || {}) as PassportVisualExtraction
      : {};
  const pMrz =
    pRaw.mrzLine1 && pRaw.mrzLine2 ? parseTd3Mrz(pRaw.mrzLine1, pRaw.mrzLine2) : null;
  const fatherRaw =
    docsOf('Father NID/Passport').length > 0
      ? rawExtractionsByTempId[docsOf('Father NID/Passport')[0].tempId] || {}
      : {};
  const motherRaw =
    docsOf('Mother NID/Passport').length > 0
      ? rawExtractionsByTempId[docsOf('Mother NID/Passport')[0].tempId] || {}
      : {};

  const resolveTierDurationString = async (
    tier: EduTierRecord | undefined,
    fallbackDuration = ''
  ): Promise<string> => {
    if (!tier) return fallbackDuration;
    if (tier.explicitStartDate && tier.explicitEndDate) {
      return `${tier.explicitStartDate} TO ${tier.explicitEndDate}`;
    }
    if (tier.explicitDurationText) {
      return tier.explicitDurationText.toUpperCase();
    }
    if (tier.explicitEndDate) {
      const meta = await educationDurationService.resolveDurationYears(
        nationalityForScholaro,
        tier.level === 'unknown' ? 'senior_high' : tier.level
      );
      const cal = buildAcademicCalendarDuration({
        completionDateIso: tier.explicitEndDate,
        durationYears: meta.durationYears,
        startMonth: meta.startMonth,
        endMonth: meta.endMonth,
        calendarOptions: scholaroCalendarOptions,
      });
      if (cal?.duration) return cal.duration.toUpperCase();
    }
    return fallbackDuration;
  };

  const primaryFieldSchool = cleanSchoolName(fields.institutionName.value);
  const primaryFieldDuration = upperTrim(fields.duration.value);
  const primaryFieldMajor = sanitizeSubjectMajor(fields.subjectMajor.value);

  // Build higher-education rows (PhD / Master / Honours-Bachelor) when present
  const higherEducationRows: Array<{
    universityName: string;
    studyDuration: string;
    major: string;
    educationStatus: string;
    originalDateNote?: string;
  }> = [];

  for (const hLevel of ['phd', 'master', 'bachelor'] as const) {
    const t = tierRecords[hLevel];
    if (!t) continue;
    const isPrimaryHigher = detectedEduLevel === hLevel;
    const dur =
      isPrimaryHigher && primaryFieldDuration
        ? primaryFieldDuration
        : await resolveTierDurationString(t);
    const school = isPrimaryHigher && primaryFieldSchool ? primaryFieldSchool : t.institutionName;
    const maj = isPrimaryHigher && primaryFieldMajor ? primaryFieldMajor : t.subjectMajor;
    if (school || dur || maj) {
      higherEducationRows.push({
        universityName: school,
        studyDuration: dur,
        major: maj,
        educationStatus: educationLevelDisplayLabel(hLevel),
        ...(t.originalDateNote ? { originalDateNote: t.originalDateNote } : {}),
      });
    }
  }

  const seniorTier = tierRecords.senior_high || tierRecords.diploma;
  const juniorTier = tierRecords.junior_high;

  const isPrimarySecondary =
    detectedEduLevel === 'senior_high' ||
    detectedEduLevel === 'diploma' ||
    detectedEduLevel === 'junior_high' ||
    detectedEduLevel === 'unknown';

  const seniorSchoolInit =
    (isPrimarySecondary && primaryFieldSchool && detectedEduLevel !== 'junior_high'
      ? primaryFieldSchool
      : '') ||
    seniorTier?.institutionName ||
    '';
  const seniorDurationInit =
    (isPrimarySecondary && primaryFieldDuration && detectedEduLevel !== 'junior_high'
      ? primaryFieldDuration
      : '') ||
    (await resolveTierDurationString(seniorTier));
  const seniorMajorInit =
    (isPrimarySecondary && primaryFieldMajor && detectedEduLevel !== 'junior_high'
      ? primaryFieldMajor
      : '') ||
    seniorTier?.subjectMajor ||
    '';

  const juniorSchoolInit =
    (detectedEduLevel === 'junior_high' && !seniorTier && primaryFieldSchool
      ? primaryFieldSchool
      : '') ||
    juniorTier?.institutionName ||
    '';
  const juniorDurationInit =
    (detectedEduLevel === 'junior_high' && !seniorTier && primaryFieldDuration
      ? primaryFieldDuration
      : '') ||
    (await resolveTierDurationString(juniorTier));
  const juniorMajorInit =
    (detectedEduLevel === 'junior_high' && !seniorTier && primaryFieldMajor
      ? primaryFieldMajor
      : '') ||
    juniorTier?.subjectMajor ||
    '';

  const secondaryCascadeLevel: EducationLevelKey =
    seniorTier?.level || (detectedEduLevel === 'diploma' ? 'diploma' : 'senior_high');

  let juniorYearsResolved: number | undefined;
  let calendarStartMonthOverride = scholaroMeta?.startMonth;
  let calendarEndMonthOverride = scholaroMeta?.endMonth;
  if (seniorSchoolInit && seniorDurationInit && !juniorDurationInit) {
    const juniorMeta = await educationDurationService.resolveDurationYears(
      nationalityForScholaro,
      'junior_high'
    );
    juniorYearsResolved = juniorMeta.durationYears;
    calendarStartMonthOverride = calendarStartMonthOverride || juniorMeta.startMonth;
    calendarEndMonthOverride = calendarEndMonthOverride || juniorMeta.endMonth;
  }

  const cascadedEdu = computeJuniorHighFromSenior({
    seniorSchool: seniorSchoolInit,
    seniorDuration: seniorDurationInit,
    seniorMajor: seniorMajorInit,
    juniorSchool: juniorSchoolInit,
    juniorDuration: juniorDurationInit,
    juniorMajor: juniorMajorInit,
    eduLevel: secondaryCascadeLevel,
    countryOrNationality: nationalityForScholaro,
    juniorYearsOverride: juniorYearsResolved,
    startMonthOverride: calendarStartMonthOverride,
    endMonthOverride: calendarEndMonthOverride,
  });

  const seniorRowWithNote = seniorTier?.originalDateNote
    ? { ...cascadedEdu.seniorRow, originalDateNote: seniorTier.originalDateNote }
    : cascadedEdu.seniorRow;
  const juniorRowWithNote = juniorTier?.originalDateNote
    ? { ...cascadedEdu.juniorRow, originalDateNote: juniorTier.originalDateNote }
    : cascadedEdu.juniorRow;

  const resolvedEducationHistory = [
    ...higherEducationRows,
    ...(higherEducationRows.length === 0 ||
    seniorRowWithNote.universityName ||
    seniorRowWithNote.studyDuration ||
    juniorRowWithNote.universityName ||
    juniorRowWithNote.studyDuration
      ? [seniorRowWithNote, juniorRowWithNote]
      : []),
  ];

  // Ensure Subject / Major stays cleanly blank & OK (never ERROR) when absent
  if (!fields.subjectMajor.value || !String(fields.subjectMajor.value).trim()) {
    fields.subjectMajor = {
      ...fields.subjectMajor,
      value: null,
      status: 'OK',
      reason: undefined,
    };
  }

  // Country resolved from Passport first, falling back to Application Form / CV
  const resolvedCountry = nationalityToCountryName(
    passportCountryHint ||
      fields.nationality.value ||
      pickPersonalExt('country') ||
      pickPersonalExt('addressCountry')
  );
  const resolvedAddrCountry = nationalityToCountryName(
    pickPersonalExt('addressCountry') ||
      passportCountryHint ||
      fields.nationality.value ||
      pickPersonalExt('country')
  );
  const resolvedAddrProvince = pickPersonalExt('addressProvince');
  const resolvedAddrCity =
    pickPersonalExt('addressCity') ||
    inferCityFromPlaceOrAddress(fields.placeOfBirth.value, fields.address.value);
  const resolvedAddrZip =
    pickPersonalExt('addressZip') || (usedAddressFallback ? '00000' : '');

  const sharedPhone = upperTrim(fields.phone.value);
  const sharedEmail = (fields.email.value || '').trim().toLowerCase();
  const sharedAddress = upperTrim(fields.address.value);

  const fatherNameResolved = upperTrim(fields.fatherName.value);
  const fatherOccupationResolved =
    pickPersonalExt('fatherOccupation') || upperTrim(fatherRaw.occupation);
  const fatherOrgResolved = pickPersonalExt('fatherOrganization');

  const documentValidityAlerts = Array.from(validityByKind.values()).sort((a, b) =>
    a.docKind.localeCompare(b.docKind)
  );
  const englishProficiency = englishCandidates.sort((a, b) => {
    const scoreOf = (r: EnglishProficiencyRecord) =>
      (r.overallScore ? 4 : 0) +
      Object.values(r.subscores || {}).filter(Boolean).length * 2 +
      (r.testDate ? 2 : 0) +
      (r.testType && r.testType !== 'OTHER' ? 1 : 0);
    return scoreOf(b) - scoreOf(a);
  })[0];
  const cscaScoreReport = cscaCandidates.sort((a, b) => {
    const scoreOf = (r: CscaScoreReportRecord) =>
      (r.subjects?.length || 0) * 3 +
      (r.certificateNumber ? 4 : 0) +
      (r.verificationCode ? 2 : 0) +
      (r.testDate ? 2 : 0) +
      (r.testCenterCode ? 1 : 0);
    return scoreOf(b) - scoreOf(a);
  })[0];

  const chineseStudyCertificate = chineseStudyCandidates.sort((a, b) => {
    const scoreOf = (r: ChineseStudyCertificateRecord) =>
      (r.universityName ? 4 : 0) +
      (r.major ? 3 : 0) +
      (r.studyDuration ? 3 : 0) +
      (r.degreeLevel ? 1 : 0) +
      (r.studentId ? 1 : 0) +
      (r.issueDate ? 1 : 0);
    return scoreOf(b) - scoreOf(a);
  })[0];

  const chineseVisa = chineseVisaCandidates.sort((a, b) => {
    const scoreOf = (r: ChineseVisaRecord) =>
      (r.visaType ? 4 : 0) +
      (r.visaNumber ? 4 : 0) +
      (r.expiryDate ? 3 : 0) +
      (r.issueDate ? 2 : 0) +
      (r.issuingPlace || r.issuingAuthority ? 1 : 0);
    return scoreOf(b) - scoreOf(a);
  })[0];

  const studentInChina: StudentInChinaStatus =
    chineseStudyCertificate || chineseVisa ? 'yes' : 'no';

  const originalDateSummary = Object.values(allOriginalDateNotes).filter(Boolean).join('; ');

  const portfolioProfile: PortfolioExtendedProfile = {
    gender: upperTrim(pRaw.gender) || pMrz?.gender || pickPersonalExt('gender'),
    religion: pickPersonalExt('religion'),
    maritalStatus: pickPersonalExt('maritalStatus'),
    country: resolvedCountry,
    nativeLanguage: normalizeStoredNativeLanguage(
      pickPersonalExt('nativeLanguage'),
      fields.nationality.value,
      resolvedCountry,
      resolvedAddrCountry,
      fields.placeOfBirth.value
    ),
    currentOccupation: pickPersonalExt('currentOccupation') || 'STUDENT',
    drugHistory: pickPersonalExt('drugHistory') || 'NO',
    physicalStatus: pickPersonalExt('physicalStatus') || 'HEALTHY',
    addressCountry: resolvedAddrCountry,
    addressProvince: resolvedAddrProvince,
    addressCity: resolvedAddrCity,
    addressZip: resolvedAddrZip,
    educationHistory: resolvedEducationHistory,
    familyMembers: [
      {
        relation: 'FATHER',
        name: fatherNameResolved,
        occupation: fatherOccupationResolved,
        organization: fatherOrgResolved,
        dateOfBirth: upperTrim(fields.fatherDob.value),
        idOrPassportNumber: upperTrim(fields.fatherIdOrPassport.value),
        phone: sharedPhone,
        email: sharedEmail,
        address: sharedAddress,
      },
      {
        relation: 'MOTHER',
        name: upperTrim(fields.motherName.value),
        occupation: pickPersonalExt('motherOccupation') || upperTrim(motherRaw.occupation),
        organization: pickPersonalExt('motherOrganization'),
        dateOfBirth: upperTrim(fields.motherDob.value),
        idOrPassportNumber: upperTrim(fields.motherIdOrPassport.value),
        phone: sharedPhone,
        email: sharedEmail,
        address: sharedAddress,
      },
    ],
    referee: { ...(getRuntimeCrmConfig().referee || DEFAULT_REFEREE_PROFILE) },
    financialSupport: {
      supporterName: fatherNameResolved,
      relation: 'FATHER',
      occupation: fatherOccupationResolved,
      workUnit: fatherOrgResolved,
      phone: sharedPhone,
      email: sharedEmail,
      address: sharedAddress,
    },
    ...(documentValidityAlerts.length > 0
      ? { documentValidity: documentValidityAlerts }
      : {}),
    ...(englishProficiency ? { englishProficiency } : {}),
    ...(cscaScoreReport ? { cscaScoreReport } : {}),
    studentInChina,
    ...(chineseStudyCertificate ? { chineseStudyCertificate } : {}),
    ...(chineseVisa ? { chineseVisa } : {}),
    ...(originalDateSummary ? { original_date_note: originalDateSummary } : {}),
    ...(Object.keys(allOriginalDateNotes).length > 0
      ? { originalDateNotes: allOriginalDateNotes }
      : {}),
  };

  // --- F. CROSS-DOCUMENT IDENTITY CONSISTENCY GUARD ---
  const crossDocWarnings: CrossDocMismatchWarning[] = [];
  const seenWarningKey = new Set<string>();
  const canonicalFullName = [
    upperTrim(fields.surname.value),
    upperTrim(fields.givenName.value),
  ]
    .filter(Boolean)
    .join(' ')
    .trim();
  const canonicalDob = upperTrim(fields.dateOfBirth.value);
  const canonicalPassport = upperTrim(fields.passportNumber.value).replace(/[^A-Z0-9]/g, '');

  const normalizeNameTokens = (nameStr: string): string[] =>
    nameStr
      .toUpperCase()
      .replace(/[^A-Z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t && !['MR', 'MS', 'MRS', 'MISS', 'DR'].includes(t));

  const isAbbreviationMatch = (a: string, b: string): boolean => {
    if (a === b) return true;
    const pairs: Array<[string, string]> = [
      ['MD', 'MOHAMMAD'],
      ['MD', 'MOHAMMED'],
      ['MD', 'MUHAMMAD'],
      ['MD', 'MUHAMMED'],
      ['MD', 'MOHD'],
      ['MOHD', 'MOHAMMAD'],
      ['MOHD', 'MOHAMMED'],
      ['ST', 'SAINT'],
    ];
    return pairs.some(([x, y]) => (a === x && b === y) || (a === y && b === x));
  };

  if (canonicalFullName || canonicalDob || canonicalPassport) {
    const canonicalNameTokens = normalizeNameTokens(canonicalFullName);
    const canonicalSortedKey = [...canonicalNameTokens].sort().join(' ');
    const passportSourceLabel =
      fields.passportNumber.source_document ||
      fields.surname.source_document ||
      'Passport';

    for (const d of docs) {
      const dType = detectedTypesByTempId[d.tempId] || 'Other';
      if (
        dType === 'Father NID/Passport' ||
        dType === 'Mother NID/Passport' ||
        isStudentPhotoFilename(d.fileName)
      ) {
        continue;
      }
      const raw = rawExtractionsByTempId[d.tempId] || {};
      const snippets = (raw.contextSnippets as Record<string, string> | undefined) || {};
      const rawDateNotes = (raw.originalDateNotes as Record<string, string> | undefined) || {};

      // 1. Passport number check
      const cscaObj =
        raw.cscaScoreReport && typeof raw.cscaScoreReport === 'object'
          ? (raw.cscaScoreReport as Record<string, unknown>)
          : undefined;
      const visaObj =
        raw.chineseVisa && typeof raw.chineseVisa === 'object'
          ? (raw.chineseVisa as Record<string, unknown>)
          : undefined;

      const docPassportRaw =
        upperTrim(raw.passportNumber) ||
        upperTrim(cscaObj?.passportNumber) ||
        upperTrim(visaObj?.passportNumber);
      const docPassportNorm = docPassportRaw.replace(/[^A-Z0-9]/g, '');
      if (
        canonicalPassport &&
        docPassportNorm &&
        docPassportNorm.length >= 5 &&
        docPassportNorm !== canonicalPassport
      ) {
        const wKey = `passport:${d.fileName}:${docPassportNorm}`;
        if (!seenWarningKey.has(wKey)) {
          seenWarningKey.add(wKey);
          crossDocWarnings.push({
            id: wKey,
            fieldKey: 'passportNumber',
            fieldLabel: 'Passport Number',
            canonicalValue: canonicalPassport,
            canonicalSource: passportSourceLabel,
            conflictingValue: docPassportRaw,
            conflictingSource: d.fileName,
            severity: 'high',
            summary: `Passport No. in "${d.fileName}" (${docPassportRaw}) differs from Passport (${canonicalPassport}).`,
          });
        }
      }

      // 2. Date of Birth check
      const rawDocDob =
        (typeof raw.dateOfBirth === 'string' ? raw.dateOfBirth : '') ||
        (typeof cscaObj?.dateOfBirth === 'string' ? cscaObj.dateOfBirth : '');
      const docDobAudit = rawDocDob
        ? resolveDateWithAudit(rawDocDob, rawDateNotes.dateOfBirth, {
            contextSnippet: snippets.dateOfBirth,
            requireFullIso: true,
          })
        : { value: null };
      const docDobIso = docDobAudit.value || '';
      if (
        canonicalDob &&
        docDobIso &&
        /^\d{4}-\d{2}-\d{2}$/.test(canonicalDob) &&
        /^\d{4}-\d{2}-\d{2}$/.test(docDobIso) &&
        docDobIso !== canonicalDob
      ) {
        const wKey = `dob:${d.fileName}:${docDobIso}`;
        if (!seenWarningKey.has(wKey)) {
          seenWarningKey.add(wKey);
          crossDocWarnings.push({
            id: wKey,
            fieldKey: 'dateOfBirth',
            fieldLabel: 'Date of Birth',
            canonicalValue: canonicalDob,
            canonicalSource: fields.dateOfBirth.source_document || passportSourceLabel,
            conflictingValue: docDobIso,
            conflictingSource: d.fileName,
            severity: 'high',
            summary: `Date of Birth in "${d.fileName}" (${docDobIso}) does not match Passport (${canonicalDob}).`,
          });
        }
      }

      // 3. Name spelling / token check
      const docNameRaw =
        [upperTrim(raw.surname), upperTrim(raw.givenName)].filter(Boolean).join(' ') ||
        upperTrim(raw.fullName) ||
        upperTrim(raw.personName) ||
        upperTrim(cscaObj?.fullName);
      if (canonicalFullName && docNameRaw && docNameRaw.length >= 3) {
        const docTokens = normalizeNameTokens(docNameRaw);
        const docSortedKey = [...docTokens].sort().join(' ');
        if (docTokens.length > 0 && docSortedKey !== canonicalSortedKey) {
          // Check if every token either matches or is a standard abbreviation (e.g. MD vs MOHAMMAD)
          const canonSet = new Set(canonicalNameTokens);
          const allTokensMatchedExactlyOrAbbrev =
            docTokens.length === canonicalNameTokens.length &&
            docTokens.every((dt) =>
              canonicalNameTokens.some((ct) => isAbbreviationMatch(dt, ct))
            );
          const subsetOverlap =
            docTokens.filter((t) => canonSet.has(t)).length >= Math.min(2, docTokens.length);

          if (!allTokensMatchedExactlyOrAbbrev && !(docTokens.length >= 2 && subsetOverlap && docTokens.length === canonicalNameTokens.length)) {
            const hasAbbrevOnlyDiff =
              docTokens.some((dt) =>
                canonicalNameTokens.some((ct) => dt !== ct && isAbbreviationMatch(dt, ct))
              );
            const wKey = `name:${d.fileName}:${docSortedKey}`;
            if (!seenWarningKey.has(wKey)) {
              seenWarningKey.add(wKey);
              crossDocWarnings.push({
                id: wKey,
                fieldKey: 'fullName',
                fieldLabel: 'Full Name Spelling',
                canonicalValue: canonicalFullName,
                canonicalSource: fields.surname.source_document || passportSourceLabel,
                conflictingValue: docNameRaw,
                conflictingSource: d.fileName,
                severity: hasAbbrevOnlyDiff ? 'medium' : 'high',
                summary: `Name in "${d.fileName}" (${docNameRaw}) differs from Passport (${canonicalFullName}).`,
              });
            }
          }
        }
      }
    }
  }

  const finalPortfolioProfile: PortfolioExtendedProfile = {
    ...portfolioProfile,
    ...(crossDocWarnings.length > 0 ? { crossDocWarnings } : {}),
  };

  return {
    fields,
    detectedTypesByTempId,
    rawExtractionsByTempId,
    otherMetadata,
    documentValidityAlerts,
    crossDocWarnings,
    ...(englishProficiency ? { englishProficiency } : {}),
    ...(cscaScoreReport ? { cscaScoreReport } : {}),
    studentInChina,
    ...(chineseStudyCertificate ? { chineseStudyCertificate } : {}),
    ...(chineseVisa ? { chineseVisa } : {}),
    scholaroInfo: {
      country: scholaroMeta?.countryKey || fields.nationality.value || '',
      level: scholaroMeta?.levelKey || detectedEduLevel,
      durationYears: scholaroMeta?.durationYears ?? null,
      source: scholaroSourceType,
      sourceUrl: scholaroMeta?.sourceUrl || 'https://www.scholaro.com/',
      note:
        scholaroMeta?.note ||
        (scholaroSourceType === 'explicit_dates'
          ? 'Extracted explicit start & graduation dates directly from academic document.'
          : 'No completion date detected to calculate duration.'),
    },
    portfolioProfile: finalPortfolioProfile,
    engineStats,
  };
}
