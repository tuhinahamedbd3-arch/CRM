import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import mammoth from 'mammoth';
import { PDFDocument } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { getRuntimeCrmConfig } from './runtimeConfig.ts';

export type RenameContentPart =
  | { text: string }
  | { inlineData: { mimeType: string; data: string } };

export interface RenameBaseFile {
  originalFileName: string;
  mimeType: string;
  buffer: Buffer;
}

export interface LocalClassificationMatch<TCategory extends string> {
  category: TCategory;
  confidence: number;
  reason: string;
  documentLanguage: string;
  isTranslation: boolean;
  extractedPassportNumber?: string | null;
  extractedFullName?: string | null;
  extractedMajor?: string | null;
  /**
   * When true, even though the category matched locally, we still want Gemini
   * to read the file (e.g. a scanned passport image where we need the passport number/name).
   */
  needsAiMetadata?: boolean;
}

export interface CachedRenameEntry {
  category: string;
  confidence: number;
  reason: string;
  documentLanguage: string;
  isTranslation: boolean;
  extractedPassportNumber?: string | null;
  extractedFullName?: string | null;
  extractedMajor?: string | null;
  cachedAt: number;
}

// ============================================================================
// 1. PERSISTENT SHA-256 CLASSIFICATION CACHE
// ============================================================================

const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const MAX_CACHE_ENTRIES = 1500;
const CACHE_DIR = path.resolve(process.cwd(), process.env.LOCAL_STORAGE_DIR || '.crm-storage');
const CACHE_FILE = path.join(CACHE_DIR, 'rename-classification-cache.json');

let cacheLoaded = false;
let cacheLoadPromise: Promise<void> | null = null;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
const memoryCache = new Map<string, CachedRenameEntry>();

export function computeRenameFileHash(
  namespace: 'guet_v1' | 'normal_v1',
  buffer: Buffer,
  originalFileName: string
): string {
  const ext = path.extname(originalFileName || '').toLowerCase().slice(0, 12);
  const hash = crypto.createHash('sha256');
  hash.update(`${namespace}|${ext}|${buffer.byteLength}|`);
  hash.update(buffer);
  return `${namespace}:${hash.digest('hex')}`;
}

async function ensureCacheLoaded(): Promise<void> {
  if (cacheLoaded) return;
  if (cacheLoadPromise) return cacheLoadPromise;
  cacheLoadPromise = (async () => {
    try {
      const raw = await fs.readFile(CACHE_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Record<string, CachedRenameEntry>;
      if (parsed && typeof parsed === 'object') {
        const now = Date.now();
        for (const [k, v] of Object.entries(parsed)) {
          if (
            v &&
            typeof v === 'object' &&
            typeof v.category === 'string' &&
            typeof v.cachedAt === 'number' &&
            now - v.cachedAt < CACHE_TTL_MS
          ) {
            memoryCache.set(k, v);
          }
        }
      }
    } catch {
      // Cache file missing or unreadable — start clean
    } finally {
      cacheLoaded = true;
      cacheLoadPromise = null;
    }
  })();
  return cacheLoadPromise;
}

function scheduleCacheFlush(): void {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void (async () => {
      try {
        await fs.mkdir(CACHE_DIR, { recursive: true });
        // Enforce LRU cap before persisting
        if (memoryCache.size > MAX_CACHE_ENTRIES) {
          const sorted = Array.from(memoryCache.entries()).sort(
            (a, b) => a[1].cachedAt - b[1].cachedAt
          );
          const toDelete = sorted.slice(0, memoryCache.size - MAX_CACHE_ENTRIES);
          for (const [k] of toDelete) memoryCache.delete(k);
        }
        const obj: Record<string, CachedRenameEntry> = Object.fromEntries(memoryCache.entries());
        const tmpFile = `${CACHE_FILE}.${process.pid}.tmp`;
        await fs.writeFile(tmpFile, JSON.stringify(obj), 'utf8');
        await fs.rename(tmpFile, CACHE_FILE);
      } catch {
        // Non-fatal persistence error
      }
    })();
  }, 500);
  if (typeof flushTimer.unref === 'function') {
    flushTimer.unref();
  }
}

export async function getCachedRenameClassification(
  hashKey: string
): Promise<CachedRenameEntry | null> {
  await ensureCacheLoaded();
  const entry = memoryCache.get(hashKey);
  if (!entry) return null;
  if (Date.now() - entry.cachedAt > CACHE_TTL_MS) {
    memoryCache.delete(hashKey);
    return null;
  }
  return entry;
}

export async function setCachedRenameClassification(
  hashKey: string,
  entry: Omit<CachedRenameEntry, 'cachedAt'>
): Promise<void> {
  // Never cache low-confidence unmatched fallbacks
  if (!entry.category || entry.category === 'unmatched' || entry.confidence < 0.65) {
    return;
  }
  await ensureCacheLoaded();
  memoryCache.set(hashKey, {
    ...entry,
    cachedAt: Date.now(),
  });
  scheduleCacheFlush();
}

// ============================================================================
// 2. SMART GEMINI FALLBACK, BACKOFF & MODEL COOLDOWN CIRCUIT BREAKER
// ============================================================================

const modelCooldownUntil = new Map<string, { until: number; reason: 'quota' | 'busy' }>();

