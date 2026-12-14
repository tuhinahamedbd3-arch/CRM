import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import mammoth from 'mammoth';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import WordExtractor from 'word-extractor';
import type { DocumentType } from '../types/crm.ts';
import {
  classifyDocumentFromFilename,
  isChineseStudyCertificateFilename,
  isChineseVisaFilename,
  isCscaScoreFilename,
  isEnglishProficiencyFilename,
  isMedicalFilename,
  isNonCriminalFilename,
  isResumeOrCvFilename,
} from '../utils/docClassifier.ts';
import {
  APPLICATION_FORM_PROMPT,
  CHINESE_STUDY_CERTIFICATE_PROMPT,
  CHINESE_VISA_PROMPT,
  CLASSIFY_AND_EXTRACT_AUTO_PROMPT,
  CSCA_SCORE_REPORT_PROMPT,
  EDUCATION_DOC_PROMPT,
  ENGLISH_PROFICIENCY_PROMPT,
  MEDICAL_NON_CRIMINAL_PROMPT,
  OTHER_DOC_PROMPT,
  PARENT_ID_PROMPT,
  PASSPORT_EXTRACTION_PROMPT,
  RESUME_CV_PROMPT,
  buildGapFillingPrompt,
} from './prompts.ts';
import { getRuntimeCrmConfig } from './runtimeConfig.ts';

export interface DocumentInputPayload {
  tempId: string;
  fileName: string;
  mimeType: string;
  buffer: Buffer;
  requestedType: DocumentType;
}

export interface GapFieldDescriptor {
  key: string;
  label: string;
  description: string;
}

export interface GapFinding {
  key: string;
  value: string;
  confidence: number;
  contextSnippet?: string;
}

export interface BundleFallbackFinding {
  key: string;
  value: string;
  confidence: number;
  sourceDocument: string;
  sourceDocumentType: DocumentType;
}

export interface BundleExtractionResult {
  detectedTypes: Record<string, DocumentType>;
  byFile: Record<string, Record<string, unknown>>;
  fallbackFindings: BundleFallbackFinding[];
}

export interface IMultimodalExtractor {
  classifyDocument(doc: DocumentInputPayload): Promise<DocumentType>;
  extractPrimaryDocument(
    doc: DocumentInputPayload,
    resolvedType: DocumentType
  ): Promise<Record<string, unknown>>;
  extractGapFields(
    doc: DocumentInputPayload,
    resolvedType: DocumentType,
    missingFields: GapFieldDescriptor[]
  ): Promise<GapFinding[]>;
  extractStudentBundle?(
    docs: DocumentInputPayload[]
  ): Promise<BundleExtractionResult>;
  extractLightDocumentBatch?(
    items: Array<{ doc: DocumentInputPayload; resolvedType: DocumentType }>
  ): Promise<Record<string, Record<string, unknown>>>;
}

const VALID_DOC_TYPES = new Set<DocumentType>([
  'Passport',
  'Application Form',
  'Father NID/Passport',
  'Mother NID/Passport',
  'Transcript',
  'Certificate',
  'Birth Certificate',
  'Bank Certificate',
  'Other',
]);

export type GeminiContentPart =
  | { text: string }
  | { inlineData: { mimeType: string; data: string } };

export interface PreparedDocumentContent {
  parts: GeminiContentPart[];
  isTextOnly: boolean;
  lane: 'text_word' | 'text_plain' | 'text_pdf' | 'vision_pdf' | 'vision_image';
}

interface CachedPreparedBase {
  baseParts: GeminiContentPart[];
  isTextOnly: boolean;
  lane: PreparedDocumentContent['lane'];
}

const preparedDocCache = new WeakMap<Buffer, Map<string, Promise<CachedPreparedBase>>>();
const wordExtractor = new WordExtractor();

function isCleanExtractedText(text: string): boolean {
  const compact = text.replace(/\s+/g, '');
  if (compact.length < 140) return false;
  const wordCount = text.trim().split(/\s+/).filter(Boolean).length;
  if (wordCount < 20) return false;
  let badChars = 0;
  for (let i = 0; i < compact.length; i += 1) {
    const code = compact.charCodeAt(i);
    if (code === 0xfffd || code < 0x20) {
      badChars += 1;
    }
  }
  return badChars / compact.length < 0.08;
}

