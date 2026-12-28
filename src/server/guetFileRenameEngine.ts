import crypto from 'node:crypto';
import { Type } from '@google/genai';
import JSZip from 'jszip';
import {
  GUET_DOC_SLOTS,
  VALID_GUET_SLOT_KEYS,
  assignGuetRenamedFilenames,
  buildGuetZipFilename,
  type GuetDocSlotKey,
  type GuetScannedFileItem,
  type GuetSlotAssignment,
} from '../utils/guetFileRename.ts';
import {
  buildOptimizedFileContentParts,
  chunkFilesIntoBatches,
  computeRenameFileHash,
  extractLocalFileText,
  getCachedRenameClassification,
  isInvalidArgumentError,
  isVideoFile,
  runWithSmartModelFallback,
  setCachedRenameClassification,
  tryLocalGuetClassify,
  withTimeout,
  type RenameContentPart,
} from './fileRenameAiHelper.ts';

export interface GuetAnalyzeInputFile {
  storageKey: string;
  originalFileName: string;
  mimeType: string;
  buffer: Buffer;
  previewUrl: string;
}

export interface GuetAnalyzeBatchResult {
  items: GuetScannedFileItem[];
  detectedPassportNumber: string;
  detectedStudentName: string;
  detectedMajor: string;
}

interface RawGeminiGuetClassification {
  index?: number;
  guetCategory?: string;
  confidence?: number;
  reason?: string;
  documentLanguage?: string;
  isTranslation?: boolean;
  extractedPassportNumber?: string | null;
  extractedFullName?: string | null;
  extractedMajor?: string | null;
}

interface PendingGuetAiItem {
  idx: number;
  file: GuetAnalyzeInputFile;
  hashKey: string;
  parts: RenameContentPart[];
  approxBytes: number;
}

const GUET_CATEGORIES_RULES = `Classify each document into EXACTLY ONE of the following 14 categories:
1. "application_form" — University / GUET Application Form for International Students (入学申请书).
2. "passport" — APPLICANT'S own Passport bio-data page (has passport number, MRZ lines, DOB, nationality). IMPORTANT: If this is Father's or Mother's passport/ID, or a domestic National ID card (NID), classify as "unmatched", NOT "passport".
3. "photo" — Standalone student ID/passport portrait headshot photo (only a person's portrait photo, NOT a passport booklet scan).
4. "hs_cert_original" — High School Graduation Certificate / Diploma (Original) (毕业证). Official high school completion diploma/certificate in its original language (or official English-medium board certificate like WAEC/ACSEE/SSC/HSC when it is the original certificate, NOT a translation).
5. "hs_cert_english" — High School Graduation Certificate (English Translation) (毕业证翻译件). A translated, certified translation, or notarized English version of a high school graduation certificate.
6. "hs_transcript_original" — High School Academic Transcript / Marksheet / Grade Sheet (Original) (成绩单). Official subject-by-subject marks/grades sheet in its original language (or original English-medium marksheet if not a translation).
7. "hs_transcript_english" — High School Academic Transcript (English Translation) (成绩单翻译件). A translated, certified translation, or notarized English version of a high school transcript/marksheet.
8. "english_proficiency" — English / Language Proficiency Certificate (语言能力证明): IELTS, TOEFL, Duolingo English Test (DET), PTE, Medium of Instruction (MOI) letter, or HSK certificate.
9. "medical_checkup" — Medical Examination Form / Health Checkup Report (体检表), e.g., Foreigner Physical Examination Form (外国人体格检查表), blood test, ECG, X-ray medical report.
10. "non_criminal" — Non-Criminal Record / Police Clearance Certificate (无犯罪证明), e.g., Police Certificate, Good Conduct Certificate, Casier Judiciaire.
11. "recommend_letter" — Recommendation Letter / Reference Letter (推荐信) written by a teacher, principal, professor, or counselor.
12. "study_plan" — Study Plan / Personal Statement / Statement of Purpose (学习计划).
13. "csca_report" — CSCA Score Report / CSCA Score Certificate / CSCA Statement (CSCA成绩单), e.g., issued by 国家留学基金管理委员会 / www.csca.cn.
14. "unmatched" — Any document that does NOT clearly belong to categories 1-13 (such as Father/Mother NID or Passport, Birth Certificate, Bank Statement, Payment Receipt, CV/Resume, unrelated screenshot, etc.). NEVER force an unmatched document into categories 1-13.

Also extract if clearly printed on that document:
- extractedPassportNumber: uppercase applicant passport number (no spaces, e.g. "A078885964") ONLY if clearly visible for the applicant (especially on passport, application_form, or csca_report). Otherwise null.
- extractedFullName: uppercase full name of the applicant (e.g. "KHALFAN ZAKI KARIM") if clearly printed on passport / application_form / csca_report. Otherwise null.
- extractedMajor: uppercase intended major / program of study (e.g. "COMPUTER SCIENCE AND TECHNOLOGY") if printed on application_form or study_plan. Otherwise null.
- documentLanguage: primary language printed on the document (e.g. "English", "Arabic", "French", "Bengali", "Chinese", "Bilingual Arabic/English", "Visual Photo").
- isTranslation: true ONLY if the document explicitly says Translation / Certified Translation / Notarized Translation / 翻译件 / Translated from another language.`;

