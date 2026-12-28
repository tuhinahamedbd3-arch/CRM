import crypto from 'node:crypto';
import { Type } from '@google/genai';
import JSZip from 'jszip';
import {
  NORMAL_DOC_SLOTS,
  VALID_NORMAL_SLOT_KEYS,
  assignNormalRenamedFilenames,
  buildNormalZipFilename,
  sanitizeNormalFolderName,
  type NormalDocSlotKey,
  type NormalScannedFileItem,
  type NormalSlotAssignment,
} from '../utils/normalFileRename.ts';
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
  tryLocalNormalClassify,
  withTimeout,
  type RenameContentPart,
} from './fileRenameAiHelper.ts';

export interface NormalAnalyzeInputFile {
  storageKey: string;
  originalFileName: string;
  mimeType: string;
  buffer: Buffer;
  previewUrl: string;
}

export interface NormalAnalyzeBatchResult {
  items: NormalScannedFileItem[];
  detectedStudentName: string;
}

interface RawGeminiNormalClassification {
  index?: number;
  normalCategory?: string;
  confidence?: number;
  reason?: string;
  documentLanguage?: string;
  isTranslation?: boolean;
  extractedFullName?: string | null;
}

interface PendingNormalAiItem {
  idx: number;
  file: NormalAnalyzeInputFile;
  hashKey: string;
  parts: RenameContentPart[];
  approxBytes: number;
}

const NORMAL_CATEGORIES_RULES = `Classify each file into EXACTLY ONE of these categories:
- "passport": Applicant's own Passport bio-data page (has passport number, MRZ, DOB, nationality). NOT a National ID card (NID), NOT Father/Mother passport.
- "bachelor_cert": Original Bachelor / Undergraduate Degree Certificate or Diploma (NOT translated, NOT High School).
- "bachelor_cert_translated": English or notarized translation of a Bachelor Degree Certificate / Diploma.
- "high_school_cert": High School / Secondary / HSC / SSC / A-Level / WAEC Graduation Certificate or Diploma (original or translated).
- "bachelor_transcript": Original Bachelor / Undergraduate Academic Transcript or Grade/Mark Sheet (NOT translated, NOT High School).
- "bachelor_transcript_translated": English or notarized translation of a Bachelor Academic Transcript / Mark Sheet.
- "high_school_transcript": High School / Secondary / HSC / SSC Academic Transcript or Mark Sheet.
- "english_proficiency": English Proficiency Certificate (IELTS, TOEFL, Duolingo DET, PTE, Medium of Instruction / MOI letter).
- "hsk": HSK Chinese Proficiency Test Score Report / Certificate.
- "medical_report": Foreigner Physical Examination Form, health checkup report, blood test, ECG, or chest X-ray medical report.
- "non_criminal": Police Clearance Certificate, Non-Criminal Record, or Good Conduct Certificate.
- "bank_statement": Bank balance certificate, bank account balance statement, or financial sponsor deposit certificate.
- "bank_transactions": Bank transaction history, account activity ledger, wire/bank transfer slip, or payment receipt.
- "photo": Standalone student passport/ID portrait headshot photo (only a person's photo).
- "recommendation_letter_1": Recommendation Letter / Reference Letter from a professor, teacher, principal, or supervisor.
- "research_proposal": Research Proposal, Study Plan, or Statement of Purpose (SOP).
- "work_certificate": Employment Certificate, Work Experience Letter, or Internship Certificate.
- "publication": Academic Publication, Journal Paper, Conference Paper, or Published Research Article.
- "resume": Short professional Resume (typically 1-page career summary labeled Resume).
- "application_form": University or Scholarship Admission Application Form.
- "cv": Curriculum Vitae (labeled CV / Curriculum Vitae or detailed academic CV).
- "award_certificate": Award, Honors, Competition, or Scholarship Certificate.
- "father_id": Father's National ID card (NID), Passport, or Citizen ID.
- "mother_id": Mother's National ID card (NID), Passport, or Citizen ID.
- "student_id": Student's National ID card (NID), Smart Card, Citizen ID, or University Student ID card (NOT passport).
- "salary_certificate": Salary Certificate, Income Statement, or Pay Slip Certificate (parent's or applicant's).
- "birth_certificate": Official Birth Certificate / Birth Registration Certificate.
- "family_record": Family Record, Family Register, Household Registration / Hukou, or Family Relationship / Kinship Certificate.
- "introduction_video": Self-introduction video script/metadata or video file.
- "unmatched": Only if the file clearly does not belong to ANY of the categories above.

Also extract for each file:
- extractedFullName: uppercase full name of the main student/applicant if clearly visible (else null).
- documentLanguage: primary language on the document (e.g. "English", "Arabic", "Bengali", "Chinese", "French", "Visual Photo").
- isTranslation: true ONLY if explicitly marked as a Translation / Certified Translation / Notarized Translation / 翻译件.
- reason: short 1-sentence reason describing what was observed.`;