export function getRenameGeminiClient(): GoogleGenAI {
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

export function isQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();
  return (
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    lower.includes('quota exceeded') ||
    lower.includes('rate limit')
  );
}

export function isTransientOverloadError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();
  return (
    msg.includes('503') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('500') ||
    msg.includes('INTERNAL') ||
    msg.includes('504') ||
    msg.includes('DEADLINE_EXCEEDED') ||
    lower.includes('high demand') ||
    lower.includes('overloaded') ||
    lower.includes('econnreset') ||
    lower.includes('fetch failed')
  );
}

export function isInvalidArgumentError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('"code":400') ||
    msg.includes('INVALID_ARGUMENT') ||
    msg.includes('Request contains an invalid argument')
  );
}

export function isAuthKeyError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('GEMINI_API_KEY') ||
    msg.includes('API_KEY_INVALID') ||
    msg.includes('PERMISSION_DENIED') ||
    msg.includes('"code":403')
  );
}

export function formatFriendlyAiError(err: unknown, fallbackMessage: string): string {
  if (isAuthKeyError(err)) {
    return 'Gemini API key is missing, invalid, or unauthorized. Please check Settings > Secrets.';
  }
  if (isQuotaError(err)) {
    return 'Daily AI scan quota reached on this API key. Please wait for quota reset or select a billed Gemini key in Settings > Secrets.';
  }
  if (isTransientOverloadError(err)) {
    return 'AI service is temporarily busy due to high demand. Please wait a few seconds and try again.';
  }
  const msg = err instanceof Error ? err.message : String(err || '');
  if (msg.includes('timed out')) {
    return 'AI scan timed out while reading the documents. Please try again with fewer files.';
  }
  if (msg.trim().startsWith('{') && msg.includes('"error"')) {
    return fallbackMessage;
  }
  return msg.trim() || fallbackMessage;
}