async function extractCleanDigitalPdfText(
  buffer: Buffer,
  maxPages = 4
): Promise<string | null> {
  if (buffer.byteLength < 64) return null;
  let pdfDoc: Awaited<ReturnType<typeof pdfjsLib.getDocument>['promise']> | null = null;
  try {
    const loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(buffer),
      useSystemFonts: true,
      verbosity: 0,
    });
    pdfDoc = await loadingTask.promise;
    const pagesToRead = Math.min(pdfDoc.numPages, maxPages);
    const pageTexts = await Promise.all(
      Array.from({ length: pagesToRead }, async (_unused, idx) => {
        const pageNum = idx + 1;
        const page = await pdfDoc!.getPage(pageNum);
        const tc = await page.getTextContent();
        const line = (tc.items as Array<{ str?: string }>)
          .map((item) => item.str || '')
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
        return line ? `--- Page ${pageNum} ---\n${line}` : '';
      })
    );
    const combined = pageTexts.filter(Boolean).join('\n\n').trim();
    if (!isCleanExtractedText(combined)) {
      return null;
    }
    return combined.slice(0, 26000);
  } catch {
    return null;
  } finally {
    if (pdfDoc) {
      try {
        const closable = pdfDoc as unknown as {
          cleanup?: () => Promise<void> | void;
          destroy?: () => Promise<void> | void;
        };
        if (typeof closable.destroy === 'function') {
          await closable.destroy();
        } else if (typeof closable.cleanup === 'function') {
          await closable.cleanup();
        }
      } catch {
        // Ignore cleanup errors
      }
    }
  }
}

async function computePreparedBase(
  doc: DocumentInputPayload,
  skipDigitalPdfText: boolean
): Promise<CachedPreparedBase> {
  const ext = path.extname(doc.fileName).toLowerCase();
  const isDocx =
    doc.mimeType ===
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    ext === '.docx';
  const isLegacyDoc = doc.mimeType === 'application/msword' || ext === '.doc';
  const isText = doc.mimeType === 'text/plain' || ext === '.txt';

  if (isDocx) {
    try {
      const parsed = await mammoth.extractRawText({ buffer: doc.buffer });
      if (parsed.value?.trim()) {
        return {
          isTextOnly: true,
          lane: 'text_word',
          baseParts: [
            {
              text: `--- Document Text (${doc.fileName}) ---\n${parsed.value.slice(0, 25000)}`,
            },
          ],
        };
      }
    } catch (err) {
      console.warn(`mammoth docx parse fallback for ${doc.fileName}:`, err);
    }
    const rawAscii = doc.buffer
      .toString('utf8')
      .replace(/[^\x20-\x7E\n\r\t]/g, ' ')
      .slice(0, 18000);
    return {
      isTextOnly: true,
      lane: 'text_word',
      baseParts: [
        {
          text: `--- Document Text Fallback (${doc.fileName}) ---\n${rawAscii}`,
        },
      ],
    };
  }

  if (isLegacyDoc) {
    try {
      const extracted = await wordExtractor.extract(doc.buffer);
      const body = extracted.getBody()?.trim();
      if (body) {
        return {
          isTextOnly: true,
          lane: 'text_word',
          baseParts: [
            {
              text: `--- Legacy DOC Text (${doc.fileName}) ---\n${body.slice(0, 25000)}`,
            },
          ],
        };
      }
    } catch (err) {
      console.warn(`word-extractor fallback for ${doc.fileName}:`, err);
    }
    const rawAscii = doc.buffer
      .toString('utf8')
      .replace(/[^\x20-\x7E\n\r\t]/g, ' ')
      .slice(0, 18000);
    return {
      isTextOnly: true,
      lane: 'text_word',
      baseParts: [
        {
          text: `--- Legacy DOC Text (${doc.fileName}) ---\n${rawAscii}`,
        },
      ],
    };
  }

  if (isText) {
    return {
      isTextOnly: true,
      lane: 'text_plain',
      baseParts: [
        {
          text: `--- Text Document (${doc.fileName}) ---\n${doc.buffer.toString('utf8').slice(0, 25000)}`,
        },
      ],
    };
  }

  const isPdf = doc.mimeType === 'application/pdf' || ext === '.pdf';

  if (isPdf && !skipDigitalPdfText && !isChineseVisaFilename(doc.fileName)) {
    const digitalPdfText = await extractCleanDigitalPdfText(doc.buffer, 4);
    if (digitalPdfText) {
      return {
        isTextOnly: true,
        lane: 'text_pdf',
        baseParts: [
          {
            text: `--- Digital PDF Text (${doc.fileName}) ---\n${digitalPdfText}`,
          },
        ],
      };
    }
  }

  let effectiveBuffer = doc.buffer;
  if (isPdf && doc.buffer.byteLength > 0) {
    try {
      const pdfDoc = await PDFDocument.load(doc.buffer, { ignoreEncryption: true });
      const totalPages = pdfDoc.getPageCount();
      const maxPagesToSend = 3;
      if (totalPages > maxPagesToSend) {
        const keepIndices = Array.from(new Set([0, 1, totalPages - 1])).filter(
          (i) => i >= 0 && i < totalPages
        );
        const trimmed = await PDFDocument.create();
        const copied = await trimmed.copyPages(pdfDoc, keepIndices);
        copied.forEach((p) => trimmed.addPage(p));
        effectiveBuffer = Buffer.from(await trimmed.save());
      }
    } catch {
      // Keep original PDF buffer if pdf-lib cannot parse/trim it
    }
  }

  const normalizedMime =
    doc.mimeType === 'image/jpg'
      ? 'image/jpeg'
      : doc.mimeType && doc.mimeType !== 'application/octet-stream'
      ? doc.mimeType
      : ext === '.pdf'
      ? 'application/pdf'
      : ext === '.png'
      ? 'image/png'
      : ext === '.webp'
      ? 'image/webp'
      : 'image/jpeg';

  return {
    isTextOnly: false,
    lane: isPdf ? 'vision_pdf' : 'vision_image',
    baseParts: [
      {
        inlineData: {
          mimeType: normalizedMime,
          data: effectiveBuffer.toString('base64'),
        },
      },
    ],
  };
}