const NORMAL_BATCH_PROMPT = `You are an expert international university admissions document classifier.
You will receive a numbered batch of files tagged with "=== FILE #0 ===", "=== FILE #1 ===", etc.
Inspect the ACTUAL CONTENT of each file independently (use filename only as a weak secondary hint).
${NORMAL_CATEGORIES_RULES}

Return a strict JSON array with EXACTLY ONE object per input file, preserving each file's "index" number (0, 1, 2, ...).`;

function parseRawNormalBatchJson(rawText: string | undefined): RawGeminiNormalClassification[] {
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
        (entry): entry is RawGeminiNormalClassification =>
          Boolean(entry && typeof entry === 'object' && !Array.isArray(entry))
      );
    }
    if (parsed && typeof parsed === 'object') {
      return [parsed as RawGeminiNormalClassification];
    }
    return [];
  } catch {
    return [];
  }
}

async function classifyNormalBatchWithGemini(
  batch: PendingNormalAiItem[]
): Promise<Map<number, RawGeminiNormalClassification>> {
  const resultMap = new Map<number, RawGeminiNormalClassification>();
  if (batch.length === 0) return resultMap;

  const parts: RenameContentPart[] = [
    {
      text: `${NORMAL_BATCH_PROMPT}\n\nTotal files in this batch: ${batch.length}. Return exactly ${batch.length} JSON items with index 0..${batch.length - 1}.`,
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
                    normalCategory: {
                      type: Type.STRING,
                      description: 'One of the 32 standard document keys or "unmatched".',
                    },
                    confidence: {
                      type: Type.NUMBER,
                      description: 'Confidence score from 0.0 to 1.0.',
                    },
                    reason: {
                      type: Type.STRING,
                      description: 'Short explanation of what was observed.',
                    },
                    documentLanguage: {
                      type: Type.STRING,
                      description: 'Primary language printed on the document.',
                    },
                    isTranslation: {
                      type: Type.BOOLEAN,
                      description: 'True if this is a certified/notarized translation.',
                    },
                    extractedFullName: {
                      type: Type.STRING,
                      nullable: true,
                      description: 'Applicant uppercase full name if printed.',
                    },
                  },
                  required: [
                    'index',
                    'normalCategory',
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
          `Gemini(${model}-normal-batch-${batch.length})`
        );
        return parseRawNormalBatchJson(response.text);
      },
      'Failed to analyze documents with Gemini.'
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

    // Self-heal only missing items if a multi-file response omitted any index
    if (batch.length > 1 && resultMap.size < batch.length) {
      const missing = batch.filter((item) => !resultMap.has(item.idx));
      for (const m of missing) {
        const single = await classifyNormalBatchWithGemini([m]);
        const found = single.get(m.idx);
        if (found) resultMap.set(m.idx, found);
      }
    }

    return resultMap;
  } catch (err) {
    // Isolate corrupt file if one item triggers INVALID_ARGUMENT in a batch
    if (batch.length > 1 && isInvalidArgumentError(err)) {
      const mid = Math.ceil(batch.length / 2);
      const left = await classifyNormalBatchWithGemini(batch.slice(0, mid));
      const right = await classifyNormalBatchWithGemini(batch.slice(mid));
      for (const [k, v] of left.entries()) resultMap.set(k, v);
      for (const [k, v] of right.entries()) resultMap.set(k, v);
      return resultMap;
    }
    throw err;
  }
}

