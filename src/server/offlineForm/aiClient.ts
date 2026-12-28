import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import crypto from 'node:crypto';

export function getGeminiClient(): GoogleGenAI {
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

export function isGeminiQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.toLowerCase().includes('quota exceeded')
  );
}

export function isGeminiSkippableError(err: unknown): boolean {
  if (isGeminiQuotaError(err)) return true;
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg === 'QUOTA_COOLDOWN' ||
    msg === 'AI_SKIPPED_IN_TEST' ||
    msg === 'AI_TIMEOUT' ||
    msg.includes('503') ||
    msg.includes('UNAVAILABLE')
  );
}

let hydrogenQuotaCooldownUntil = 0;
let flashLiteQuotaCooldownUntil = 0;
const geminiJsonResponseCache = new Map<string, { text: string; expiresAt: number }>();

const DEFAULT_OFFLINE_AI_TIMEOUT_MS = Number(process.env.OFFLINE_AI_TIMEOUT_MS || 8000);

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('AI_TIMEOUT'));
    }, timeoutMs);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export async function callGeminiJsonWithQuotaFallback(
  parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }>,
  cacheScope?: string
): Promise<string> {
  if (process.env.VITEST === 'true' && process.env.OFFLINE_ALLOW_LIVE_AI_IN_TESTS !== 'true') {
    throw new Error('AI_SKIPPED_IN_TEST');
  }

  const hasBinary = parts.some((p) => 'inlineData' in p);
  let cacheKey = '';
  if (!hasBinary || cacheScope) {
    const hash = crypto.createHash('sha256');
    if (cacheScope) hash.update(cacheScope);
    for (const p of parts) {
      if ('text' in p) hash.update(p.text);
      else if ('inlineData' in p) hash.update(p.inlineData.mimeType + p.inlineData.data.slice(0, 2048));
    }
    cacheKey = hash.digest('hex');
    const cached = geminiJsonResponseCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.text;
    }
  }

  const ai = getGeminiClient();
  const now = Date.now();
  const candidates: Array<{ model: string; thinkingLevel: ThinkingLevel }> = [];
  if (now >= hydrogenQuotaCooldownUntil) {
    candidates.push({ model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW });
  }
  if (now >= flashLiteQuotaCooldownUntil) {
    candidates.push({ model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL });
  }

  if (candidates.length === 0) {
    throw new Error('QUOTA_COOLDOWN');
  }

  const timeoutMs =
    Number.isFinite(DEFAULT_OFFLINE_AI_TIMEOUT_MS) && DEFAULT_OFFLINE_AI_TIMEOUT_MS > 500
      ? DEFAULT_OFFLINE_AI_TIMEOUT_MS
      : 8000;

  let lastErr: unknown = null;
  for (const cand of candidates) {
    try {
      const resp = await withTimeout(
        ai.models.generateContent({
          model: cand.model,
          contents: [{ role: 'user', parts }],
          config: {
            thinkingConfig: { thinkingLevel: cand.thinkingLevel },
            responseMimeType: 'application/json',
          },
        }),
        timeoutMs
      );
      const text = resp.text || '';
      if (cacheKey && text) {
        if (geminiJsonResponseCache.size >= 120) {
          const oldest = geminiJsonResponseCache.keys().next().value;
          if (oldest) geminiJsonResponseCache.delete(oldest);
        }
        geminiJsonResponseCache.set(cacheKey, {
          text,
          expiresAt: Date.now() + 30 * 60_000,
        });
      }
      return text;
    } catch (err) {
      lastErr = err;
      if (isGeminiQuotaError(err)) {
        if (cand.model === 'gemini-4-hydrogen') {
          hydrogenQuotaCooldownUntil = Date.now() + 10 * 60_000;
        } else {
          flashLiteQuotaCooldownUntil = Date.now() + 10 * 60_000;
        }
        continue;
      }
      if (err instanceof Error && err.message === 'AI_TIMEOUT') {
        continue;
      }
      throw err;
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error('QUOTA_EXCEEDED');
}

export function safeParseJson<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  let cleaned = raw
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```$/i, '')
    .trim();
  const firstObj = cleaned.indexOf('{');
  const lastObj = cleaned.lastIndexOf('}');
  if (firstObj >= 0 && lastObj > firstObj) {
    cleaned = cleaned.slice(firstObj, lastObj + 1);
  }
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    return fallback;
  }
}