export async function prepareDocumentPartsForExtraction(
  doc: DocumentInputPayload,
  prompt?: string,
  options: { skipDigitalPdfText?: boolean } = {}
): Promise<PreparedDocumentContent> {
  const skipDigitalPdfText = Boolean(options.skipDigitalPdfText);
  const cacheKey = `${doc.fileName}::${skipDigitalPdfText ? 'vision' : 'auto'}`;
  let byKey = preparedDocCache.get(doc.buffer);
  if (!byKey) {
    byKey = new Map();
    preparedDocCache.set(doc.buffer, byKey);
  }
  let basePromise = byKey.get(cacheKey);
  if (!basePromise) {
    basePromise = computePreparedBase(doc, skipDigitalPdfText);
    byKey.set(cacheKey, basePromise);
  }
  const base = await basePromise;
  if (!prompt) {
    return {
      parts: [...base.baseParts],
      isTextOnly: base.isTextOnly,
      lane: base.lane,
    };
  }
  if (base.isTextOnly && base.baseParts.length === 1 && 'text' in base.baseParts[0]) {
    return {
      parts: [{ text: `${prompt}\n\n${base.baseParts[0].text}` }],
      isTextOnly: true,
      lane: base.lane,
    };
  }
  return {
    parts: [{ text: prompt }, ...base.baseParts],
    isTextOnly: base.isTextOnly,
    lane: base.lane,
  };
}

async function buildContentParts(
  doc: DocumentInputPayload,
  prompt?: string,
  options?: { skipDigitalPdfText?: boolean }
): Promise<GeminiContentPart[]> {
  const prepared = await prepareDocumentPartsForExtraction(doc, prompt, options);
  return prepared.parts;
}

function safeJsonParse<T extends Record<string, unknown>>(
  rawText: string | undefined,
  fallback: T
): T {
  if (!rawText) return fallback;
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
    const parsed = JSON.parse(cleaned) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as T;
    }
    return fallback;
  } catch {
    return fallback;
  }
}

function isQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.toLowerCase().includes('quota exceeded')
  );
}

function isTransientOverloadError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('503') ||
    msg.includes('502') ||
    msg.includes('504') ||
    msg.includes('500') ||
    msg.includes('unavailable') ||
    msg.includes('high demand') ||
    msg.includes('overloaded') ||
    msg.includes('service unavailable') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('socket hang up') ||
    msg.includes('fetch failed')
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

let cachedFastModel: string | null = null;
const modelCooldownUntil = new Map<string, number>();

const MAX_CONCURRENT_VISION_CALLS = 10;
let activeVisionCalls = 0;
const visionSlotWaiters: Array<() => void> = [];

async function runWithVisionSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (activeVisionCalls >= MAX_CONCURRENT_VISION_CALLS) {
    await new Promise<void>((resolve) => visionSlotWaiters.push(resolve));
  }
  activeVisionCalls += 1;
  try {
    return await fn();
  } finally {
    activeVisionCalls = Math.max(0, activeVisionCalls - 1);
    const next = visionSlotWaiters.shift();
    if (next) next();
  }
}

export class GeminiMultimodalExtractor implements IMultimodalExtractor {
  private readonly modelCandidates: string[];

