import crypto from 'node:crypto';
import path from 'node:path';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import JSZip from 'jszip';
import mammoth from 'mammoth';
import { PDFDocument } from 'pdf-lib';
import {
  GUET_DOC_SLOTS,
  VALID_GUET_SLOT_KEYS,
  assignGuetRenamedFilenames,
  buildGuetZipFilename,
  type GuetDocSlotKey,
  type GuetScannedFileItem,
  type GuetSlotAssignment,
} from '../utils/guetFileRename.ts';
import { getRuntimeCrmConfig } from './runtimeConfig.ts';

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
  guetCategory?: string;
  confidence?: number;
  reason?: string;
  documentLanguage?: string;
  isTranslation?: boolean;
  extractedPassportNumber?: string | null;
  extractedFullName?: string | null;
  extractedMajor?: string | null;
}

const GUET_CLASSIFICATION_PROMPT = `You are an expert international Chinese university (GUET - Guilin University of Electronic Technology) admissions document classifier.
Inspect the ACTUAL CONTENT of this file (do NOT trust ambiguous filenames like "scan1.pdf" or "IMG_001.jpg") and classify it into EXACTLY ONE of the following 14 categories:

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

Also extract if clearly printed on this document:
- extractedPassportNumber: uppercase applicant passport number (no spaces, e.g. "A078885964") ONLY if clearly visible for the applicant (especially on passport, application_form, or csca_report). Otherwise null.
- extractedFullName: uppercase full name of the applicant (e.g. "KHALFAN ZAKI KARIM") if clearly printed on passport / application_form / csca_report. Otherwise null.
- extractedMajor: uppercase intended major / program of study (e.g. "COMPUTER SCIENCE AND TECHNOLOGY") if printed on application_form or study_plan. Otherwise null.
- documentLanguage: primary language printed on the document (e.g. "English", "Arabic", "French", "Bengali", "Chinese", "Bilingual Arabic/English", "Visual Photo").
- isTranslation: true ONLY if the document explicitly says Translation / Certified Translation / Notarized Translation / 翻译件 / Translated from another language.

Return strict JSON matching the schema.`;

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is missing in server configuration.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function isQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.toLowerCase().includes('quota exceeded')
  );
}

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function buildGuetContentParts(
  file: GuetAnalyzeInputFile
): Promise<Array<{ text: string } | { inlineData: { mimeType: string; data: string } }>> {
  const ext = path.extname(file.originalFileName).toLowerCase();
  const isDocx =
    file.mimeType ===
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    ext === '.docx';
  const isLegacyDoc = file.mimeType === 'application/msword' || ext === '.doc';
  const isText = file.mimeType === 'text/plain' || ext === '.txt';

  if (isDocx) {
    try {
      const parsed = await mammoth.extractRawText({ buffer: file.buffer });
      if (parsed.value?.trim()) {
        return [
          {
            text: `${GUET_CLASSIFICATION_PROMPT}\n\nOriginal file name (hint only, verify from content): "${file.originalFileName}"\n\n--- Document Text ---\n${parsed.value.slice(0, 22000)}`,
          },
        ];
      }
    } catch {
      // Fallback below
    }
    const asciiText = file.buffer
      .toString('utf8')
      .replace(/[^\x20-\x7E\n\r\t]/g, ' ')
      .slice(0, 16000);
    return [
      {
        text: `${GUET_CLASSIFICATION_PROMPT}\n\nOriginal file name: "${file.originalFileName}"\n\n--- Document Raw Text ---\n${asciiText}`,
      },
    ];
  }

  if (isLegacyDoc) {
    const asciiText = file.buffer
      .toString('utf8')
      .replace(/[^\x20-\x7E\n\r\t]/g, ' ')
      .slice(0, 16000);
    return [
      {
        text: `${GUET_CLASSIFICATION_PROMPT}\n\nOriginal file name: "${file.originalFileName}"\n\n--- Legacy DOC Raw Text ---\n${asciiText}`,
      },
    ];
  }

  if (isText) {
    return [
      {
        text: `${GUET_CLASSIFICATION_PROMPT}\n\nOriginal file name: "${file.originalFileName}"\n\n--- Text Content ---\n${file.buffer.toString('utf8').slice(0, 18000)}`,
      },
    ];
  }

  let effectiveBuffer = file.buffer;
  const isPdf = file.mimeType === 'application/pdf' || ext === '.pdf';
  if (isPdf && file.buffer.byteLength > 0) {
    try {
      const pdfDoc = await PDFDocument.load(file.buffer, { ignoreEncryption: true });
      const totalPages = pdfDoc.getPageCount();
      if (totalPages > 5) {
        const keepIndices = Array.from(new Set([0, 1, 2, 3, totalPages - 1])).filter(
          (i) => i >= 0 && i < totalPages
        );
        const trimmed = await PDFDocument.create();
        const copied = await trimmed.copyPages(pdfDoc, keepIndices);
        copied.forEach((p) => trimmed.addPage(p));
        effectiveBuffer = Buffer.from(await trimmed.save());
      }
    } catch {
      // Keep original PDF if pdf-lib cannot parse/trim
    }
  }

  const normalizedMime =
    file.mimeType === 'image/jpg'
      ? 'image/jpeg'
      : file.mimeType && file.mimeType !== 'application/octet-stream'
      ? file.mimeType
      : ext === '.pdf'
      ? 'application/pdf'
      : ext === '.png'
      ? 'image/png'
      : ext === '.webp'
      ? 'image/webp'
      : 'image/jpeg';

  return [
    {
      text: `${GUET_CLASSIFICATION_PROMPT}\n\nOriginal file name (secondary hint only; inspect the visual/document content carefully): "${file.originalFileName}"`,
    },
    {
      inlineData: {
        mimeType: normalizedMime,
        data: effectiveBuffer.toString('base64'),
      },
    },
  ];
}