export async function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  label: string
): Promise<T> {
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

export function getRenameModelCandidates(): string[] {
  const aiCfg = getRuntimeCrmConfig().aiEngine;
  const preferredOrder = aiCfg.fastLiteClassification
    ? [
        'gemini-3.5-flash-lite',
        'gemini-helium',
        aiCfg.primaryModel,
        process.env.LLM_MODEL,
        aiCfg.fallbackModel,
        'gemini-4-hydrogen',
      ]
    : [
        aiCfg.primaryModel,
        process.env.LLM_MODEL,
        'gemini-3.5-flash-lite',
        'gemini-helium',
        aiCfg.fallbackModel,
        'gemini-4-hydrogen',
      ];

  const unique = Array.from(
    new Set(
      preferredOrder
        .filter((m): m is string => typeof m === 'string' && m.trim().length > 0)
        .map((m) => m.trim())
        .filter((m) => !/^gemini-(1\.5|2\.0|pro)/i.test(m))
    )
  );

  const now = Date.now();
  const ready: string[] = [];
  const cooled: string[] = [];
  for (const m of unique) {
    const cd = modelCooldownUntil.get(m);
    if (cd && cd.until > now) {
      cooled.push(m);
    } else {
      if (cd) modelCooldownUntil.delete(m);
      ready.push(m);
    }
  }
  // Always keep cooled models at the tail so if every model is in cooldown we still attempt them
  return [...ready, ...cooled];
}

export function getThinkingLevelForRenameModel(model: string): ThinkingLevel {
  const lower = model.toLowerCase();
  if (lower.includes('flash-lite') || lower.includes('helium')) {
    return ThinkingLevel.MINIMAL;
  }
  return ThinkingLevel.LOW;
}

function markModelCooldown(model: string, reason: 'quota' | 'busy'): void {
  const durationMs = reason === 'quota' ? 4 * 60 * 1000 : 45 * 1000;
  modelCooldownUntil.set(model, { until: Date.now() + durationMs, reason });
}

export async function runWithSmartModelFallback<T>(
  runner: (model: string, thinkingLevel: ThinkingLevel, ai: GoogleGenAI) => Promise<T>,
  fallbackErrorLabel: string
): Promise<T> {
  const ai = getRenameGeminiClient();
  const candidates = getRenameModelCandidates();
  let lastError: unknown;
  let sawQuota = false;

  for (let i = 0; i < candidates.length; i += 1) {
    const model = candidates[i];
    const thinkingLevel = getThinkingLevelForRenameModel(model);
    try {
      const result = await runner(model, thinkingLevel, ai);
      modelCooldownUntil.delete(model);
      return result;
    } catch (err) {
      lastError = err;
      if (isAuthKeyError(err)) {
        throw new Error(formatFriendlyAiError(err, fallbackErrorLabel));
      }
      if (isQuotaError(err)) {
        sawQuota = true;
        markModelCooldown(model, 'quota');
        // Immediately switch to next model without wasting quota retrying the exhausted one
        continue;
      }
      if (isTransientOverloadError(err)) {
        markModelCooldown(model, 'busy');
        // Single short exponential backoff + jitter only if there is no next model OR on primary lite model
        const isLast = i === candidates.length - 1;
        if (isLast) {
          const delayMs = 1200 + Math.floor(Math.random() * 600);
          await new Promise((r) => setTimeout(r, delayMs));
          try {
            const retryRes = await runner(model, thinkingLevel, ai);
            modelCooldownUntil.delete(model);
            return retryRes;
          } catch (retryErr) {
            lastError = retryErr;
            if (isQuotaError(retryErr)) sawQuota = true;
          }
        }
        continue;
      }
      if (isInvalidArgumentError(err)) {
        // Bubble up invalid argument so batch splitter can isolate bad files
        throw err;
      }
      const msg = err instanceof Error ? err.message : '';
      if (
        msg.includes('"code":404') ||
        msg.includes('NOT_FOUND') ||
        msg.includes('timed out')
      ) {
        continue;
      }
      // Small jitter retry once on unexpected transient errors
      await new Promise((r) => setTimeout(r, 700 + Math.floor(Math.random() * 350)));
      try {
        return await runner(model, thinkingLevel, ai);
      } catch (retryErr) {
        lastError = retryErr;
        if (isQuotaError(retryErr)) sawQuota = true;
      }
    }
  }

  if (sawQuota && isQuotaError(lastError)) {
    throw new Error(formatFriendlyAiError(lastError, fallbackErrorLabel));
  }
  throw new Error(formatFriendlyAiError(lastError, fallbackErrorLabel));
}

// ============================================================================
// 3. SHARED FILE PREPARATION, TEXT EXTRACTION & BATCH PACKING
// ============================================================================

export const VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.webm', '.mkv', '.avi', '.m4v']);
const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.jfif']);

export function normalizeRenameMimeType(file: RenameBaseFile): string {
  const ext = path.extname(file.originalFileName).toLowerCase();
  if (file.mimeType === 'image/jpg') return 'image/jpeg';
  if (file.mimeType && file.mimeType !== 'application/octet-stream') return file.mimeType;
  if (ext === '.pdf') return 'application/pdf';
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  return 'image/jpeg';
}

export function isVideoFile(file: RenameBaseFile): boolean {
  const ext = path.extname(file.originalFileName).toLowerCase();
  return file.mimeType.startsWith('video/') || VIDEO_EXTENSIONS.has(ext);
}

export function isImageFile(file: RenameBaseFile): boolean {
  const ext = path.extname(file.originalFileName).toLowerCase();
  return file.mimeType.startsWith('image/') || IMAGE_EXTENSIONS.has(ext);
}

export function isPdfFile(file: RenameBaseFile): boolean {
  const ext = path.extname(file.originalFileName).toLowerCase();
  return file.mimeType === 'application/pdf' || ext === '.pdf';
}

function isCleanText(text: string): boolean {
  const compact = text.replace(/\s+/g, '');
  if (compact.length < 60) return false;
  let bad = 0;
  for (let i = 0; i < compact.length; i += 1) {
    const code = compact.charCodeAt(i);
    if (code === 0xfffd || code < 0x20) bad += 1;
  }
  return bad / compact.length < 0.08;
}

export async function extractLocalFileText(file: RenameBaseFile): Promise<string> {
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
        return parsed.value.trim().slice(0, 18000);
      }
    } catch {
      // Fallback to raw ASCII
    }
    return file.buffer
      .toString('utf8')
      .replace(/[^\x20-\x7E\n\r\t]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 10000);
  }

  if (isLegacyDoc) {
    return file.buffer
      .toString('utf8')
      .replace(/[^\x20-\x7E\n\r\t]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 10000);
  }

  if (isText) {
    return file.buffer.toString('utf8').trim().slice(0, 14000);
  }

  if (isPdfFile(file) && file.buffer.byteLength > 64) {
    let pdfDoc: Awaited<ReturnType<typeof pdfjsLib.getDocument>['promise']> | null = null;
    try {
      const loadingTask = pdfjsLib.getDocument({
        data: new Uint8Array(file.buffer),
        useSystemFonts: true,
        verbosity: 0,
      });
      pdfDoc = await withTimeout(loadingTask.promise, 4000, 'pdfjs-load');
      const pagesToRead = Math.min(pdfDoc.numPages, 3);
      const chunks: string[] = [];
      for (let pageNum = 1; pageNum <= pagesToRead; pageNum += 1) {
        const page = await pdfDoc.getPage(pageNum);
        const tc = await page.getTextContent();
        const line = (tc.items as Array<{ str?: string }>)
          .map((item) => item.str || '')
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
        if (line) chunks.push(line);
      }
      const combined = chunks.join('\n').trim();
      return isCleanText(combined) ? combined.slice(0, 14000) : '';
    } catch {
      return '';
    } finally {
      if (pdfDoc) {
        try {
          const closable = pdfDoc as unknown as {
            cleanup?: () => Promise<void> | void;
            destroy?: () => Promise<void> | void;
          };
          await closable.cleanup?.();
          await closable.destroy?.();
        } catch {
          // ignore cleanup failure
        }
      }
    }
  }

  return '';
}