  constructor(modelName?: string) {
    const preferred = modelName || process.env.LLM_MODEL;
    const list = [
      ...(cachedFastModel ? [cachedFastModel] : []),
      ...(preferred ? [preferred] : []),
      'gemini-3.5-flash-lite',
      'gemini-4-hydrogen',
    ];
    this.modelCandidates = Array.from(new Set(list));
  }

  private getClient(): GoogleGenAI {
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

  private buildConfig(model: string) {
    const thinkingLevel = model.includes('flash-lite')
      ? ThinkingLevel.MINIMAL
      : ThinkingLevel.LOW;
    return {
      thinkingConfig: { thinkingLevel },
      responseMimeType: 'application/json',
    };
  }

  private getConfiguredCandidates(
    preferFastLite: boolean,
    preferStrongModel = false
  ): string[] {
    const aiCfg = getRuntimeCrmConfig().aiEngine;
    const primary = aiCfg.primaryModel || this.modelCandidates[0] || 'gemini-3.5-flash-lite';
    const fallback = aiCfg.fallbackModel || 'gemini-4-hydrogen';
    const now = Date.now();
    const primaryCooled = (modelCooldownUntil.get(primary) ?? 0) > now;
    const liteModel =
      fallback.includes('flash-lite')
        ? fallback
        : primary.includes('flash-lite')
        ? primary
        : 'gemini-3.5-flash-lite';
    const strongModel =
      !fallback.includes('flash-lite')
        ? fallback
        : !primary.includes('flash-lite')
        ? primary
        : 'gemini-4-hydrogen';

    const useLiteFirst = !preferStrongModel && (preferFastLite || aiCfg.fastLiteClassification);

    const baseCandidates = preferStrongModel
      ? [strongModel, primary, fallback, ...this.modelCandidates]
      : useLiteFirst
      ? [liteModel, primary, fallback, ...this.modelCandidates]
      : primaryCooled && cachedFastModel
      ? [cachedFastModel, fallback, ...this.modelCandidates, primary]
      : cachedFastModel
      ? [primary, cachedFastModel, fallback, ...this.modelCandidates]
      : [primary, fallback, ...this.modelCandidates];

    const unique = Array.from(new Set(baseCandidates.filter(Boolean)));
    const healthy = unique.filter((m) => (modelCooldownUntil.get(m) ?? 0) <= now);
    const cooled = unique.filter((m) => (modelCooldownUntil.get(m) ?? 0) > now);
    return [...healthy, ...cooled];
  }

  private async generateWithModelFallback(
    parts: GeminiContentPart[],
    timeoutMs = 30000,
    options: {
      allowRetry?: boolean;
      preferFastLite?: boolean;
      preferStrongModel?: boolean;
      isTextOnly?: boolean;
    } = {}
  ): Promise<string | undefined> {
    const {
      allowRetry = true,
      preferFastLite = false,
      preferStrongModel = false,
      isTextOnly = false,
    } = options;
    const ai = this.getClient();
    let lastError: unknown;
    let quotaHits = 0;

    // Reorder dynamically if cachedFastModel, Control Panel model, or overload cooldown updated
    const orderedModels = this.getConfiguredCandidates(preferFastLite, preferStrongModel);

    const invokeModel = async (model: string, ms: number, tag: string) => {
      const exec = () =>
        withTimeout(
          ai.models.generateContent({
            model,
            contents: [{ role: 'user', parts }],
            config: this.buildConfig(model),
          }),
          ms,
          tag
        );
      return isTextOnly ? exec() : runWithVisionSlot(exec);
    };

    for (const model of orderedModels) {
      try {
        const response = await invokeModel(model, timeoutMs, `Gemini(${model})`);
        modelCooldownUntil.delete(model);
        if (!preferFastLite && !preferStrongModel) {
          cachedFastModel = model;
        }
        return response.text;
      } catch (err) {
        lastError = err;
        const msg = err instanceof Error ? err.message : '';
        if (msg.includes('GEMINI_API_KEY')) throw err;
        if (isQuotaError(err)) {
          // Brief jittered retry for parallel 20-worker RPM bursts before cooling model for 15s
          await new Promise((r) => setTimeout(r, 350 + Math.random() * 450));
          try {
            const burstRetry = await invokeModel(model, timeoutMs, `Gemini(${model}-burst)`);
            modelCooldownUntil.delete(model);
            if (!preferFastLite && !preferStrongModel) {
              cachedFastModel = model;
            }
            return burstRetry.text;
          } catch (burstErr) {
            lastError = burstErr;
            quotaHits += 1;
            modelCooldownUntil.set(model, Date.now() + 15_000);
            if (cachedFastModel === model) cachedFastModel = null;
            continue;
          }
        }
        // Fail over immediately on 503 high-demand / unavailable errors and cool down model
        if (isTransientOverloadError(err)) {
          modelCooldownUntil.set(model, Date.now() + 30_000);
          if (cachedFastModel === model) cachedFastModel = null;
          continue;
        }
        // Never re-stall on timeout or client-side 4xx config/model errors: rotate immediately
        if (
          !allowRetry ||
          msg.includes('timed out') ||
          msg.includes('"code":400') ||
          msg.includes('"code":404') ||
          msg.includes('INVALID_ARGUMENT') ||
          msg.includes('NOT_FOUND')
        ) {
          if (msg.includes('timed out')) {
            modelCooldownUntil.set(model, Date.now() + 30_000);
          }
          if (cachedFastModel === model) cachedFastModel = null;
          continue;
        }
        // Single short retry for transient socket/5xx errors using full timeoutMs
        await new Promise((r) => setTimeout(r, 250));
        try {
          const retryResp = await invokeModel(
            model,
            Math.max(timeoutMs, 25000),
            `Gemini(${model}-retry)`
          );
          modelCooldownUntil.delete(model);
          if (!preferFastLite && !preferStrongModel) {
            cachedFastModel = model;
          }
          return retryResp.text;
        } catch (retryErr) {
          lastError = retryErr;
          if (isQuotaError(retryErr)) {
            quotaHits += 1;
            modelCooldownUntil.set(model, Date.now() + 15_000);
          } else if (isTransientOverloadError(retryErr)) {
            modelCooldownUntil.set(model, Date.now() + 30_000);
          }
          if (cachedFastModel === model) cachedFastModel = null;
          continue;
        }
      }
    }

    if (quotaHits > 0 && isQuotaError(lastError)) {
      throw new Error(
        'Daily AI scan quota reached on this free-tier API key. Please wait for quota reset or configure a billed Gemini key.'
      );
    }
    throw lastError;
  }

  async classifyDocument(doc: DocumentInputPayload): Promise<DocumentType> {
    if (doc.requestedType !== 'Auto-detect') {
      return doc.requestedType;
    }

    const fromName = classifyDocumentFromFilename(doc.fileName);
    if (fromName) {
      return fromName;
    }

    const prepared = await prepareDocumentPartsForExtraction(
      doc,
      `File name: "${doc.fileName}".\n${CLASSIFY_AND_EXTRACT_AUTO_PROMPT}\nRespond strictly with JSON {"detectedType": "<one of the 9 types>"}.`
    );

    const rawText = await this.generateWithModelFallback(prepared.parts, 20000, {
      allowRetry: false,
      preferFastLite: true,
      isTextOnly: prepared.isTextOnly,
    });
    const parsed = safeJsonParse<{ detectedType?: string }>(rawText, {});
    const candidate = parsed.detectedType as DocumentType | undefined;
    if (candidate && VALID_DOC_TYPES.has(candidate)) {
      return candidate;
    }

    return 'Other';
  }

  async extractPrimaryDocument(
    doc: DocumentInputPayload,
    resolvedType: DocumentType
  ): Promise<Record<string, unknown>> {
    let prompt = OTHER_DOC_PROMPT;
    const isAcademicDoc =
      (resolvedType === 'Transcript' || resolvedType === 'Certificate') &&
      !isChineseStudyCertificateFilename(doc.fileName) &&
      !isChineseVisaFilename(doc.fileName);

    if (resolvedType === 'Passport') {
      prompt = PASSPORT_EXTRACTION_PROMPT;
    } else if (resolvedType === 'Application Form') {
      prompt = APPLICATION_FORM_PROMPT;
    } else if (resolvedType === 'Father NID/Passport') {
      prompt = PARENT_ID_PROMPT('Father');
    } else if (resolvedType === 'Mother NID/Passport') {
      prompt = PARENT_ID_PROMPT('Mother');
    } else if (resolvedType === 'Transcript' || resolvedType === 'Certificate') {
      if (isChineseStudyCertificateFilename(doc.fileName)) {
        prompt = CHINESE_STUDY_CERTIFICATE_PROMPT;
      } else if (isChineseVisaFilename(doc.fileName)) {
        prompt = CHINESE_VISA_PROMPT;
      } else {
        prompt = EDUCATION_DOC_PROMPT;
      }
    } else if (resolvedType === 'Other') {
      if (isResumeOrCvFilename(doc.fileName)) {
        prompt = RESUME_CV_PROMPT;
      } else if (isChineseStudyCertificateFilename(doc.fileName)) {
        prompt = CHINESE_STUDY_CERTIFICATE_PROMPT;
      } else if (isChineseVisaFilename(doc.fileName)) {
        prompt = CHINESE_VISA_PROMPT;
      } else if (isCscaScoreFilename(doc.fileName)) {
        prompt = CSCA_SCORE_REPORT_PROMPT;
      } else if (isEnglishProficiencyFilename(doc.fileName)) {
        prompt = ENGLISH_PROFICIENCY_PROMPT;
      } else if (isMedicalFilename(doc.fileName) || isNonCriminalFilename(doc.fileName)) {
        prompt = MEDICAL_NON_CRIMINAL_PROMPT;
      }
    }

    const skipDigitalPdfText =
      resolvedType === 'Passport' ||
      resolvedType === 'Father NID/Passport' ||
      resolvedType === 'Mother NID/Passport' ||
      isChineseVisaFilename(doc.fileName);
    const prepared = await prepareDocumentPartsForExtraction(doc, prompt, {
      skipDigitalPdfText,
    });
    const isPdf =
      doc.mimeType === 'application/pdf' || doc.fileName.toLowerCase().endsWith('.pdf');
    const isImage = doc.mimeType.startsWith('image/');
    const hybridEnabled = getRuntimeCrmConfig().aiEngine.hybridMultiEngine;
    const isHeavyDoc =
      resolvedType === 'Passport' ||
      resolvedType === 'Application Form' ||
      resolvedType === 'Father NID/Passport' ||
      resolvedType === 'Mother NID/Passport' ||
      resolvedType === 'Transcript' ||
      resolvedType === 'Certificate';
    // Digital PDFs & Word/TXT run in the fast Text Lane; only image/scanned docs need full Vision timeouts
    const primaryTimeoutMs = prepared.isTextOnly
      ? 14000
      : isPdf
      ? 32000
      : isImage
      ? 22000
      : 18000;
    const rawText = await this.generateWithModelFallback(prepared.parts, primaryTimeoutMs, {
      allowRetry: true,
      preferFastLite: prepared.isTextOnly || !isHeavyDoc,
      preferStrongModel: !prepared.isTextOnly && hybridEnabled && isHeavyDoc,
      isTextOnly: prepared.isTextOnly,
    });
    const parsed = safeJsonParse<Record<string, unknown>>(rawText, {});

    if (isAcademicDoc) {
      const inst = typeof parsed.institutionName === 'string' ? parsed.institutionName.trim() : '';
      const endDt =
        typeof parsed.graduationOrEndDate === 'string' ? parsed.graduationOrEndDate.trim() : '';
      const looksLikeBoardOnly =
        !inst ||
        /^(cambridge|university of cambridge|pearson edexcel|edexcel|ministry|ministere|examination|board of intermediate|national center)/i.test(
          inst
        );
      if (looksLikeBoardOnly || !endDt) {
        try {
          const rescuePrompt = `${prompt}\n\nRETRY FOCUS: Inspect the entire page carefully (even faint text over patterned watermarks). Look specifically for the school/college/university name after "of " below the student name (e.g. "of THE LYCEUM SCHOOL KARACHI") and the examination series / completion date (e.g. "June 2024"). Never confuse Cambridge International Education or an exam board with the school name.`;
          const rescuePrepared = await prepareDocumentPartsForExtraction(doc, rescuePrompt, {
            skipDigitalPdfText: true,
          });
          const rescueRaw = await this.generateWithModelFallback(rescuePrepared.parts, 15000, {
            allowRetry: false,
            preferFastLite: false,
            preferStrongModel: true,
            isTextOnly: rescuePrepared.isTextOnly,
          });
          const rescueParsed = safeJsonParse<Record<string, unknown>>(rescueRaw, {});
          if (Object.keys(rescueParsed).length > 0) {
            return {
              ...parsed,
              ...rescueParsed,
              institutionName:
                (typeof rescueParsed.institutionName === 'string' &&
                  rescueParsed.institutionName.trim()) ||
                parsed.institutionName ||
                null,
              graduationOrEndDate:
                (typeof rescueParsed.graduationOrEndDate === 'string' &&
                  rescueParsed.graduationOrEndDate.trim()) ||
                parsed.graduationOrEndDate ||
                null,
              educationLevel:
                rescueParsed.educationLevel && rescueParsed.educationLevel !== 'unknown'
                  ? rescueParsed.educationLevel
                  : parsed.educationLevel,
            };
          }
        } catch {
          // Keep initial parsed result if strong-model rescue fails
        }
      }
    }

    return parsed;
  }

  async extractLightDocumentBatch(
    items: Array<{ doc: DocumentInputPayload; resolvedType: DocumentType }>
  ): Promise<Record<string, Record<string, unknown>>> {
    if (items.length === 0) return {};
    const parts: GeminiContentPart[] = [
      {
        text: `You are an admissions document batch extractor. Inspect all ${items.length} supporting student document(s) attached below in ONE pass and return strictly JSON:
{
  "byFile": {
    "<exact fileName>": {
      "detectedType": "<Other | Bank Certificate | Birth Certificate | Certificate | Transcript | Application Form>",
      "docCategory": "<medical | non_criminal | bank_certificate | birth_certificate | recommendation | other>",
      "issueDate": "<YYYY-MM-DD or YYYY-MM or null>",
      "expiryDate": "<YYYY-MM-DD or null>",
      "dateOfBirth": "<YYYY-MM-DD or null>",
      "phone": "<string or null>",
      "email": "<string or null>",
      "address": "<UPPERCASE residential address or null>",
      "fatherName": "<string or null>",
      "motherName": "<string or null>",
      "summary": "<concise 1-sentence summary of document key facts>"
    }
  }
}
CRITICAL: Normalize any non-Gregorian date (E.C./B.S./B.E./A.H.) to Gregorian AD YYYY-MM-DD. Keys inside "byFile" MUST match each exact fileName below.`,
      },
    ];

    const preparedItems = await Promise.all(
      items.map(async (item) => ({
        item,
        prepared: await prepareDocumentPartsForExtraction(item.doc),
      }))
    );

    let allTextOnly = true;
    for (let i = 0; i < preparedItems.length; i += 1) {
      const {
        item: { doc, resolvedType },
        prepared,
      } = preparedItems[i];
      if (!prepared.isTextOnly) allTextOnly = false;
      parts.push({
        text: `\n=== FILE ${i + 1}: "${doc.fileName}" (Hint: ${resolvedType}) ===`,
      });
      parts.push(...prepared.parts);
    }

    const rawText = await this.generateWithModelFallback(parts, allTextOnly ? 16000 : 28000, {
      allowRetry: false,
      preferFastLite: true,
      isTextOnly: allTextOnly,
    });
    const parsed = safeJsonParse<{ byFile?: Record<string, Record<string, unknown>> }>(
      rawText,
      {}
    );
    return parsed.byFile && typeof parsed.byFile === 'object' ? parsed.byFile : {};
  }

  async extractGapFields(
    doc: DocumentInputPayload,
    resolvedType: DocumentInputPayload['requestedType'],
    missingFields: GapFieldDescriptor[]
  ): Promise<GapFinding[]> {
    if (missingFields.length === 0) return [];
    const prompt = buildGapFillingPrompt(missingFields, doc.fileName, resolvedType);

    // Engine 4 Dual-Provider Split: offload gap-filling to OpenAI Vision when configured
    const openAiKey = process.env.OPENAI_API_KEY;
    if (
      openAiKey &&
      getRuntimeCrmConfig().aiEngine.hybridMultiEngine &&
      doc.mimeType.startsWith('image/')
    ) {
      try {
        const baseUrl = process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1';
        const resp = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${openAiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: 'gpt-4o-mini',
            response_format: { type: 'json_object' },
            messages: [
              {
                role: 'user',
                content: [
                  { type: 'text', text: prompt },
                  {
                    type: 'image_url',
                    image_url: {
                      url: `data:${doc.mimeType};base64,${doc.buffer.toString('base64')}`,
                    },
                  },
                ],
              },
            ],
          }),
          signal: AbortSignal.timeout(18000),
        });
        if (resp.ok) {
          const json = (await resp.json()) as {
            choices?: Array<{ message?: { content?: string } }>;
          };
          const oaParsed = safeJsonParse<{ findings?: GapFinding[] }>(
            json.choices?.[0]?.message?.content,
            {}
          );
          if (Array.isArray(oaParsed.findings)) {
            return oaParsed.findings;
          }
        }
      } catch {
        // Fall back seamlessly to Gemini Flash-Lite gap fill
      }
    }

    const prepared = await prepareDocumentPartsForExtraction(doc, prompt);
    const isPdf =
      doc.mimeType === 'application/pdf' || doc.fileName.toLowerCase().endsWith('.pdf');
    const rawText = await this.generateWithModelFallback(
      prepared.parts,
      prepared.isTextOnly ? 14000 : isPdf ? 30000 : 20000,
      {
        allowRetry: false,
        preferFastLite: true,
        isTextOnly: prepared.isTextOnly,
      }
    );
    const parsed = safeJsonParse<{ findings?: GapFinding[] }>(rawText, {});
    return Array.isArray(parsed.findings) ? parsed.findings : [];
  }
}