function normalizeNormalCategory(raw: string | undefined): NormalSlotAssignment {
  const clean = (raw || '').trim().toLowerCase();
  if (VALID_NORMAL_SLOT_KEYS.has(clean)) {
    return clean as NormalDocSlotKey;
  }
  return 'unmatched';
}

export function disambiguateNormalPairs(
  items: NormalScannedFileItem[]
): NormalScannedFileItem[] {
  const out = items.map((item) => ({ ...item }));

  const reconcileTranslationPair = (
    origKey: NormalDocSlotKey,
    transKey: NormalDocSlotKey
  ) => {
    const group = out.filter(
      (i) => i.normalCategory === origKey || i.normalCategory === transKey
    );
    if (group.length < 2) return;
    const isTrans = (item: NormalScannedFileItem) => {
      const lang = (item.documentLanguage || '').toLowerCase();
      const fname = item.originalFileName.toLowerCase();
      return (
        item.isTranslation ||
        /\btranslated\b|\btranslation\b|\bnotarized\b/.test(
          `${lang} ${item.reason.toLowerCase()} ${fname}`
        )
      );
    };
    const origs = group.filter((i) => !isTrans(i));
    const trans = group.filter((i) => isTrans(i));
    if (origs.length > 0 && trans.length > 0) {
      origs.forEach((i) => {
        i.normalCategory = origKey;
      });
      trans.forEach((i) => {
        i.normalCategory = transKey;
      });
    }
  };

  reconcileTranslationPair('bachelor_cert', 'bachelor_cert_translated');
  reconcileTranslationPair('bachelor_transcript', 'bachelor_transcript_translated');

  // Pair recommendation letters cleanly as -1 and -2
  const recLetters = out.filter(
    (i) =>
      i.normalCategory === 'recommendation_letter_1' ||
      i.normalCategory === 'recommendation_letter_2'
  );
  if (recLetters.length >= 2) {
    recLetters[0].normalCategory = 'recommendation_letter_1';
    recLetters[1].normalCategory = 'recommendation_letter_2';
  }

  return out;
}

