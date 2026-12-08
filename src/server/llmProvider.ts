import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import mammoth from 'mammoth';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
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

async function buildContentParts(
  doc: DocumentInputPayload,
  prompt?: string
): Promise<Array<{ text: string } | { inlineData: { mimeType: string; data: string } }>> {
  const ext = path.extname(doc.fileName).toLowerCase();
  const isDocx =
    doc.mimeType ===
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    ext === '.docx';
  const isLegacyDoc = doc.mimeType === 'application/msword' || ext === '.doc';
  const isText = doc.mimeType === 'text/plain' || ext === '.txt';

  const prefix = prompt ? `${prompt}\n\n` : '';

  if (isDocx) {
    try {
      const parsed = await mammoth.extractRawText({ buffer: doc.buffer });
      if (parsed.value?.trim()) {
        return [
          {
            text: `${prefix}--- Document Text (${doc.fileName}) ---\n${parsed.value.slice(0, 25000)}`,
          },
        ];
      }
    } catch (err) {
      console.warn(`mammoth docx parse fallback for ${doc.fileName}:`, err);
    }
    const rawAscii = doc.buffer
      .toString('utf8')
      .replace(/[^\x20-\x7E\n\r\t]/g, ' ')
      .slice(0, 18000);
    return [
      {
        text: `${prefix}--- Document Text Fallback (${doc.fileName}) ---\n${rawAscii}`,
      },
    ];
  }

  if (isLegacyDoc) {
    const rawAscii = doc.buffer
      .toString('utf8')
      .replace(/[^\x20-\x7E\n\r\t]/g, ' ')
      .slice(0, 18000);
    return [
      {
        text: `${prefix}--- Legacy DOC Text (${doc.fileName}) ---\n${rawAscii}`,
      },
    ];
  }

  if (isText) {
    return [
      {
        text: `${prefix}--- Text Document (${doc.fileName}) ---\n${doc.buffer.toString('utf8').slice(0, 25000)}`,
      },
    ];
  }

  const isPdf =
    doc.mimeType === 'application/pdf' || ext === '.pdf';

  let effectiveBuffer = doc.buffer;
  if (isPdf && doc.buffer.byteLength > 0) {
    try {
      const pdfDoc = await PDFDocument.load(doc.buffer, { ignoreEncryption: true });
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

  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
  if (prompt) parts.push({ text: prompt });
  parts.push({
    inlineData: {
      mimeType: normalizedMime,
      data: effectiveBuffer.toString('base64'),
    },
  });
  return parts;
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

export class GeminiMultimodalExtractor implements IMultimodalExtractor {
  private readonly modelCandidates: string[];

  constructor(modelName?: string) {
    const preferred = modelName || process.env.LLM_MODEL;
    const list = [
      ...(cachedFastModel ? [cachedFastModel] : []),
      ...(preferred ? [preferred] : []),
      'gemini-4-hydrogen',
      'gemini-3.1-flash-lite',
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

  private getConfiguredCandidates(preferFastLite: boolean): string[] {
    const aiCfg = getRuntimeCrmConfig().aiEngine;
    const primary = aiCfg.primaryModel || this.modelCandidates[0] || 'gemini-4-hydrogen';
    const fallback = aiCfg.fallbackModel || 'gemini-3.1-flash-lite';
    const baseCandidates =
      preferFastLite && aiCfg.fastLiteClassification
        ? [fallback, primary, ...this.modelCandidates]
        : cachedFastModel
        ? [primary, cachedFastModel, fallback, ...this.modelCandidates]
        : [primary, fallback, ...this.modelCandidates];
    return Array.from(new Set(baseCandidates.filter(Boolean)));
  }

  private async generateWithModelFallback(
    parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }>,
    timeoutMs = 14000,
    options: { allowRetry?: boolean; preferFastLite?: boolean } = {}
  ): Promise<string | undefined> {
    const { allowRetry = true, preferFastLite = false } = options;
    const ai = this.getClient();
    let lastError: unknown;
    let quotaHits = 0;

    // Reorder dynamically if cachedFastModel or Control Panel model updated
    const orderedModels = this.getConfiguredCandidates(preferFastLite);

    for (const model of orderedModels) {
      try {
        const response = await withTimeout(
          ai.models.generateContent({
            model,
            contents: [{ role: 'user', parts }],
            config: this.buildConfig(model),
          }),
          timeoutMs,
          `Gemini(${model})`
        );
        if (!preferFastLite) {
          cachedFastModel = model;
        }
        return response.text;
      } catch (err) {
        lastError = err;
        const msg = err instanceof Error ? err.message : '';
        if (msg.includes('GEMINI_API_KEY')) throw err;
        if (isQuotaError(err)) {
          quotaHits += 1;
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
          if (cachedFastModel === model) cachedFastModel = null;
          continue;
        }
        // Single short retry only for quick transient socket/5xx errors
        await new Promise((r) => setTimeout(r, 200));
        try {
          const retryResp = await withTimeout(
            ai.models.generateContent({
              model,
              contents: [{ role: 'user', parts }],
              config: this.buildConfig(model),
            }),
            Math.min(timeoutMs, 10000),
            `Gemini(${model}-retry)`
          );
          if (!preferFastLite) {
            cachedFastModel = model;
          }
          return retryResp.text;
        } catch (retryErr) {
          lastError = retryErr;
          if (isQuotaError(retryErr)) quotaHits += 1;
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

    const parts = await buildContentParts(
      doc,
      `File name: "${doc.fileName}".\n${CLASSIFY_AND_EXTRACT_AUTO_PROMPT}\nRespond strictly with JSON {"detectedType": "<one of the 9 types>"}.`
    );

    const rawText = await this.generateWithModelFallback(parts, 12000, {
      allowRetry: false,
      preferFastLite: true,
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

    const parts = await buildContentParts(doc, prompt);
    const isPdf =
      doc.mimeType === 'application/pdf' || doc.fileName.toLowerCase().endsWith('.pdf');
    const isImage = doc.mimeType.startsWith('image/');
    const primaryTimeoutMs = isPdf ? 45000 : isImage ? 25000 : 18000;
    const rawText = await this.generateWithModelFallback(parts, primaryTimeoutMs, {
      allowRetry: true,
    });
    return safeJsonParse<Record<string, unknown>>(rawText, {});
  }

  async extractGapFields(
    doc: DocumentInputPayload,
    resolvedType: DocumentInputPayload['requestedType'],
    missingFields: GapFieldDescriptor[]
  ): Promise<GapFinding[]> {
    if (missingFields.length === 0) return [];
    const prompt = buildGapFillingPrompt(missingFields, doc.fileName, resolvedType);
    const parts = await buildContentParts(doc, prompt);
    const isPdf =
      doc.mimeType === 'application/pdf' || doc.fileName.toLowerCase().endsWith('.pdf');
    const rawText = await this.generateWithModelFallback(parts, isPdf ? 18000 : 12000, {
      allowRetry: false,
      preferFastLite: true,
    });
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