export class OpenAICompatibleExtractor implements IMultimodalExtractor {
  private readonly geminiFallback = new GeminiMultimodalExtractor();

  async classifyDocument(doc: DocumentInputPayload): Promise<DocumentType> {
    return this.geminiFallback.classifyDocument(doc);
  }

  async extractPrimaryDocument(
    doc: DocumentInputPayload,
    resolvedType: DocumentType
  ): Promise<Record<string, unknown>> {
    if (!process.env.OPENAI_API_KEY) {
      return this.geminiFallback.extractPrimaryDocument(doc, resolvedType);
    }
    const apiKey = process.env.OPENAI_API_KEY;
    const model = process.env.LLM_MODEL || 'gpt-4o';
    const baseUrl = process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1';

    let prompt = OTHER_DOC_PROMPT;
    if (resolvedType === 'Passport') prompt = PASSPORT_EXTRACTION_PROMPT;
    else if (resolvedType === 'Application Form') prompt = APPLICATION_FORM_PROMPT;
    else if (resolvedType === 'Father NID/Passport') prompt = PARENT_ID_PROMPT('Father');
    else if (resolvedType === 'Mother NID/Passport') prompt = PARENT_ID_PROMPT('Mother');
    else if (resolvedType === 'Transcript' || resolvedType === 'Certificate') {
      if (isChineseStudyCertificateFilename(doc.fileName)) prompt = CHINESE_STUDY_CERTIFICATE_PROMPT;
      else if (isChineseVisaFilename(doc.fileName)) prompt = CHINESE_VISA_PROMPT;
      else prompt = EDUCATION_DOC_PROMPT;
    } else if (resolvedType === 'Other') {
      if (isResumeOrCvFilename(doc.fileName)) prompt = RESUME_CV_PROMPT;
      else if (isChineseStudyCertificateFilename(doc.fileName)) prompt = CHINESE_STUDY_CERTIFICATE_PROMPT;
      else if (isChineseVisaFilename(doc.fileName)) prompt = CHINESE_VISA_PROMPT;
      else if (isCscaScoreFilename(doc.fileName)) prompt = CSCA_SCORE_REPORT_PROMPT;
      else if (isEnglishProficiencyFilename(doc.fileName)) prompt = ENGLISH_PROFICIENCY_PROMPT;
      else if (isMedicalFilename(doc.fileName) || isNonCriminalFilename(doc.fileName)) {
        prompt = MEDICAL_NON_CRIMINAL_PROMPT;
      }
    }

    const isImage = doc.mimeType.startsWith('image/');
    const content: unknown[] = [{ type: 'text', text: prompt }];
    if (isImage) {
      content.push({
        type: 'image_url',
        image_url: { url: `data:${doc.mimeType};base64,${doc.buffer.toString('base64')}` },
      });
    } else {
      const parts = await buildContentParts(doc, prompt);
      const textOnly = parts
        .filter((p): p is { text: string } => 'text' in p)
        .map((p) => p.text)
        .join('\n');
      content[0] = { type: 'text', text: textOnly };
    }

    const resp = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        response_format: { type: 'json_object' },
        messages: [{ role: 'user', content }],
      }),
      signal: AbortSignal.timeout(25000),
    });

    if (!resp.ok) {
      return this.geminiFallback.extractPrimaryDocument(doc, resolvedType);
    }
    const json = (await resp.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return safeJsonParse<Record<string, unknown>>(
      json.choices?.[0]?.message?.content,
      {}
    );
  }

  async extractGapFields(
    doc: DocumentInputPayload,
    resolvedType: DocumentType,
    missingFields: GapFieldDescriptor[]
  ): Promise<GapFinding[]> {
    return this.geminiFallback.extractGapFields(doc, resolvedType, missingFields);
  }
}

export function createMultimodalExtractor(): IMultimodalExtractor {
  const aiCfg = getRuntimeCrmConfig().aiEngine;
  const provider = (aiCfg.provider || process.env.LLM_PROVIDER || 'gemini').toLowerCase();
  if (provider === 'openai') {
    return new OpenAICompatibleExtractor();
  }
  return new GeminiMultimodalExtractor(aiCfg.primaryModel);
}