export async function buildOptimizedFileContentParts(
  file: RenameBaseFile,
  preExtractedText: string
): Promise<{ parts: RenameContentPart[]; approxBytes: number }> {
  const ext = path.extname(file.originalFileName).toLowerCase();
  const isDocx =
    file.mimeType ===
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    ext === '.docx';
  const isLegacyDoc = file.mimeType === 'application/msword' || ext === '.doc';
  const isText = file.mimeType === 'text/plain' || ext === '.txt';

  // For text-based formats or digital PDFs with rich readable text, send text instead of heavy base64 PDFs
  if (isDocx || isLegacyDoc || isText || (isPdfFile(file) && preExtractedText.length >= 220)) {
    const snippet = (preExtractedText || '').slice(0, 9000);
    return {
      parts: [
        {
          text: `Original file name: "${file.originalFileName}"\n--- Document Text ---\n${snippet}`,
        },
      ],
      approxBytes: Buffer.byteLength(snippet, 'utf8'),
    };
  }

  let effectiveBuffer = file.buffer;
  if (isPdfFile(file) && file.buffer.byteLength > 0) {
    try {
      const pdfDoc = await PDFDocument.load(file.buffer, { ignoreEncryption: true });
      const totalPages = pdfDoc.getPageCount();
      if (totalPages > 4) {
        const keepIndices = Array.from(new Set([0, 1, 2, totalPages - 1])).filter(
          (i) => i >= 0 && i < totalPages
        );
        const trimmed = await PDFDocument.create();
        const copied = await trimmed.copyPages(pdfDoc, keepIndices);
        copied.forEach((p) => trimmed.addPage(p));
        effectiveBuffer = Buffer.from(await trimmed.save());
      }
    } catch {
      // Keep original buffer
    }
  }

  return {
    parts: [
      {
        text: `Original file name (hint only, verify from content): "${file.originalFileName}"`,
      },
      {
        inlineData: {
          mimeType: normalizeRenameMimeType(file),
          data: effectiveBuffer.toString('base64'),
        },
      },
    ],
    approxBytes: effectiveBuffer.byteLength,
  };
}

export function chunkFilesIntoBatches<T extends { approxBytes: number }>(
  items: T[],
  maxFilesPerBatch = 6,
  maxBytesPerBatch = 10 * 1024 * 1024
): T[][] {
  const batches: T[][] = [];
  let current: T[] = [];
  let currentBytes = 0;

  for (const item of items) {
    const wouldExceedCount = current.length >= maxFilesPerBatch;
    const wouldExceedSize =
      current.length > 0 && currentBytes + item.approxBytes > maxBytesPerBatch;
    if (wouldExceedCount || wouldExceedSize) {
      batches.push(current);
      current = [];
      currentBytes = 0;
    }
    current.push(item);
    currentBytes += item.approxBytes;
  }
  if (current.length > 0) {
    batches.push(current);
  }
  return batches;
}

// ============================================================================
// 4. CONSERVATIVE LOCAL RULE PRE-CLASSIFIERS (ZERO-AI HIGH-CONFIDENCE MATCHES)
// ============================================================================