function parseRawClassificationJson(rawText: string | undefined): RawGeminiGuetClassification {
  if (!rawText) return {};
  let cleaned = rawText
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```$/i, '')
    .trim();
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }
  try {
    const obj = JSON.parse(cleaned) as unknown;
    return obj && typeof obj === 'object' && !Array.isArray(obj)
      ? (obj as RawGeminiGuetClassification)
      : {};
  } catch {
    return {};
  }
}

async function classifySingleGuetFileWithGemini(
  file: GuetAnalyzeInputFile
): Promise<RawGeminiGuetClassification> {
  const ai = getGeminiClient();
  const aiCfg = getRuntimeCrmConfig().aiEngine;
  const modelCandidates = Array.from(
    new Set(
      [
        aiCfg.primaryModel,
        process.env.LLM_MODEL,
        'gemini-4-hydrogen',
        aiCfg.fallbackModel,
        'gemini-3.5-flash-lite',
      ].filter((m): m is string => Boolean(m && typeof m === 'string'))
    )
  );

  const parts = await buildGuetContentParts(file);
  const isPdf =
    file.mimeType === 'application/pdf' ||
    path.extname(file.originalFileName).toLowerCase() === '.pdf';
  const timeoutMs = isPdf ? 38000 : 24000;

  let lastError: unknown;
  let quotaHits = 0;

  for (const model of modelCandidates) {
    const thinkingLevel = model.includes('flash-lite')
      ? ThinkingLevel.MINIMAL
      : ThinkingLevel.LOW;
    try {
      const response = await withTimeout(
        ai.models.generateContent({
          model,
          contents: [{ role: 'user', parts }],
          config: {
            thinkingConfig: { thinkingLevel },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                guetCategory: {
                  type: Type.STRING,
                  description:
                    'One of the 13 GUET categories or "unmatched".',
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
                  description: 'True if the document is a certified/notarized translation.',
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
              required: ['guetCategory', 'confidence', 'reason', 'documentLanguage', 'isTranslation'],
            },
          },
        }),
        timeoutMs,
        `Gemini(${model})`
      );
      return parseRawClassificationJson(response.text);
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('GEMINI_API_KEY')) throw err;
      if (isQuotaError(err)) {
        quotaHits += 1;
        continue;
      }
      if (
        msg.includes('timed out') ||
        msg.includes('"code":400') ||
        msg.includes('"code":404') ||
        msg.includes('INVALID_ARGUMENT') ||
        msg.includes('NOT_FOUND')
      ) {
        continue;
      }
      await new Promise((r) => setTimeout(r, 250));
      try {
        const retryResp = await withTimeout(
          ai.models.generateContent({
            model,
            contents: [{ role: 'user', parts }],
            config: {
              thinkingConfig: { thinkingLevel },
              responseMimeType: 'application/json',
            },
          }),
          Math.min(timeoutMs, 16000),
          `Gemini(${model}-retry)`
        );
        return parseRawClassificationJson(retryResp.text);
      } catch (retryErr) {
        lastError = retryErr;
        if (isQuotaError(retryErr)) quotaHits += 1;
        continue;
      }
    }
  }

  if (quotaHits > 0 && isQuotaError(lastError)) {
    throw new Error(
      'Daily AI scan quota reached on this API key. Please wait for quota reset or select a billed Gemini key.'
    );
  }
  throw lastError instanceof Error
    ? lastError
    : new Error(`Failed to analyze "${file.originalFileName}" with Gemini.`);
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

  const concurrency = Math.min(
    6,
    Math.max(1, Number(getRuntimeCrmConfig().aiEngine.maxConcurrency) || 4)
  );
  const results: GuetScannedFileItem[] = new Array(files.length);
  let nextIdx = 0;

  const worker = async () => {
    while (true) {
      const idx = nextIdx++;
      if (idx >= files.length) break;
      const f = files[idx];
      const raw = await classifySingleGuetFileWithGemini(f);
      const guetCategory = normalizeGuetCategory(raw.guetCategory);
      const confidenceRaw = Number(raw.confidence);
      const confidence = Number.isFinite(confidenceRaw)
        ? Math.min(1, Math.max(0, confidenceRaw))
        : 0.75;

      results[idx] = {
        id: crypto.randomUUID(),
        storageKey: f.storageKey,
        originalFileName: f.originalFileName,
        mimeType: f.mimeType,
        fileSizeBytes: f.buffer.byteLength,
        previewUrl: f.previewUrl,
        guetCategory,
        confidence,
        reason: (raw.reason || '').trim() || 'Identified from document content',
        documentLanguage: (raw.documentLanguage || '').trim() || 'Unknown',
        isTranslation: Boolean(raw.isTranslation),
        extractedPassportNumber: cleanPassportCandidate(raw.extractedPassportNumber),
        extractedFullName: raw.extractedFullName?.trim().toUpperCase() || null,
        extractedMajor: raw.extractedMajor?.trim().toUpperCase() || null,
      };
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, files.length) }, () => worker())
  );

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