export async function analyzeFilesForNormalRename(
  files: NormalAnalyzeInputFile[]
): Promise<NormalAnalyzeBatchResult> {
  if (files.length === 0) {
    return { items: [], detectedStudentName: '' };
  }

  const results: NormalScannedFileItem[] = new Array(files.length);
  const pendingForAi: PendingNormalAiItem[] = [];

  // Phase 1: Check persistent SHA-256 cache & conservative local rules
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
          normalCategory: 'introduction_video',
          confidence: 0.99,
          reason: 'Video file identified as Introduction Video.',
          documentLanguage: 'Video',
          isTranslation: false,
          extractedFullName: null,
        };
        return;
      }

      const hashKey = computeRenameFileHash('normal_v1', f.buffer, f.originalFileName);
      const cached = await getCachedRenameClassification(hashKey);
      if (cached) {
        results[idx] = {
          id: crypto.randomUUID(),
          storageKey: f.storageKey,
          originalFileName: f.originalFileName,
          mimeType: f.mimeType,
          fileSizeBytes: f.buffer.byteLength,
          previewUrl: f.previewUrl,
          normalCategory: normalizeNormalCategory(cached.category),
          confidence: cached.confidence,
          reason: cached.reason,
          documentLanguage: cached.documentLanguage,
          isTranslation: cached.isTranslation,
          extractedFullName: cached.extractedFullName?.trim().toUpperCase() || null,
        };
        return;
      }

      const extractedText = await extractLocalFileText(f);
      const localMatch = tryLocalNormalClassify(f, extractedText);
      if (localMatch && !localMatch.needsAiMetadata) {
        const extractedFullName = localMatch.extractedFullName?.trim().toUpperCase() || null;
        results[idx] = {
          id: crypto.randomUUID(),
          storageKey: f.storageKey,
          originalFileName: f.originalFileName,
          mimeType: f.mimeType,
          fileSizeBytes: f.buffer.byteLength,
          previewUrl: f.previewUrl,
          normalCategory: localMatch.category,
          confidence: localMatch.confidence,
          reason: localMatch.reason,
          documentLanguage: localMatch.documentLanguage,
          isTranslation: localMatch.isTranslation,
          extractedFullName,
        };
        await setCachedRenameClassification(hashKey, {
          category: localMatch.category,
          confidence: localMatch.confidence,
          reason: localMatch.reason,
          documentLanguage: localMatch.documentLanguage,
          isTranslation: localMatch.isTranslation,
          extractedFullName,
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
      const batchMap = await classifyNormalBatchWithGemini(batch);
      for (const item of batch) {
        const raw = batchMap.get(item.idx) || {};
        const normalCategory = normalizeNormalCategory(raw.normalCategory);
        const confidenceRaw = Number(raw.confidence);
        const confidence = Number.isFinite(confidenceRaw)
          ? Math.min(1, Math.max(0, confidenceRaw))
          : 0.78;
        const reason = (raw.reason || '').trim() || 'Identified from document content';
        const documentLanguage = (raw.documentLanguage || '').trim() || 'Unknown';
        const isTranslation = Boolean(raw.isTranslation);
        const extractedFullName = raw.extractedFullName?.trim().toUpperCase() || null;

        results[item.idx] = {
          id: crypto.randomUUID(),
          storageKey: item.file.storageKey,
          originalFileName: item.file.originalFileName,
          mimeType: item.file.mimeType,
          fileSizeBytes: item.file.buffer.byteLength,
          previewUrl: item.file.previewUrl,
          normalCategory,
          confidence,
          reason,
          documentLanguage,
          isTranslation,
          extractedFullName,
        };

        await setCachedRenameClassification(item.hashKey, {
          category: normalCategory,
          confidence,
          reason,
          documentLanguage,
          isTranslation,
          extractedFullName,
        });
      }
    }
  }

  const disambiguated = disambiguateNormalPairs(results);

  const priorityOrder: NormalSlotAssignment[] = [
    'passport',
    'application_form',
    'bachelor_cert',
    'high_school_cert',
    ...NORMAL_DOC_SLOTS.map((s) => s.key),
    'unmatched',
  ];
  let detectedStudentName = '';
  for (const cat of priorityOrder) {
    const match = disambiguated.find((item) => item.normalCategory === cat && item.extractedFullName);
    if (match?.extractedFullName) {
      detectedStudentName = match.extractedFullName;
      break;
    }
  }

  return {
    items: disambiguated,
    detectedStudentName,
  };
}

export async function buildNormalRenamedZipBuffer(params: {
  folderName?: string;
  items: Array<{
    originalFileName: string;
    normalCategory: NormalSlotAssignment;
    buffer: Buffer;
  }>;
}): Promise<{ zipBuffer: Buffer; zipFileName: string; folderName: string; includedCount: number }> {
  const assigned = assignNormalRenamedFilenames(params.items);
  const matched = assigned.filter(
    (entry): entry is typeof entry & { renamedFileName: string } =>
      Boolean(entry.renamedFileName)
  );

  if (matched.length === 0) {
    throw new Error(
      'No identified documents to export. Upload files or select a document type from the dropdown.'
    );
  }

  const safeFolder = sanitizeNormalFolderName(params.folderName || '');
  const zip = new JSZip();
  const folder = zip.folder(safeFolder);
  for (const item of matched) {
    (folder || zip).file(item.renamedFileName, item.buffer);
  }

  const zipBuffer = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  const zipFileName = buildNormalZipFilename(safeFolder);
  return {
    zipBuffer,
    zipFileName,
    folderName: safeFolder,
    includedCount: matched.length,
  };
}