const GUET_BATCH_PROMPT = `You are an expert international Chinese university (GUET - Guilin University of Electronic Technology) admissions document classifier.
You will receive a numbered batch of files tagged with "=== FILE #0 ===", "=== FILE #1 ===", etc.
Inspect the ACTUAL CONTENT of each file independently (do NOT trust ambiguous filenames like "scan1.pdf" or "IMG_001.jpg").
${GUET_CATEGORIES_RULES}

Return a strict JSON array with EXACTLY ONE object per input file, preserving each file's "index" number (0, 1, 2, ...).`;

function parseRawBatchJson(rawText: string | undefined): RawGeminiGuetClassification[] {
  if (!rawText) return [];
  let cleaned = rawText
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```$/i, '')
    .trim();
  const firstBracket = cleaned.indexOf('[');
  const lastBracket = cleaned.lastIndexOf(']');
  if (firstBracket >= 0 && lastBracket > firstBracket) {
    cleaned = cleaned.slice(firstBracket, lastBracket + 1);
  }
  try {
    const parsed = JSON.parse(cleaned) as unknown;
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (entry): entry is RawGeminiGuetClassification =>
          Boolean(entry && typeof entry === 'object' && !Array.isArray(entry))
      );
    }
    if (parsed && typeof parsed === 'object') {
      return [parsed as RawGeminiGuetClassification];
    }
    return [];
  } catch {
    return [];
  }
}

async function classifyGuetBatchWithGemini(
  batch: PendingGuetAiItem[]
): Promise<Map<number, RawGeminiGuetClassification>> {
  const resultMap = new Map<number, RawGeminiGuetClassification>();
  if (batch.length === 0) return resultMap;

  const parts: RenameContentPart[] = [
    {
      text: `${GUET_BATCH_PROMPT}\n\nTotal files in this batch: ${batch.length}. Return exactly ${batch.length} JSON items with index 0..${batch.length - 1}.`,
    },
  ];

  batch.forEach((item, localIdx) => {
    parts.push({
      text: `\n=== FILE #${localIdx} (fileName: "${item.file.originalFileName}") ===`,
    });
    parts.push(...item.parts);
  });

  const timeoutMs = Math.min(75000, 26000 + batch.length * 10000);

  try {
    const rawList = await runWithSmartModelFallback(
      async (model, thinkingLevel, ai) => {
        const response = await withTimeout(
          ai.models.generateContent({
            model,
            contents: [{ role: 'user', parts }],
            config: {
              thinkingConfig: { thinkingLevel },
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    index: {
                      type: Type.INTEGER,
                      description: '0-based FILE # index from the prompt.',
                    },
                    guetCategory: {
                      type: Type.STRING,
                      description: 'One of the 13 GUET categories or "unmatched".',
                    },
                    confidence: {
                      type: Type.NUMBER,
                      description: 'Confidence score from 0.0 to 1.0.',
                    },
                    reason: {
                      type: Type.STRING,
                      description: 'Short explanation of what was observed in the document.',
                    },
                    documentLanguage: {
                      type: Type.STRING,
                      description: 'Primary language printed on the document.',
                    },
                    isTranslation: {
                      type: Type.BOOLEAN,
                      description:
                        'True if the document is a certified/notarized translation.',
                    },
                    extractedPassportNumber: {
                      type: Type.STRING,
                      nullable: true,
                      description: 'Applicant passport number if visible.',
                    },
                    extractedFullName: {
                      type: Type.STRING,
                      nullable: true,
                      description: 'Applicant uppercase full name if visible.',
                    },
                    extractedMajor: {
                      type: Type.STRING,
                      nullable: true,
                      description: 'Target major/program name if printed.',
                    },
                  },
                  required: [
                    'index',
                    'guetCategory',
                    'confidence',
                    'reason',
                    'documentLanguage',
                    'isTranslation',
                  ],
                },
              },
            },
          }),
          timeoutMs,
          `Gemini(${model}-guet-batch-${batch.length})`
        );
        return parseRawBatchJson(response.text);
      },
      'Failed to analyze GUET documents with Gemini.'
    );

    rawList.forEach((entry, arrayPos) => {
      const idx =
        typeof entry.index === 'number' &&
        Number.isInteger(entry.index) &&
        entry.index >= 0 &&
        entry.index < batch.length
          ? entry.index
          : rawList.length === batch.length
          ? arrayPos
          : -1;
      if (idx >= 0 && !resultMap.has(batch[idx].idx)) {
        resultMap.set(batch[idx].idx, entry);
      }
    });

    // Self-heal only missing items (if model omitted an index in a multi-file batch)
    if (batch.length > 1 && resultMap.size < batch.length) {
      const missing = batch.filter((item) => !resultMap.has(item.idx));
      for (const m of missing) {
        const single = await classifyGuetBatchWithGemini([m]);
        const found = single.get(m.idx);
        if (found) resultMap.set(m.idx, found);
      }
    }

    return resultMap;
  } catch (err) {
    // If one corrupt file caused INVALID_ARGUMENT inside a multi-file batch, split and isolate
    if (batch.length > 1 && isInvalidArgumentError(err)) {
      const mid = Math.ceil(batch.length / 2);
      const left = await classifyGuetBatchWithGemini(batch.slice(0, mid));
      const right = await classifyGuetBatchWithGemini(batch.slice(mid));
      for (const [k, v] of left.entries()) resultMap.set(k, v);
      for (const [k, v] of right.entries()) resultMap.set(k, v);
      return resultMap;
    }
    throw err;
  }
}

