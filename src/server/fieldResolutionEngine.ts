import {
  DEFAULT_REFEREE_PROFILE,
  type ChineseStudyCertificateRecord,
  type ChineseVisaRecord,
  type ComplianceDocKind,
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
  type StudentInChinaStatus,
} from '../types/crm.ts';
import {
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
import {
  evaluateDocumentValidity,
  getTodayIsoDate,
  normalizeChineseStudyCertificateRecord,
  normalizeChineseVisaRecord,
  normalizeCscaScoreReportRecord,
  normalizeEnglishProficiencyRecord,
} from '../utils/docValidity.ts';
import {
  buildAcademicCalendarDuration,
  buildFallbackAddressFromBirthplace,
  computeJuniorHighFromSenior,
  educationDurationService,
  inferCityFromPlaceOrAddress,
  nationalityToCountryName,
  normalizeEducationLevel,
  normalizeFlexibleCompletionDate,
  type DurationLookupResult,
} from './educationDuration.ts';
import type {
  BundleFallbackFinding,
  DocumentInputPayload,
  GapFieldDescriptor,
  GapFinding,
  IMultimodalExtractor,
} from './llmProvider.ts';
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

function normalizeCandidateValue(key: string, val: string): string {
  const trimmed = val.trim();
  if (
    key === 'dateOfBirth' ||
    key === 'passportIssueDate' ||
    key === 'passportExpiryDate' ||
    key === 'fatherDob' ||
    key === 'motherDob'
  ) {
    return normalizeIsoDate(trimmed) || trimmed;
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
    extracted: Record<string, unknown>
  ) => void;
  onFieldFound?: (field: ResolvedField) => void;
}

export interface ResolutionEngineOutput {
  fields: ResolvedFieldsMap;
  detectedTypesByTempId: Record<string, DocumentType>;
  rawExtractionsByTempId: Record<string, Record<string, unknown>>;
  otherMetadata: OtherDocMetadata[];
  documentValidityAlerts: DocumentValidityRecord[];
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
}

export async function runFieldResolutionEngine(
  docs: DocumentInputPayload[],
  extractor: IMultimodalExtractor,
  callbacks: ResolutionCallbacks = {}
): Promise<ResolutionEngineOutput> {
  const fields: ResolvedFieldsMap = {};
  for (const spec of FIELD_SPECS) {
    fields[spec.key] = createEmptyErrorField(spec, 'Not found in any uploaded document');
  }

  const detectedTypesByTempId: Record<string, DocumentType> = {};
  const rawExtractionsByTempId: Record<string, Record<string, unknown>> = {};
  const otherMetadata: OtherDocMetadata[] = [];
  let bundleFallbacks: BundleFallbackFinding[] = [];
  let usedBundleMode = false;

  // PASS 1: Single-bundle extraction when supported (1 API call total!), else concurrent per-file
  callbacks.onPassStarted?.('primary', 'Scanning all student documents in parallel...');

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
            callbacks.onFileCompleted?.(doc, 'Other', {});
            continue;
          }
          const rType = bundle.detectedTypes[doc.fileName] || 'Other';
          const extracted =
            bundle.byFile[doc.fileName] && typeof bundle.byFile[doc.fileName] === 'object'
              ? bundle.byFile[doc.fileName]
              : {};
          detectedTypesByTempId[doc.tempId] = rType;
          rawExtractionsByTempId[doc.tempId] = extracted;
          callbacks.onFileCompleted?.(doc, rType, extracted);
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
      let idx = 0;
      const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (idx < items.length) {
          const current = items[idx++];
          await worker(current);
        }
      });
      await Promise.all(runners);
    };

    const configuredConcurrency = Math.max(
      1,
      Math.min(6, getRuntimeCrmConfig().aiEngine.maxConcurrency || 4)
    );
    await runWithConcurrency(docs, configuredConcurrency, async (doc) => {
      if (isTxtEmailOrEmptyDoc(doc)) {
        detectedTypesByTempId[doc.tempId] = 'Other';
        rawExtractionsByTempId[doc.tempId] = {};
        callbacks.onFileCompleted?.(doc, 'Other', {});
        return;
      }

      let resolvedType: DocumentType =
        doc.requestedType !== 'Auto-detect' ? doc.requestedType : 'Other';
      try {
        resolvedType = await extractor.classifyDocument(doc);
        detectedTypesByTempId[doc.tempId] = resolvedType;

        const isAdminSkip = isNonIdentityAdminFile(doc.fileName);
        const shouldScanInPass1 = !isAdminSkip;

        if (!shouldScanInPass1) {
          rawExtractionsByTempId[doc.tempId] = {};
          callbacks.onFileCompleted?.(doc, resolvedType, {});
          return;
        }

        const extracted = await extractor.extractPrimaryDocument(doc, resolvedType);
        const obj = extracted && typeof extracted === 'object' ? extracted : {};
        rawExtractionsByTempId[doc.tempId] = obj;
        streamPreliminaryFields(doc, resolvedType, obj);
        callbacks.onFileCompleted?.(doc, resolvedType, obj);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Extraction failed';
        if (msg.includes('GEMINI_API_KEY')) {
          throw err;
        }
        console.warn(`Primary scan warning for ${doc.fileName}:`, msg);
        detectedTypesByTempId[doc.tempId] = resolvedType;
        rawExtractionsByTempId[doc.tempId] = { __error: msg };
        callbacks.onFileCompleted?.(doc, resolvedType, rawExtractionsByTempId[doc.tempId]);
      }
    });
  }

  // Helper to get docs of specific types
  const docsOf = (...types: DocumentType[]) =>
    docs.filter((d) => types.includes(detectedTypesByTempId[d.tempId] || 'Other'));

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
      if (res.value) {
        emitField({
          key: k,
          numberLabel: spec.numberLabel,
          label: spec.label,
          group: 'passport',
          value: res.value,
          confidence: res.confidence,
          source_document: pDoc.fileName,
          source_type: 'primary',
          status: res.confidence < 0.8 ? 'LOW_CONFIDENCE' : 'OK',
          contextSnippet: snippets[k],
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
      const dobIso = normalizeIsoDate(raw.dateOfBirth);
      if (dobIso) {
        emitField({
          key: 'dateOfBirth',
          numberLabel: '6',
          label: 'Date of Birth',
          group: 'passport',
          value: dobIso,
          confidence: conf.dateOfBirth ?? 0.85,
          source_document: sDoc.fileName,
          source_type: srcType,
          status: 'OK',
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

      const dob = normalizeIsoDate(raw.dateOfBirth as string | undefined);
      if (dob) {
        const c = conf.dateOfBirth ?? 0.9;
        emitField({
          key: dobKey,
          label: `${titlePrefix} Date of Birth`,
          group: 'parents',
          value: dob,
          confidence: c,
          source_document: pDoc.fileName,
          source_type: 'primary',
          status: c < 0.8 ? 'LOW_CONFIDENCE' : 'OK',
          parentSourceTag: tag,
          contextSnippet: snippets.dateOfBirth,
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

  // --- D. EDUCATION PRIMARY RESOLUTION (Fields 14-16) ---
  const eduDocs = docsOf('Transcript', 'Certificate');
  let explicitStartDate: string | null = null;
  let explicitEndDate: string | null = null;
  let detectedEduLevel = 'unknown';
  let eduSourceDocName = '';

  const isGenericBoardOrMinistry = (name: string): boolean =>
    /(ministry|ministere|minist[eè]re|examination|exam\s*board|education\s*board|board\s*of\s*intermediate|national\s*center|direction\s*des\s*examens)/i.test(
      name
    );

  for (const eDoc of eduDocs) {
    const raw = rawExtractionsByTempId[eDoc.tempId] || {};
    if (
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
    ) {
      continue;
    }
    const conf = (raw.confidences as Record<string, number> | undefined) || {};
    const snippets = (raw.contextSnippets as Record<string, string> | undefined) || {};

    if (typeof raw.institutionName === 'string' && raw.institutionName.trim()) {
      const candidateInst = raw.institutionName.trim().toUpperCase();
      const existingInst = fields.institutionName.value || '';
      const shouldReplaceGenericBoard =
        Boolean(existingInst) &&
        isGenericBoardOrMinistry(existingInst) &&
        !isGenericBoardOrMinistry(candidateInst);

      if (!existingInst || shouldReplaceGenericBoard) {
        const c = conf.institutionName ?? 0.9;
        emitField({
          key: 'institutionName',
          numberLabel: '14',
          label: 'School / University',
          group: 'education',
          value: candidateInst,
          confidence: c,
          source_document: eDoc.fileName,
          source_type: 'primary',
          status: c < 0.8 ? 'LOW_CONFIDENCE' : 'OK',
          contextSnippet: snippets.institutionName,
        });
        eduSourceDocName = eDoc.fileName;
      }
    }

    if (!fields.subjectMajor.value && typeof raw.subjectMajor === 'string' && raw.subjectMajor.trim()) {
      const c = conf.subjectMajor ?? 0.9;
      emitField({
        key: 'subjectMajor',
        numberLabel: '15',
        label: 'Subject / Major',
        group: 'education',
        value: raw.subjectMajor.trim().toUpperCase(),
        confidence: c,
        source_document: eDoc.fileName,
        source_type: 'primary',
        status: c < 0.8 ? 'LOW_CONFIDENCE' : 'OK',
        contextSnippet: snippets.subjectMajor,
      });
    }

    if (!explicitStartDate) {
      explicitStartDate = normalizeIsoDate(raw.explicitStartDate as string | undefined);
    }
    if (!explicitEndDate) {
      explicitEndDate = normalizeFlexibleCompletionDate(
        raw.graduationOrEndDate as string | undefined
      );
    }
    if (detectedEduLevel === 'unknown' && typeof raw.educationLevel === 'string') {
      detectedEduLevel = raw.educationLevel;
    }
    if (detectedEduLevel === 'unknown') {
      const inferredFromName = normalizeEducationLevel(eDoc.fileName);
      if (inferredFromName !== 'unknown') detectedEduLevel = inferredFromName;
    }
    if (!eduSourceDocName) eduSourceDocName = eDoc.fileName;
  }

  // Guard against 1-year Grade 12 / exam-sitting dates mistaken as full multi-year Senior High / Bachelor duration
  if (explicitStartDate && explicitEndDate) {
    const startMs = Date.parse(explicitStartDate);
    const endMs = Date.parse(explicitEndDate);
    if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && (endMs - startMs) / 86400000 < 500) {
      explicitStartDate = null;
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

    const issueDateIso =
      normalizeIsoDate(raw.issueDate as string | undefined) ||
      (typeof raw.issueDate === 'string' ? raw.issueDate.trim() : '');
    const expiryDateIso =
      normalizeIsoDate(raw.expiryDate as string | undefined) ||
      (typeof raw.expiryDate === 'string' ? raw.expiryDate.trim() : '');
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
        parsedEnglish.testDate =
          normalizeIsoDate(parsedEnglish.testDate) || parsedEnglish.testDate || issueDateIso;
        parsedEnglish.expiryDate =
          normalizeIsoDate(parsedEnglish.expiryDate) ||
          parsedEnglish.expiryDate ||
          expiryDateIso;
        englishCandidates.push(parsedEnglish);
      }
    }

    let parsedCsca: CscaScoreReportRecord | null = null;
    if (isCscaDoc) {
      parsedCsca = normalizeCscaScoreReportRecord(raw, oDoc.fileName);
      if (parsedCsca) {
        parsedCsca.testDate = normalizeIsoDate(parsedCsca.testDate) || parsedCsca.testDate;
        parsedCsca.issueDate =
          normalizeIsoDate(parsedCsca.issueDate) || parsedCsca.issueDate || issueDateIso;
        parsedCsca.dateOfBirth =
          normalizeIsoDate(parsedCsca.dateOfBirth) || parsedCsca.dateOfBirth;
        cscaCandidates.push(parsedCsca);
      }
    }

    let parsedChineseStudy: ChineseStudyCertificateRecord | null = null;
    if (isChineseStudyDoc) {
      parsedChineseStudy = normalizeChineseStudyCertificateRecord(raw, oDoc.fileName);
      if (parsedChineseStudy) {
        parsedChineseStudy.enrollmentDate =
          normalizeIsoDate(parsedChineseStudy.enrollmentDate) || parsedChineseStudy.enrollmentDate;
        parsedChineseStudy.expectedGraduationDate =
          normalizeIsoDate(parsedChineseStudy.expectedGraduationDate) ||
          parsedChineseStudy.expectedGraduationDate;
        parsedChineseStudy.issueDate =
          normalizeIsoDate(parsedChineseStudy.issueDate) ||
          parsedChineseStudy.issueDate ||
          issueDateIso;
        if (
          !parsedChineseStudy.studyDuration &&
          parsedChineseStudy.enrollmentDate &&
          parsedChineseStudy.expectedGraduationDate
        ) {
          parsedChineseStudy.studyDuration = `${parsedChineseStudy.enrollmentDate} TO ${parsedChineseStudy.expectedGraduationDate}`;
        }
        chineseStudyCandidates.push(parsedChineseStudy);
      }
    }

    let parsedChineseVisa: ChineseVisaRecord | null = null;
    if (isChineseVisaDoc) {
      parsedChineseVisa = normalizeChineseVisaRecord(raw, oDoc.fileName);
      if (parsedChineseVisa) {
        parsedChineseVisa.issueDate =
          normalizeIsoDate(parsedChineseVisa.issueDate) ||
          parsedChineseVisa.issueDate ||
          issueDateIso;
        parsedChineseVisa.expiryDate =
          normalizeIsoDate(parsedChineseVisa.expiryDate) ||
          parsedChineseVisa.expiryDate ||
          expiryDateIso;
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
      dateOfBirth: typeof raw.dateOfBirth === 'string' ? raw.dateOfBirth : undefined,
      accountHolder: typeof raw.accountHolder === 'string' ? raw.accountHolder : undefined,
      balance: typeof raw.balance === 'string' ? raw.balance : undefined,
      issueDate: issueDateIso || (typeof raw.issueDate === 'string' ? raw.issueDate : undefined),
      expiryDate:
        expiryDateIso || (typeof raw.expiryDate === 'string' ? raw.expiryDate : undefined),
      validityMonths: validityMonthsNum ?? null,
      englishProficiency: parsedEnglish || undefined,
      cscaScoreReport: parsedCsca || undefined,
      chineseStudyCertificate: parsedChineseStudy || undefined,
      chineseVisa: parsedChineseVisa || undefined,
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
      const fDob = normalizeIsoDate(raw.fatherDob);
      if (fDob) {
        emitField({
          key: 'fatherDob',
          label: 'Father Date of Birth',
          group: 'parents',
          value: fDob,
          confidence: 0.8,
          source_document: oDoc.fileName,
          source_type: 'fallback',
          status: 'OK',
          parentSourceTag: 'other_document',
        });
      }
    }
    if (!fields.motherDob.value && typeof raw.motherDob === 'string') {
      const mDob = normalizeIsoDate(raw.motherDob);
      if (mDob) {
        emitField({
          key: 'motherDob',
          label: 'Mother Date of Birth',
          group: 'parents',
          value: mDob,
          confidence: 0.8,
          source_document: oDoc.fileName,
          source_type: 'fallback',
          status: 'OK',
          parentSourceTag: 'other_document',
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
      });
    }
  }

  // Also backfill parent DOB/ID from Application Form / CV if missing from parent NID/Passport
  if (!fields.fatherDob.value) {
    const fDob = normalizeIsoDate(pickPersonalExt('fatherDob'));
    if (fDob) {
      emitField({
        key: 'fatherDob',
        label: 'Father Date of Birth',
        group: 'parents',
        value: fDob,
        confidence: 0.82,
        source_document: personalSourceDocs[0]?.fileName || 'Application Form / CV',
        source_type: 'fallback',
        status: 'OK',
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
    const mDob = normalizeIsoDate(pickPersonalExt('motherDob'));
    if (mDob) {
      emitField({
        key: 'motherDob',
        label: 'Mother Date of Birth',
        group: 'parents',
        value: mDob,
        confidence: 0.82,
        source_document: personalSourceDocs[0]?.fileName || 'Application Form / CV',
        source_type: 'fallback',
        status: 'OK',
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

  // --- PASS 2: FAST CONCURRENT GAP-FILLING OVER RELEVANT DOCUMENTS ---
  const unresolvedSpecs: GapFieldDescriptor[] = FIELD_SPECS.filter((spec) => {
    // Email is resolved exclusively from uploaded .txt filenames — never from forms/CVs/other docs
    if (spec.key === 'email') {
      return false;
    }
    const current = fields[spec.key];
    // Skip parent DOB/ID if intentionally omitted on Application Form unless another parent doc exists
    if (
      (spec.key === 'fatherDob' || spec.key === 'fatherIdOrPassport') &&
      current.parentSourceTag === 'application_form' &&
      docsOf('Father NID/Passport').length === 0
    ) {
      return false;
    }
    if (
      (spec.key === 'motherDob' || spec.key === 'motherIdOrPassport') &&
      current.parentSourceTag === 'application_form' &&
      docsOf('Mother NID/Passport').length === 0
    ) {
      return false;
    }
    // If Scholaro already calculated a valid duration, don't stall Pass 2 re-scanning every doc for duration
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
        const normalizedVal = normalizeCandidateValue(f.key, String(f.value));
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
          isEnglishProficiencyFilename(doc.fileName)
        ) {
          return false;
        }
        return true;
      });
      const gapDocs =
        primaryGapDocs.length > 0
          ? primaryGapDocs
          : docs.filter((d) => !isNonIdentityAdminFile(d.fileName) && !isTxtEmailOrEmptyDoc(d));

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

          const findings: GapFinding[] = await extractor.extractGapFields(
            doc,
            docType,
            filteredMissing
          );
          if (gapPassTimedOut) return;

          const allowedKeys = new Set(filteredMissing.map((m) => m.key));
          for (const f of findings) {
            if (f.key === 'email' || !allowedKeys.has(f.key) || !f.value || !String(f.value).trim()) continue;
            const normalizedVal = normalizeCandidateValue(f.key, String(f.value));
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
          }, 8500);
        }),
      ]);
      if (softTimer) clearTimeout(softTimer);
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

  let juniorSchoolInit = pickPersonalExt('juniorHighName');
  let juniorDurationInit = pickPersonalExt('juniorHighDuration');
  let juniorMajorInit = pickPersonalExt('juniorHighMajor');

  // Certificate / Transcript ALWAYS takes primary precedence for education
  let seniorSchoolInit = upperTrim(fields.institutionName.value) || pickPersonalExt('seniorHighName');
  let seniorDurationInit = upperTrim(fields.duration.value) || pickPersonalExt('seniorHighDuration');
  let seniorMajorInit = upperTrim(fields.subjectMajor.value) || pickPersonalExt('seniorHighMajor');

  for (const eDoc of eduDocs) {
    const raw = rawExtractionsByTempId[eDoc.tempId] || {};
    if (
      raw.docCategory === 'english_proficiency' ||
      raw.docCategory === 'csca_score_report' ||
      raw.docCategory === 'medical' ||
      raw.docCategory === 'non_criminal' ||
      isEnglishProficiencyFilename(eDoc.fileName) ||
      isCscaScoreFilename(eDoc.fileName) ||
      isMedicalFilename(eDoc.fileName) ||
      isNonCriminalFilename(eDoc.fileName)
    ) {
      continue;
    }
    const lvl = typeof raw.educationLevel === 'string' ? raw.educationLevel : '';
    const inst = upperTrim(raw.institutionName);
    const maj = upperTrim(raw.subjectMajor);
    const start = normalizeIsoDate(raw.explicitStartDate as string | undefined);
    const end = normalizeFlexibleCompletionDate(raw.graduationOrEndDate as string | undefined);
    const validExplicitStart =
      start && end && (Date.parse(end) - Date.parse(start)) / 86400000 >= 500
        ? start
        : null;
    const dur = validExplicitStart && end ? `${validExplicitStart} TO ${end}` : '';
    if (lvl === 'junior_high') {
      if (inst && !juniorSchoolInit) juniorSchoolInit = inst;
      if (dur && !juniorDurationInit) juniorDurationInit = dur;
      if (maj && !juniorMajorInit) juniorMajorInit = maj;
    } else if (lvl === 'senior_high' || lvl === 'diploma') {
      if (inst && !seniorSchoolInit) seniorSchoolInit = inst;
      if (dur && !seniorDurationInit) seniorDurationInit = dur;
      if (maj && !seniorMajorInit) seniorMajorInit = maj;
    }
  }

  const normLevel = normalizeEducationLevel(detectedEduLevel);
  let juniorYearsResolved: number | undefined;
  let calendarStartMonthOverride = scholaroMeta?.startMonth;
  let calendarEndMonthOverride = scholaroMeta?.endMonth;
  if (
    seniorSchoolInit &&
    seniorDurationInit &&
    !juniorDurationInit &&
    (normLevel === 'senior_high' || normLevel === 'diploma' || normLevel === 'unknown')
  ) {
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
    eduLevel: detectedEduLevel,
    countryOrNationality: nationalityForScholaro,
    juniorYearsOverride: juniorYearsResolved,
    startMonthOverride: calendarStartMonthOverride,
    endMonthOverride: calendarEndMonthOverride,
  });

  if (!fields.subjectMajor.value && cascadedEdu.seniorRow.major) {
    emitField({
      key: 'subjectMajor',
      numberLabel: '15',
      label: 'Subject / Major',
      group: 'education',
      value: cascadedEdu.seniorRow.major,
      confidence: 0.82,
      source_document: eduSourceDocName || 'Transcript / Certificate',
      source_type: 'fallback',
      status: 'OK',
    });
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

  const portfolioProfile: PortfolioExtendedProfile = {
    gender: upperTrim(pRaw.gender) || pMrz?.gender || pickPersonalExt('gender'),
    religion: pickPersonalExt('religion'),
    maritalStatus: pickPersonalExt('maritalStatus'),
    country: resolvedCountry,
    currentOccupation: pickPersonalExt('currentOccupation') || 'STUDENT',
    drugHistory: pickPersonalExt('drugHistory') || 'NO',
    physicalStatus: pickPersonalExt('physicalStatus') || 'HEALTHY',
    addressCountry: resolvedAddrCountry,
    addressProvince: resolvedAddrProvince,
    addressCity: resolvedAddrCity,
    addressZip: resolvedAddrZip,
    educationHistory: [cascadedEdu.seniorRow, cascadedEdu.juniorRow],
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
  };

  return {
    fields,
    detectedTypesByTempId,
    rawExtractionsByTempId,
    otherMetadata,
    documentValidityAlerts,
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
    portfolioProfile,
  };
}