function normalizeMatchText(s: string): string {
  return (s || '')
    .toLowerCase()
    .replace(/[_\-.()+/\\]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hasTranslationSignal(text: string): boolean {
  return /\b(translation|translated|notarized|notarised|certified translation|english version)\b|翻译件|翻译|公证/i.test(
    text
  );
}

function detectLanguageHint(text: string, fallback = 'English'): string {
  if (/[\u4e00-\u9fff]{3,}/.test(text)) {
    return /[a-zA-Z]{6,}/.test(text) ? 'Bilingual Chinese/English' : 'Chinese';
  }
  if (/[\u0600-\u06ff]{4,}/.test(text)) {
    return /[a-zA-Z]{6,}/.test(text) ? 'Bilingual Arabic/English' : 'Arabic';
  }
  if (/[\u0980-\u09ff]{4,}/.test(text)) {
    return /[a-zA-Z]{6,}/.test(text) ? 'Bilingual Bengali/English' : 'Bengali';
  }
  return fallback;
}

function extractPassportNumberFromText(text: string): string | null {
  if (!text) return null;
  const patterns = [
    /passport\s*(?:no\.?|number|#)\s*[:\-]?\s*([A-Z0-9]{6,14})/i,
    /护照号(?:码)?\s*[:：\-]?\s*([A-Z0-9]{6,14})/i,
  ];
  for (const pat of patterns) {
    const m = text.match(pat);
    if (m && m[1]) {
      const candidate = m[1].toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (candidate.length >= 6 && candidate.length <= 15 && /\d/.test(candidate)) {
        return candidate;
      }
    }
  }
  return null;
}

function isParentOrRelativeHint(text: string): boolean {
  return /\b(father|mother|parent|parents|guardian|sponsor|dad|mom|spouse|sibling|brother|sister)\b|父亲|母亲|父母|监护人/i.test(
    text
  );
}

function isDomesticIdHint(text: string): boolean {
  return /\b(nid|national id|smart card|voter id|identity card|citizen id|cnic|aadhaar|ghana card|bvn)\b|身份证/i.test(
    text
  );
}

function isGenericAmbiguousName(normName: string): boolean {
  if (!normName) return true;
  if (/^(img|image|photo|pic|scan|doc|document|file|page|cam|whatsapp|screenshot|untitled|pdf|download|copy)\s*\d*$/.test(normName)) {
    return true;
  }
  return normName.length < 4;
}

/**
 * Conservative local classifier for GUET (13 Chinese slots).
 * Returns null whenever there is any ambiguity so Gemini Vision handles it safely.
 */
export function tryLocalGuetClassify(
  file: RenameBaseFile,
  extractedText: string
): LocalClassificationMatch<
  | 'application_form'
  | 'passport'
  | 'photo'
  | 'hs_cert_original'
  | 'hs_cert_english'
  | 'hs_transcript_original'
  | 'hs_transcript_english'
  | 'english_proficiency'
  | 'medical_checkup'
  | 'non_criminal'
  | 'recommend_letter'
  | 'study_plan'
  | 'csca_report'
> | null {
  const normName = normalizeMatchText(path.parse(file.originalFileName).name);
  const textLow = extractedText.slice(0, 6000);
  const combined = `${normName} ${textLow}`;
  const hasText = textLow.length >= 80;
  const isTrans = hasTranslationSignal(normName) || hasTranslationSignal(textLow);
  const lang = detectLanguageHint(textLow);
  const passportNo = extractPassportNumberFromText(textLow);

  // 1. CSCA Report
  if (
    (/\bcsca\b/i.test(textLow) &&
      /(score|report|statement|certificate|csca\.cn|成绩单|国家留学基金)/i.test(textLow)) ||
    (/\bcsca\b/i.test(normName) && /(report|score|statement|cert|result|成绩)/i.test(normName))
  ) {
    return {
      category: 'csca_report',
      confidence: 0.96,
      reason: 'Matched CSCA Score Report signature locally.',
      documentLanguage: lang,
      isTranslation: false,
      extractedPassportNumber: passportNo,
    };
  }

  // 2. Medical Checkup / Foreigner Physical Examination Form
  if (
    /(foreigner physical examination|physical examination record|外国人体格检查|体格检查表)/i.test(
      textLow
    ) ||
    (!isParentOrRelativeHint(normName) &&
      /\b(medical checkup|medical check up|medical report|physical exam|physical examination|health report|体检表)\b/i.test(
        normName
      ))
  ) {
    return {
      category: 'medical_checkup',
      confidence: 0.95,
      reason: 'Matched Medical / Physical Examination Form locally.',
      documentLanguage: lang,
      isTranslation: isTrans,
    };
  }

  // 3. Non-Criminal / Police Clearance
  if (
    /(non[\s-]?criminal record|police clearance certificate|certificate of good conduct|casier judiciaire|无犯罪记录证明|无犯罪证明)/i.test(
      textLow
    ) ||
    /\b(non criminal|noncriminal|police clearance|police certificate|good conduct|criminal record|无犯罪)\b/i.test(
      normName
    )
  ) {
    return {
      category: 'non_criminal',
      confidence: 0.95,
      reason: 'Matched Non-Criminal / Police Clearance Certificate locally.',
      documentLanguage: lang,
      isTranslation: isTrans,
    };
  }

  // 4. Language Proficiency
  if (
    /(ielts|toefl|duolingo english test|pte academic|medium of instruction|english proficiency certificate|hanyu shuiping kaoshi|语言能力证明)/i.test(
      textLow
    ) ||
    /\b(ielts|toefl|duolingo|pte|moi|english proficiency|language proficiency|language cert|hsk|语言能力)\b/i.test(
      normName
    )
  ) {
    return {
      category: 'english_proficiency',
      confidence: 0.93,
      reason: 'Matched Language / English Proficiency Certificate locally.',
      documentLanguage: lang,
      isTranslation: false,
    };
  }

  // 5. Recommendation Letter
  if (
    /(letter of recommendation|recommendation letter|academic reference letter|to whom it may concern.{0,200}recommend|推荐信)/is.test(
      textLow
    ) ||
    /\b(recommendation letter|recommend letter|rec letter|reference letter|recommendation|推荐信)\b/i.test(
      normName
    )
  ) {
    return {
      category: 'recommend_letter',
      confidence: 0.93,
      reason: 'Matched Recommendation Letter locally.',
      documentLanguage: lang,
      isTranslation: isTrans,
    };
  }

  // 6. Study Plan
  if (
    /(study plan|personal statement|statement of purpose|学习计划)/i.test(textLow.slice(0, 1800)) ||
    /\b(study plan|personal statement|statement of purpose|\bsop\b|学习计划)\b/i.test(normName)
  ) {
    return {
      category: 'study_plan',
      confidence: 0.93,
      reason: 'Matched Study Plan / Statement of Purpose locally.',
      documentLanguage: lang,
      isTranslation: false,
    };
  }

  // 7. Application Form
  if (
    /(入学申请书|application form for international students|guet.{0,40}application form|guilin university of electronic technology.{0,120}application)/is.test(
      textLow
    ) ||
    /\b(application form|admission form|guet form|入学申请书)\b/i.test(normName)
  ) {
    return {
      category: 'application_form',
      confidence: 0.94,
      reason: 'Matched University / GUET Application Form locally.',
      documentLanguage: lang,
      isTranslation: false,
      extractedPassportNumber: passportNo,
    };
  }

  // 8. Standalone Portrait Photo (strict image-only + explicit headshot keyword)
  if (
    isImageFile(file) &&
    !isGenericAmbiguousName(normName) &&
    !/(passport|scan|page|cert|diploma|transcript|mark|id\s*card|nid|father|mother|visa|form|medical|police)/i.test(
      normName
    ) &&
    /\b(student photo|id photo|portrait|headshot|white bg|white background|passport size photo|证件照|个人照片|照片)\b/i.test(
      normName
    )
  ) {
    return {
      category: 'photo',
      confidence: 0.92,
      reason: 'Matched standalone student portrait photo filename locally.',
      documentLanguage: 'Visual Photo',
      isTranslation: false,
    };
  }

  // 9. Applicant Passport — only short-circuit locally if we also extracted passport number OR text confirms it clearly
  if (
    !isParentOrRelativeHint(combined) &&
    !isDomesticIdHint(combined) &&
    !/(visa|photo|size|sticker|stamp)/i.test(normName) &&
    /\b(passport|护照)\b/i.test(normName) &&
    passportNo
  ) {
    return {
      category: 'passport',
      confidence: 0.95,
      reason: 'Matched Applicant Passport with readable passport number locally.',
      documentLanguage: lang,
      isTranslation: false,
      extractedPassportNumber: passportNo,
    };
  }

  // 10. High School Transcript vs Certificate (only when clearly NOT bachelor/university-only and clearly labeled)
  const mentionsHs =
    /\b(high school|higher secondary|secondary school|hsc|ssc|a level|o level|waec|neco|wassce|acsee|12th|grade 12|高中|毕业)\b/i.test(
      combined
    );
  const mentionsTransc =
    /\b(transcript|marksheet|mark sheet|grade sheet|academic record|grades|statement of marks)\b|成绩单/i.test(
      combined
    ) && !/\bcsca\b/i.test(combined);
  const mentionsCert =
    /\b(graduation certificate|diploma|leaving certificate|school certificate|pass certificate|certificate)\b|毕业证/i.test(
      combined
    ) &&
    !mentionsTransc &&
    !/(police|medical|birth|bank|salary|work|employment|award|ielts|toefl|hsk|proficiency|moi|english|language|good conduct|criminal)/i.test(
      combined
    );

  if (mentionsHs && mentionsTransc && (hasText || /\btranscript|marksheet|成绩单\b/i.test(normName))) {
    return {
      category: isTrans ? 'hs_transcript_english' : 'hs_transcript_original',
      confidence: 0.91,
      reason: `Matched High School Transcript (${isTrans ? 'Translation' : 'Original'}) locally.`,
      documentLanguage: lang,
      isTranslation: isTrans,
    };
  }

  if (mentionsHs && mentionsCert && (hasText || /\b(cert|certificate|diploma|毕业证)\b/i.test(normName))) {
    return {
      category: isTrans ? 'hs_cert_english' : 'hs_cert_original',
      confidence: 0.91,
      reason: `Matched High School Certificate (${isTrans ? 'Translation' : 'Original'}) locally.`,
      documentLanguage: lang,
      isTranslation: isTrans,
    };
  }

  return null;
}

/**
 * Conservative local classifier for Normal (32 numbered slots).
 * Returns null whenever uncertain so Gemini Vision classifies accurately.
 */
export function tryLocalNormalClassify(
  file: RenameBaseFile,
  extractedText: string
): LocalClassificationMatch<
  | 'passport'
  | 'bachelor_cert'
  | 'bachelor_cert_translated'
  | 'high_school_cert'
  | 'bachelor_transcript'
  | 'bachelor_transcript_translated'
  | 'high_school_transcript'
  | 'english_proficiency'
  | 'hsk'
  | 'medical_report'
  | 'non_criminal'
  | 'bank_statement'
  | 'photo'
  | 'recommendation_letter_1'
  | 'research_proposal'
  | 'work_certificate'
  | 'publication'
  | 'resume'
  | 'application_form'
  | 'cv'
  | 'award_certificate'
  | 'father_id'
  | 'mother_id'
  | 'student_id'
  | 'salary_certificate'
  | 'bank_transactions'
  | 'introduction_video'
  | 'birth_certificate'
  | 'family_record'
> | null {
  if (isVideoFile(file)) {
    return {
      category: 'introduction_video',
      confidence: 0.99,
      reason: 'Video file identified as Introduction Video.',
      documentLanguage: 'Video',
      isTranslation: false,
    };
  }

  const normName = normalizeMatchText(path.parse(file.originalFileName).name);
  const textLow = extractedText.slice(0, 6000);
  const combined = `${normName} ${textLow}`;
  const isTrans = hasTranslationSignal(normName) || hasTranslationSignal(textLow);
  const lang = detectLanguageHint(textLow);

  // Parent / Student IDs (checked BEFORE passport so Father Passport never becomes Student Passport!)
  if (/\bfather\b|父亲/i.test(normName) && /\b(id|nid|passport|cnic|card|identity|护照|身份证)\b/i.test(normName)) {
    return {
      category: 'father_id',
      confidence: 0.95,
      reason: 'Matched Father ID / Passport filename locally.',
      documentLanguage: lang,
      isTranslation: false,
    };
  }
  if (/\bmother\b|母亲/i.test(normName) && /\b(id|nid|passport|cnic|card|identity|护照|身份证)\b/i.test(normName)) {
    return {
      category: 'mother_id',
      confidence: 0.95,
      reason: 'Matched Mother ID / Passport filename locally.',
      documentLanguage: lang,
      isTranslation: false,
    };
  }
  if (
    !isParentOrRelativeHint(normName) &&
    /\b(student id|national id|\bnid\b|smart card|cnic|identity card|citizen id|身份证)\b/i.test(
      normName
    ) &&
    !/\bpassport\b/i.test(normName)
  ) {
    return {
      category: 'student_id',
      confidence: 0.93,
      reason: 'Matched Student / National ID filename locally.',
      documentLanguage: lang,
      isTranslation: false,
    };
  }

  // Applicant Passport
  if (
    !isParentOrRelativeHint(combined) &&
    !isDomesticIdHint(normName) &&
    !/(photo|size|visa|stamp)/i.test(normName) &&
    (/\b(passport|护照)\b/i.test(normName) && !isGenericAmbiguousName(normName))
  ) {
    return {
      category: 'passport',
      confidence: 0.93,
      reason: 'Matched Applicant Passport filename locally.',
      documentLanguage: lang,
      isTranslation: false,
    };
  }

  // HSK vs English Proficiency
  if (/\bhsk\b|hanyu shuiping kaoshi|汉语水平考试/i.test(normName) || /\bhanyu shuiping kaoshi|汉语水平考试\b/i.test(textLow)) {
    return {
      category: 'hsk',
      confidence: 0.96,
      reason: 'Matched HSK Chinese Proficiency Certificate locally.',
      documentLanguage: lang,
      isTranslation: false,
    };
  }
  if (
    /(ielts|toefl|duolingo english test|pte academic|medium of instruction|english proficiency certificate)/i.test(
      textLow
    ) ||
    /\b(ielts|toefl|duolingo|pte|moi|english proficiency|language proficiency|language cert)\b/i.test(
      normName
    )
  ) {
    return {
      category: 'english_proficiency',
      confidence: 0.94,
      reason: 'Matched English Proficiency Certificate locally.',
      documentLanguage: lang,
      isTranslation: false,
    };
  }

  // Medical & Non-Criminal
  if (
    /(foreigner physical examination|physical examination record|外国人体格检查|体格检查表)/i.test(
      textLow
    ) ||
    /\b(medical report|medical checkup|medical check up|physical exam|physical examination|health report|体检表)\b/i.test(
      normName
    )
  ) {
    return {
      category: 'medical_report',
      confidence: 0.95,
      reason: 'Matched Medical Examination Report locally.',
      documentLanguage: lang,
      isTranslation: isTrans,
    };
  }
  if (
    /(non[\s-]?criminal record|police clearance certificate|certificate of good conduct|casier judiciaire|无犯罪记录证明|无犯罪证明)/i.test(
      textLow
    ) ||
    /\b(non criminal|noncriminal|police clearance|police certificate|good conduct|criminal record|无犯罪)\b/i.test(
      normName
    )
  ) {
    return {
      category: 'non_criminal',
      confidence: 0.95,
      reason: 'Matched Non-Criminal / Police Clearance Certificate locally.',
      documentLanguage: lang,
      isTranslation: isTrans,
    };
  }

  // Bank Transactions vs Bank Statement
  if (/\b(bank transaction|bank transection|transaction history|account ledger|wire transfer|transfer slip|payment receipt)\b/i.test(normName)) {
    return {
      category: 'bank_transactions',
      confidence: 0.92,
      reason: 'Matched Bank Transactions / Payment Receipt locally.',
      documentLanguage: lang,
      isTranslation: isTrans,
    };
  }
  if (/\b(bank statement|bank balance|bank certificate|financial guarantee|deposit certificate|account balance)\b/i.test(normName)) {
    return {
      category: 'bank_statement',
      confidence: 0.93,
      reason: 'Matched Bank Statement / Balance Certificate locally.',
      documentLanguage: lang,
      isTranslation: isTrans,
    };
  }

  // Salary / Birth / Family Record
  if (/\b(salary certificate|income certificate|income statement|pay slip|payslip|employment income)\b/i.test(normName)) {
    return {
      category: 'salary_certificate',
      confidence: 0.93,
      reason: 'Matched Salary / Income Certificate locally.',
      documentLanguage: lang,
      isTranslation: isTrans,
    };
  }
  if (/\b(birth certificate|birth cert|birth registration)\b/i.test(normName)) {
    return {
      category: 'birth_certificate',
      confidence: 0.95,
      reason: 'Matched Birth Certificate locally.',
      documentLanguage: lang,
      isTranslation: isTrans,
    };
  }
  if (/\b(family record|family register|household register|hukou|kinship certificate|family composition)\b|户口本/i.test(normName)) {
    return {
      category: 'family_record',
      confidence: 0.93,
      reason: 'Matched Family Record / Household Register locally.',
      documentLanguage: lang,
      isTranslation: isTrans,
    };
  }

  // Recommendation / Research Proposal / Work / Publication / Award / Application Form
  if (
    /(letter of recommendation|recommendation letter|academic reference letter|推荐信)/i.test(
      textLow.slice(0, 1200)
    ) ||
    /\b(recommendation letter|recommend letter|rec letter|reference letter|recommendation|推荐信)\b/i.test(
      normName
    )
  ) {
    return {
      category: 'recommendation_letter_1',
      confidence: 0.93,
      reason: 'Matched Recommendation Letter locally.',
      documentLanguage: lang,
      isTranslation: isTrans,
    };
  }
  if (
    /(research proposal|study plan|statement of purpose|学习计划|研究计划)/i.test(
      textLow.slice(0, 1500)
    ) ||
    /\b(research proposal|study plan|statement of purpose|personal statement|\bsop\b)\b/i.test(
      normName
    )
  ) {
    return {
      category: 'research_proposal',
      confidence: 0.93,
      reason: 'Matched Research Proposal / Study Plan locally.',
      documentLanguage: lang,
      isTranslation: false,
    };
  }
  if (/\b(work certificate|employment certificate|experience letter|experience certificate|internship certificate|job letter)\b/i.test(normName)) {
    return {
      category: 'work_certificate',
      confidence: 0.92,
      reason: 'Matched Work / Experience Certificate locally.',
      documentLanguage: lang,
      isTranslation: isTrans,
    };
  }
  if (/\b(publication|published paper|journal paper|research paper|conference paper)\b/i.test(normName)) {
    return {
      category: 'publication',
      confidence: 0.91,
      reason: 'Matched Academic Publication locally.',
      documentLanguage: lang,
      isTranslation: false,
    };
  }
  if (/\b(award certificate|honor certificate|scholarship certificate|competition certificate)\b/i.test(normName)) {
    return {
      category: 'award_certificate',
      confidence: 0.92,
      reason: 'Matched Award / Honor Certificate locally.',
      documentLanguage: lang,
      isTranslation: isTrans,
    };
  }
  if (/\b(application form|admission form|scholarship form|入学申请书)\b/i.test(normName)) {
    return {
      category: 'application_form',
      confidence: 0.94,
      reason: 'Matched Application Form locally.',
      documentLanguage: lang,
      isTranslation: false,
    };
  }

  // Resume vs CV
  if (/\bcurriculum vitae\b|\bcv\b/i.test(normName) && !/\bresume\b/i.test(normName)) {
    return {
      category: 'cv',
      confidence: 0.92,
      reason: 'Matched CV filename locally.',
      documentLanguage: lang,
      isTranslation: false,
    };
  }
  if (/\bresume\b/i.test(normName) && !/\bcv\b/i.test(normName)) {
    return {
      category: 'resume',
      confidence: 0.92,
      reason: 'Matched Resume filename locally.',
      documentLanguage: lang,
      isTranslation: false,
    };
  }

  // Photo
  if (
    isImageFile(file) &&
    !isGenericAmbiguousName(normName) &&
    !/(passport|scan|page|cert|diploma|transcript|mark|id\s*card|nid|father|mother|visa|form|medical|police)/i.test(
      normName
    ) &&
    /\b(student photo|id photo|portrait|headshot|white bg|white background|passport size photo|证件照|个人照片|照片)\b/i.test(
      normName
    )
  ) {
    return {
      category: 'photo',
      confidence: 0.92,
      reason: 'Matched standalone student photo filename locally.',
      documentLanguage: 'Visual Photo',
      isTranslation: false,
    };
  }

  // Bachelor vs High School Certificate / Transcript
  const isBachelor = /\b(bachelor|undergraduate|bsc|b sc|b tech|btech|ba|bba|degree|university diploma|beng)\b|本科|学士/i.test(
    combined
  );
  const isHs = /\b(high school|higher secondary|secondary school|hsc|ssc|a level|o level|waec|neco|grade 12|12th)\b|高中/i.test(
    combined
  );
  const isTranscript = /\b(transcript|marksheet|mark sheet|grade sheet|academic record|statement of marks)\b|成绩单/i.test(
    normName
  );
  const isCert =
    /\b(degree certificate|graduation certificate|diploma|certificate)\b|毕业证|学位证/i.test(
      normName
    ) &&
    !isTranscript &&
    !/(bank|salary|work|employment|award|birth|police|criminal|medical|english|language|ielts|toefl|hsk|moi)/i.test(
      normName
    );

  if (isBachelor && !isHs && isTranscript) {
    return {
      category: isTrans ? 'bachelor_transcript_translated' : 'bachelor_transcript',
      confidence: 0.92,
      reason: `Matched Bachelor Transcript (${isTrans ? 'Translated' : 'Original'}) locally.`,
      documentLanguage: lang,
      isTranslation: isTrans,
    };
  }
  if (isBachelor && !isHs && isCert) {
    return {
      category: isTrans ? 'bachelor_cert_translated' : 'bachelor_cert',
      confidence: 0.92,
      reason: `Matched Bachelor Degree Certificate (${isTrans ? 'Translated' : 'Original'}) locally.`,
      documentLanguage: lang,
      isTranslation: isTrans,
    };
  }
  if (isHs && !isBachelor && isTranscript) {
    return {
      category: 'high_school_transcript',
      confidence: 0.92,
      reason: 'Matched High School Transcript locally.',
      documentLanguage: lang,
      isTranslation: isTrans,
    };
  }
  if (isHs && !isBachelor && isCert) {
    return {
      category: 'high_school_cert',
      confidence: 0.92,
      reason: 'Matched High School Certificate locally.',
      documentLanguage: lang,
      isTranslation: isTrans,
    };
  }

  return null;
}