function normalizeGuetCategory(raw: string | undefined): GuetSlotAssignment {
  const clean = (raw || '').trim().toLowerCase();
  if (VALID_GUET_SLOT_KEYS.has(clean)) {
    return clean as GuetDocSlotKey;
  }
  return 'unmatched';
}

function cleanPassportCandidate(raw: string | null | undefined): string | null {
  const val = (raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  if (val.length >= 5 && val.length <= 20 && /\d/.test(val)) {
    return val;
  }
  return null;
}

/**
 * Resolves conflicts when a student uploads both Original and English-translated copies
 * of High School Certificate or High School Transcript and the single-file pass placed both
 * into the same bucket.
 */
export function disambiguateOriginalVsTranslationPairs(
  items: GuetScannedFileItem[]
): GuetScannedFileItem[] {
  const out = items.map((item) => ({ ...item }));

  const reconcilePair = (origKey: GuetDocSlotKey, engKey: GuetDocSlotKey) => {
    const group = out.filter(
      (i) => i.guetCategory === origKey || i.guetCategory === engKey
    );
    if (group.length < 2) return;

    const isEnglishDoc = (item: GuetScannedFileItem) => {
      const lang = (item.documentLanguage || '').toLowerCase();
      const fname = item.originalFileName.toLowerCase();
      return (
        item.isTranslation ||
        /\benglish\b|\btranslated\b|\btranslation\b|\bnotarized\b/.test(
          `${lang} ${item.reason.toLowerCase()} ${fname}`
        )
      );
    };

    const nonEnglishOnes = group.filter((i) => !isEnglishDoc(i));
    const englishOnes = group.filter((i) => isEnglishDoc(i));

    if (nonEnglishOnes.length > 0 && englishOnes.length > 0) {
      for (const item of nonEnglishOnes) {
        item.guetCategory = origKey;
      }
      for (const item of englishOnes) {
        item.guetCategory = engKey;
      }
    }
  };

  reconcilePair('hs_cert_original', 'hs_cert_english');
  reconcilePair('hs_transcript_original', 'hs_transcript_english');

  return out;
}

export async function analyzeFilesForGuetRename(
  files: GuetAnalyzeInputFile[]
): Promise<GuetAnalyzeBatchResult> {
  if (files.length === 0) {
    return {
      items: [],
      detectedPassportNumber: '',
      detectedStudentName: '',
      detectedMajor: '',
    };
  }

  const results: GuetScannedFileItem[] = new Array(files.length);
  const pendingForAi: PendingGuetAiItem[] = [];

  // Phase 1: Check persistent SHA-256 cache & conservative local rule pre-classifier
  await Promise.all(
    files.map(async (f, idx) => {
      if (isVideoFile(f)) {
        results[idx] = {
          id: crypto.randomUUID(),
          storageKey: f.storageKey,
          originalFileName: f.originalFileName,
          mimeType: f.mimeType,
          fileSizeBytes: f.buffer.byteLength,
          previewUrl: f.previewUrl,
          guetCategory: 'unmatched',
          confidence: 0.99,
          reason: 'Video file is not part of the 13 GUET document slots.',
          documentLanguage: 'Video',
          isTranslation: false,
          extractedPassportNumber: null,
          extractedFullName: null,
          extractedMajor: null,
        };
        return;
      }

      const hashKey = computeRenameFileHash('guet_v1', f.buffer, f.originalFileName);
      const cached = await getCachedRenameClassification(hashKey);
      if (cached) {
        results[idx] = {
          id: crypto.randomUUID(),
          storageKey: f.storageKey,
          originalFileName: f.originalFileName,
          mimeType: f.mimeType,
          fileSizeBytes: f.buffer.byteLength,
          previewUrl: f.previewUrl,
          guetCategory: normalizeGuetCategory(cached.category),
          confidence: cached.confidence,
          reason: cached.reason,
          documentLanguage: cached.documentLanguage,
          isTranslation: cached.isTranslation,
          extractedPassportNumber: cleanPassportCandidate(cached.extractedPassportNumber),
          extractedFullName: cached.extractedFullName?.trim().toUpperCase() || null,
          extractedMajor: cached.extractedMajor?.trim().toUpperCase() || null,
        };
        return;
      }

      const extractedText = await extractLocalFileText(f);
      const localMatch = tryLocalGuetClassify(f, extractedText);
      if (localMatch && !localMatch.needsAiMetadata) {
        const cleanPass = cleanPassportCandidate(localMatch.extractedPassportNumber);
        results[idx] = {
          id: crypto.randomUUID(),
          storageKey: f.storageKey,
          originalFileName: f.originalFileName,
          mimeType: f.mimeType,
          fileSizeBytes: f.buffer.byteLength,
          previewUrl: f.previewUrl,
          guetCategory: localMatch.category,
          confidence: localMatch.confidence,
          reason: localMatch.reason,
          documentLanguage: localMatch.documentLanguage,
          isTranslation: localMatch.isTranslation,
          extractedPassportNumber: cleanPass,
          extractedFullName: localMatch.extractedFullName?.trim().toUpperCase() || null,
          extractedMajor: localMatch.extractedMajor?.trim().toUpperCase() || null,
        };
        await setCachedRenameClassification(hashKey, {
          category: localMatch.category,
          confidence: localMatch.confidence,
          reason: localMatch.reason,
          documentLanguage: localMatch.documentLanguage,
          isTranslation: localMatch.isTranslation,
          extractedPassportNumber: cleanPass,
          extractedFullName: localMatch.extractedFullName?.trim().toUpperCase() || null,
          extractedMajor: localMatch.extractedMajor?.trim().toUpperCase() || null,
        });
        return;
      }

      const optimized = await buildOptimizedFileContentParts(f, extractedText);
      pendingForAi.push({
        idx,
        file: f,
        hashKey,
        parts: optimized.parts,
        approxBytes: optimized.approxBytes,
      });
    })
  );

  // Phase 2: Send remaining ambiguous/image files in compact Gemini batches
  if (pendingForAi.length > 0) {
    const batches = chunkFilesIntoBatches(pendingForAi, 6, 10 * 1024 * 1024);
    for (const batch of batches) {
      const batchMap = await classifyGuetBatchWithGemini(batch);
      for (const item of batch) {
        const raw = batchMap.get(item.idx) || {};
        const guetCategory = normalizeGuetCategory(raw.guetCategory);
        const confidenceRaw = Number(raw.confidence);
        const confidence = Number.isFinite(confidenceRaw)
          ? Math.min(1, Math.max(0, confidenceRaw))
          : 0.75;
        const reason = (raw.reason || '').trim() || 'Identified from document content';
        const documentLanguage = (raw.documentLanguage || '').trim() || 'Unknown';
        const isTranslation = Boolean(raw.isTranslation);
        const extractedPassportNumber = cleanPassportCandidate(raw.extractedPassportNumber);
        const extractedFullName = raw.extractedFullName?.trim().toUpperCase() || null;
        const extractedMajor = raw.extractedMajor?.trim().toUpperCase() || null;

        results[item.idx] = {
          id: crypto.randomUUID(),
          storageKey: item.file.storageKey,
          originalFileName: item.file.originalFileName,
          mimeType: item.file.mimeType,
          fileSizeBytes: item.file.buffer.byteLength,
          previewUrl: item.file.previewUrl,
          guetCategory,
          confidence,
          reason,
          documentLanguage,
          isTranslation,
          extractedPassportNumber,
          extractedFullName,
          extractedMajor,
        };

        await setCachedRenameClassification(item.hashKey, {
          category: guetCategory,
          confidence,
          reason,
          documentLanguage,
          isTranslation,
          extractedPassportNumber,
          extractedFullName,
          extractedMajor,
        });
      }
    }
  }

  const disambiguated = disambiguateOriginalVsTranslationPairs(results);

  // Extract best Passport Number, Name, and Major prioritizing Passport -> Application Form -> CSCA -> Others
  const priorityOrder: GuetSlotAssignment[] = [
    'passport',
    'application_form',
    'csca_report',
    'study_plan',
    ...GUET_DOC_SLOTS.map((s) => s.key),
    'unmatched',
  ];

  const pickBestExtracted = (
    getter: (item: GuetScannedFileItem) => string | null
  ): string => {
    for (const cat of priorityOrder) {
      const match = disambiguated.find((item) => item.guetCategory === cat && getter(item));
      if (match) return getter(match) || '';
    }
    return '';
  };

  return {
    items: disambiguated,
    detectedPassportNumber: pickBestExtracted((i) => i.extractedPassportNumber),
    detectedStudentName: pickBestExtracted((i) => i.extractedFullName),
    detectedMajor: pickBestExtracted((i) => i.extractedMajor),
  };
}

export async function buildGuetRenamedZipBuffer(params: {
  passportNumber: string;
  studentName?: string;
  majorName?: string;
  items: Array<{
    originalFileName: string;
    guetCategory: GuetSlotAssignment;
    buffer: Buffer;
  }>;
}): Promise<{ zipBuffer: Buffer; zipFileName: string; includedCount: number }> {
  const assigned = assignGuetRenamedFilenames(params.items, params.passportNumber);
  const matched = assigned.filter(
    (entry): entry is typeof entry & { renamedFileName: string } =>
      Boolean(entry.renamedFileName)
  );

  if (matched.length === 0) {
    throw new Error(
      'No identified GUET documents to export. Upload documents or assign at least one file to a GUET slot.'
    );
  }

  const zip = new JSZip();
  for (const item of matched) {
    zip.file(item.renamedFileName, item.buffer);
  }

  const zipBuffer = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  const zipFileName = buildGuetZipFilename({
    passportNumber: params.passportNumber,
    studentName: params.studentName,
    majorName: params.majorName,
  });

  return {
    zipBuffer,
    zipFileName,
    includedCount: matched.length,
  };
}
