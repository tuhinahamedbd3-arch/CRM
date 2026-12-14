import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import jpeg from 'jpeg-js';
import JSZip from 'jszip';
import crypto from 'node:crypto';
import path from 'node:path';
import zlib from 'node:zlib';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { PNG } from 'pngjs';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  StandardFonts,
  rgb,
  type PDFFont,
} from 'pdf-lib';
import {
  DEFAULT_REFEREE_PROFILE,
  OFFLINE_FORM_FIELD_OPTIONS,
  type DocxCellPreview,
  type DocxFormBlock,
  type OfflineFormFormat,
  type OfflineFormSlot,
  type PortfolioExtendedProfile,
} from '../types/crm.ts';
import { getRuntimeCrmConfig } from './runtimeConfig.ts';

const VALID_FIELD_KEYS = new Set(OFFLINE_FORM_FIELD_OPTIONS.map((f) => f.key));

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

function isGeminiQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.toLowerCase().includes('quota exceeded')
  );
}

let hydrogenQuotaCooldownUntil = 0;
let flashLiteQuotaCooldownUntil = 0;
const geminiJsonResponseCache = new Map<string, { text: string; expiresAt: number }>();

async function callGeminiJsonWithQuotaFallback(
  parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }>,
  cacheScope?: string
): Promise<string> {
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

  let lastErr: unknown = null;
  for (const cand of candidates) {
    try {
      const resp = await ai.models.generateContent({
        model: cand.model,
        contents: [{ role: 'user', parts }],
        config: {
          thinkingConfig: { thinkingLevel: cand.thinkingLevel },
          responseMimeType: 'application/json',
        },
      });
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
      throw err;
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error('QUOTA_EXCEEDED');
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function encodeXmlEntities(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function extractTextFromXmlFragment(xml: string): string {
  const withBreaks = xml
    .replace(/<w:br\b[^>]*\/>/g, ' ')
    .replace(/<w:tab\b[^>]*\/>/g, ' ')
    .replace(/<\/w:p>/g, '\n');
  const texts: string[] = [];
  const tRegex = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g;
  let m: RegExpExecArray | null;
  while ((m = tRegex.exec(withBreaks)) !== null) {
    texts.push(decodeXmlEntities(m[1]));
  }
  return texts.join('').replace(/\s+/g, ' ').trim();
}

function hasRunUnderline(runXml: string): boolean {
  const uMatch = runXml.match(/<w:u\b([^>]*)(?:\/>|>)/i);
  if (!uMatch) return false;
  return !/w:val=["']none["']/i.test(uMatch[1] || '');
}

function extractTextWithBlankMarkersFromXmlFragment(xml: string): string {
  const paraParts = xml.split(/<\/w:p>/i);
  const lines: string[] = [];
  for (const part of paraParts) {
    let line = '';
    let pendingUnderlined = '';
    const flushUnderlined = () => {
      if (!pendingUnderlined) return;
      if (
        /^[\s\u00A0]{2,}$/.test(pendingUnderlined) ||
        /^[\s\u00A0]{2,}[A-Za-z0-9@.+,'/ -]{1,30}$/.test(pendingUnderlined)
      ) {
        line += '[___]';
      } else {
        line += pendingUnderlined;
      }
      pendingUnderlined = '';
    };

    const runs = part.match(/<w:r\b[\s\S]*?<\/w:r>/g) || [];
    for (const r of runs) {
      const underlined = hasRunUnderline(r);
      const hasTab = /<w:tab\b/i.test(r);
      const ts = Array.from(r.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g))
        .map((m) => decodeXmlEntities(m[1]))
        .join('');
      if (underlined && hasTab) {
        flushUnderlined();
        const cleanTs = ts.replace(/[\s\u00A0]+/g, '');
        line += cleanTs && !/^[\s\u00A0]{2,}/.test(ts) ? `${ts}[___]` : '[___]';
      } else if (underlined) {
        pendingUnderlined += ts;
      } else {
        flushUnderlined();
        line += ts + (hasTab ? ' ' : '');
      }
    }
    flushUnderlined();

    const cleaned = line
      .replace(/(\[___\])+/g, '[___]')
      .replace(/[ \t]+/g, ' ')
      .trim();
    if (cleaned) lines.push(cleaned);
  }
  return lines.join(' ').replace(/\s+/g, ' ').trim();
}

function isUniversityStaticContactText(text: string): boolean {
  const s = (text || '').toLowerCase();
  return (
    /admissions@|admission@|gjjyxy@|international@|@[\w.-]+\.(?:edu(?:\.[a-z]{2})?|ac\.[a-z]{2})\b|\.edu\.cn\b|sjzmc\.cn\b|官网\s*[/:：]?|website\s*[/:：]?|https?:\/\//i.test(
      s
    ) ||
    /^(?:注意|notes?|申请人保证|i hereby affirm)\b/i.test(s.trim()) ||
    /^(?:联系方式\s*contact\s*information|联系方式|contact\s*information)\s*[:：]?$/i.test(s.trim()) ||
    (/(?:百色市|石家庄|shijiazhuang|guangxi|hebei|chengxiang\s*road|tongxin\s*road)/i.test(s) &&
      /china|邮编|postcode|533000|050599/i.test(s))
  );
}

function parseDocxExtentSize(xml: string): { cx: number; cy: number } | null {
  const extTag = xml.match(/<wp:extent\b[^>]*>/i)?.[0];
  if (extTag) {
    const cxM = extTag.match(/\bcx=["'](\d+)["']/i);
    const cyM = extTag.match(/\bcy=["'](\d+)["']/i);
    if (cxM && cyM) {
      const cx = Number(cxM[1]);
      const cy = Number(cyM[1]);
      if (cx > 0 && cy > 0) return { cx, cy };
    }
  }
  const aExtTag = xml.match(/<a:ext\b[^>]*>/i)?.[0];
  if (aExtTag) {
    const cxM = aExtTag.match(/\bcx=["'](\d+)["']/i);
    const cyM = aExtTag.match(/\bcy=["'](\d+)["']/i);
    if (cxM && cyM) {
      const cx = Number(cxM[1]);
      const cy = Number(cyM[1]);
      if (cx > 0 && cy > 0) return { cx, cy };
    }
  }
  const toEmu = (numStr: string, unit: string): number => {
    const n = Number(numStr);
    const u = unit.toLowerCase();
    if (u === 'cm') return Math.round(n * 360000);
    if (u === 'mm') return Math.round(n * 36000);
    if (u === 'in') return Math.round(n * 914400);
    if (u === 'px') return Math.round(n * 9525);
    return Math.round(n * 12700);
  };
  const vmlW = xml.match(/(?:^|[;\s"'])width\s*:\s*(\d+(?:\.\d+)?)\s*(pt|cm|mm|in|px)/i);
  const vmlH = xml.match(/(?:^|[;\s"'])height\s*:\s*(\d+(?:\.\d+)?)\s*(pt|cm|mm|in|px)/i);
  if (vmlW && vmlH) {
    const cx = toEmu(vmlW[1], vmlW[2]);
    const cy = toEmu(vmlH[1], vmlH[2]);
    if (cx > 0 && cy > 0) return { cx, cy };
  }
  return null;
}

function isPortraitOrPhotoFrameXml(xml: string): boolean {
  if (!/<mc:AlternateContent\b|<w:drawing\b|<w:pict\b|<v:imagedata\b/i.test(xml)) return false;
  const sz = parseDocxExtentSize(xml);
  if (!sz) return /<v:imagedata\b|<a:blip\b/i.test(xml);
  return sz.cx >= 450000 && sz.cx <= 3000000 && sz.cy >= 550000 && sz.cy <= 3800000;
}

function getImagePixelDimensions(buf: Buffer): { width: number; height: number } | null {
  if (!buf || buf.length < 24) return null;
  // PNG: 8-byte signature + IHDR chunk (width at 16..19, height at 20..23)
  if (buf.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) {
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    if (width > 0 && height > 0) return { width, height };
  }
  // JPEG: scan SOF0..SOF3 / SOF5..SOF7 / SOF9..SOF11 markers
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let pos = 2;
    while (pos + 9 < buf.length) {
      if (buf[pos] !== 0xff) {
        pos++;
        continue;
      }
      const marker = buf[pos + 1];
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7)) {
        pos += 2;
        continue;
      }
      const len = buf.readUInt16BE(pos + 2);
      if (len < 2 || pos + 2 + len > buf.length) break;
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        const height = buf.readUInt16BE(pos + 5);
        const width = buf.readUInt16BE(pos + 7);
        if (width > 0 && height > 0) return { width, height };
      }
      pos += 2 + len;
    }
  }
  return null;
}

function fitAspectBox(
  boxW: number,
  boxH: number,
  imgW?: number,
  imgH?: number
): { fitW: number; fitH: number } {
  if (!imgW || !imgH || imgW <= 0 || imgH <= 0) {
    return { fitW: boxW, fitH: boxH };
  }
  const scale = Math.min(boxW / imgW, boxH / imgH);
  return {
    fitW: Math.max(1, Math.round(imgW * scale)),
    fitH: Math.max(1, Math.round(imgH * scale)),
  };
}

const whiteBgPhotoCache = new Map<string, Buffer>();

/**
 * Converts any portrait photo with a non-white background (blue/red/grey studio backdrop,
 * off-white cast, or PNG alpha transparency) cleanly onto a pure #FFFFFF white background
 * via top/side perimeter-seeded flood segmentation + edge defringing while leaving face &
 * clothing pixels untouched. Returns the original buffer if already pure white or minimal/non-raster.
 */
export function ensureWhiteBackgroundPhotoBuffer(photoBuffer: Buffer): Buffer {
  if (!photoBuffer || photoBuffer.length < 40) return photoBuffer;
  const cacheKey = crypto.createHash('sha256').update(photoBuffer).digest('hex');
  const cached = whiteBgPhotoCache.get(cacheKey);
  if (cached) return cached;

  const isPng = photoBuffer.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  const isJpeg = photoBuffer[0] === 0xff && photoBuffer[1] === 0xd8;
  if (!isPng && !isJpeg) return photoBuffer;

  let width = 0;
  let height = 0;
  let rgba: Buffer;
  let pngParsed: PNG | null = null;

  try {
    if (isPng) {
      pngParsed = PNG.sync.read(photoBuffer);
      width = pngParsed.width;
      height = pngParsed.height;
      rgba = Buffer.from(pngParsed.data);
    } else {
      const decoded = (
        jpeg.decode as unknown as (
          buf: Buffer,
          opts: { useTArray: boolean; formatAsRGBA: boolean }
        ) => { width: number; height: number; data: Buffer | Uint8Array }
      )(photoBuffer, { useTArray: false, formatAsRGBA: true });
      width = decoded.width;
      height = decoded.height;
      rgba = Buffer.from(decoded.data);
    }
  } catch {
    return photoBuffer;
  }

  if (width < 20 || height < 20 || rgba.length < width * height * 4) {
    return photoBuffer;
  }

  // 1. Composite transparent pixels cleanly onto white first
  let modifiedAlpha = false;
  const totalPixels = width * height;
  for (let i = 0; i < totalPixels; i++) {
    const off = i * 4;
    const a = rgba[off + 3];
    if (a < 252) {
      modifiedAlpha = true;
      const alpha = a / 255;
      rgba[off] = Math.round(rgba[off] * alpha + 255 * (1 - alpha));
      rgba[off + 1] = Math.round(rgba[off + 1] * alpha + 255 * (1 - alpha));
      rgba[off + 2] = Math.round(rgba[off + 2] * alpha + 255 * (1 - alpha));
      rgba[off + 3] = 255;
    }
  }

  // 2. Sample upper & upper-side perimeter pixels (avoid bottom edge where shirts/collars meet the frame)
  const maxSideY = Math.max(4, Math.floor(height * 0.72));
  const perimeterCoords: number[] = [];
  for (let y = 0; y < Math.min(3, height); y++) {
    for (let x = 0; x < width; x++) perimeterCoords.push(y * width + x);
  }
  for (let y = 3; y < maxSideY; y++) {
    for (let x = 0; x < Math.min(3, width); x++) perimeterCoords.push(y * width + x);
    for (let x = Math.max(0, width - 3); x < width; x++) perimeterCoords.push(y * width + x);
  }

  let whiteCount = 0;
  const buckets = new Map<string, { count: number; sumR: number; sumG: number; sumB: number }>();
  for (const idx of perimeterCoords) {
    const off = idx * 4;
    const r = rgba[off];
    const g = rgba[off + 1];
    const b = rgba[off + 2];
    if (r >= 242 && g >= 242 && b >= 242) whiteCount++;
    const bk = `${r >> 4},${g >> 4},${b >> 4}`;
    const entry = buckets.get(bk) || { count: 0, sumR: 0, sumG: 0, sumB: 0 };
    entry.count++;
    entry.sumR += r;
    entry.sumG += g;
    entry.sumB += b;
    buckets.set(bk, entry);
  }

  const whiteRatio = perimeterCoords.length > 0 ? whiteCount / perimeterCoords.length : 1;
  const encodeOut = (pix: Buffer): Buffer => {
    let outBuf: Buffer;
    if (isPng && pngParsed) {
      pngParsed.data = pix;
      outBuf = PNG.sync.write(pngParsed);
    } else {
      outBuf = Buffer.from(jpeg.encode({ data: pix, width, height }, 93).data);
    }
    if (whiteBgPhotoCache.size >= 40) {
      const oldest = whiteBgPhotoCache.keys().next().value;
      if (oldest) whiteBgPhotoCache.delete(oldest);
    }
    whiteBgPhotoCache.set(cacheKey, outBuf);
    return outBuf;
  };

  if (whiteRatio >= 0.92) {
    if (!modifiedAlpha) {
      if (whiteBgPhotoCache.size >= 40) {
        const oldest = whiteBgPhotoCache.keys().next().value;
        if (oldest) whiteBgPhotoCache.delete(oldest);
      }
      whiteBgPhotoCache.set(cacheKey, photoBuffer);
      return photoBuffer;
    }
    return encodeOut(rgba);
  }

  // 3. Build dominant studio background color centers from perimeter clusters
  const bgCenters = Array.from(buckets.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 3)
    .map((c) => ({
      r: c.sumR / c.count,
      g: c.sumG / c.count,
      b: c.sumB / c.count,
    }));

  if (bgCenters.length === 0) return photoBuffer;

  const avgBorderLum =
    bgCenters.reduce((acc, c) => acc + 0.299 * c.r + 0.587 * c.g + 0.114 * c.b, 0) /
    bgCenters.length;

  const minCenterDist = (r: number, g: number, b: number): number => {
    let best = 999;
    for (const c of bgCenters) {
      const dr = r - c.r;
      const dg = g - c.g;
      const db = b - c.b;
      const d = Math.sqrt(dr * dr + dg * dg + db * db);
      if (d < best) best = d;
    }
    return best;
  };

  // 4. Perimeter-seeded BFS flood-fill to isolate outer connected background cleanly
  const bgMask = new Uint8Array(totalPixels);
  const visited = new Uint8Array(totalPixels);
  const queue = new Int32Array(totalPixels);
  let qHead = 0;
  let qTail = 0;

  const trySeed = (idx: number) => {
    if (visited[idx]) return;
    visited[idx] = 1;
    const off = idx * 4;
    const d = minCenterDist(rgba[off], rgba[off + 1], rgba[off + 2]);
    if (d <= 62 || (rgba[off] >= 240 && rgba[off + 1] >= 240 && rgba[off + 2] >= 240)) {
      bgMask[idx] = 1;
      queue[qTail++] = idx;
    }
  };

  for (let x = 0; x < width; x++) {
    trySeed(x);
    if (height > 1) trySeed(width + x);
  }
  const lowerCutY = Math.floor(height * 0.65);
  for (let y = 0; y < maxSideY; y++) {
    trySeed(y * width);
    if (width > 1) trySeed(y * width + width - 1);
  }

  while (qHead < qTail) {
    const cur = queue[qHead++];
    const cx = cur % width;
    const cy = (cur - cx) / width;
    const cOff = cur * 4;
    const cr = rgba[cOff];
    const cg = rgba[cOff + 1];
    const cb = rgba[cOff + 2];

    const neighbors = [
      cx > 0 ? cur - 1 : -1,
      cx + 1 < width ? cur + 1 : -1,
      cy > 0 ? cur - width : -1,
      cy + 1 < height ? cur + width : -1,
    ];

    for (const nb of neighbors) {
      if (nb < 0 || visited[nb]) continue;
      visited[nb] = 1;
      const nOff = nb * 4;
      const nr = rgba[nOff];
      const ng = rgba[nOff + 1];
      const nbVal = rgba[nOff + 2];

      const ny = Math.floor(nb / width);
      const nLum = 0.299 * nr + 0.587 * ng + 0.114 * nbVal;
      if (avgBorderLum > 105 && nLum < 52) continue;

      const stepDelta = Math.abs(nr - cr) + Math.abs(ng - cg) + Math.abs(nbVal - cb);
      const centerDist = minCenterDist(nr, ng, nbVal);
      const maxCenterDist = ny > lowerCutY ? 46 : 66;
      const maxStep = ny > lowerCutY ? 26 : 36;

      if (stepDelta <= maxStep && centerDist <= maxCenterDist) {
        bgMask[nb] = 1;
        queue[qTail++] = nb;
      }
    }
  }

  // Guard: require a reasonable perimeter clean region (>= 4% of image) so we never corrupt weird edge-less crops
  if (qTail < Math.max(40, Math.floor(totalPixels * 0.04))) {
    return modifiedAlpha ? encodeOut(rgba) : photoBuffer;
  }

  // 5. Paint background pure white + gentle 1px anti-halo edge feathering
  for (let i = 0; i < totalPixels; i++) {
    const off = i * 4;
    if (bgMask[i] === 1) {
      rgba[off] = 255;
      rgba[off + 1] = 255;
      rgba[off + 2] = 255;
      rgba[off + 3] = 255;
      continue;
    }
    const x = i % width;
    const y = (i - x) / width;
    const touchesBg =
      (x > 0 && bgMask[i - 1] === 1) ||
      (x + 1 < width && bgMask[i + 1] === 1) ||
      (y > 0 && bgMask[i - width] === 1) ||
      (y + 1 < height && bgMask[i + width] === 1);
    if (touchesBg) {
      const d = minCenterDist(rgba[off], rgba[off + 1], rgba[off + 2]);
      if (d <= 85) {
        const fgWeight = Math.max(0.22, Math.min(1, (d - 22) / 63));
        rgba[off] = Math.round(rgba[off] * fgWeight + 255 * (1 - fgWeight));
        rgba[off + 1] = Math.round(rgba[off + 1] * fgWeight + 255 * (1 - fgWeight));
        rgba[off + 2] = Math.round(rgba[off + 2] * fgWeight + 255 * (1 - fgWeight));
      }
    }
  }

  return encodeOut(rgba);
}

function hasWordHighlightMarker(xml: string): boolean {
  if (/<w:highlight\b[^>]*w:val=["'](?!none)[^"']+["']/i.test(xml)) return true;
  const shdRegex = /<w:shd\b[^>]*w:fill=["']([0-9A-Fa-f]{6})["']/gi;
  let m: RegExpExecArray | null;
  while ((m = shdRegex.exec(xml)) !== null) {
    const fill = m[1].toUpperCase();
    // Ignore plain white/black/grey background fills
    if (fill !== 'FFFFFF' && fill !== '000000' && fill !== 'F2F2F2' && fill !== 'D9D9D9') {
      return true;
    }
  }
  return false;
}

function stripRunHighlightMarkers(runXml: string): string {
  return runXml
    .replace(/<w:highlight\b[^>]*\/>/gi, '')
    .replace(/<w:highlight\b[^>]*>[\s\S]*?<\/w:highlight>/gi, '')
    .replace(/<w:shd\b([^>]*)(?:\/>|>[\s\S]*?<\/w:shd>)/gi, (full, attrs) => {
      const fillMatch = String(attrs).match(/w:fill=["']([0-9A-Fa-f]{6})["']/i);
      if (!fillMatch) return full;
      const fill = fillMatch[1].toUpperCase();
      if (fill === 'FFFFFF' || fill === '000000' || fill === 'F2F2F2' || fill === 'D9D9D9') {
        return full;
      }
      return '';
    });
}

function hasHighlightedRunInXml(xml: string): boolean {
  const runMatches = xml.match(/<w:r\b[\s\S]*?<\/w:r>/g);
  if (!runMatches) return false;
  return runMatches.some((runXml) => hasWordHighlightMarker(runXml));
}

function isCheckboxSymTag(symTag: string): boolean {
  const font = (symTag.match(/\bw:font=["']([^"']+)["']/i)?.[1] || '').toLowerCase();
  const ch = (symTag.match(/\bw:char=["']([^"']+)["']/i)?.[1] || '').toUpperCase();
  if (!ch) return false;
  if (/^(?:2610|2611|2612|25A1|2713|2714)$/.test(ch)) {
    return true;
  }
  if (/wingdings\s*2/.test(font)) {
    return /^(?:00A3|F0A3|00A2|F0A2|0052|F052|0050|F050|0051|F051|0053|F053|0054|F054)$/.test(ch);
  }
  if (/wingdings/.test(font)) {
    return /^(?:00A8|F0A8|006F|F06F|00FE|F0FE|00FD|F0FD|00FC|F0FC)$/.test(ch);
  }
  return false;
}

function getCheckboxSymToggledChar(symTag: string, shouldCheck: boolean): string {
  const font = (symTag.match(/\bw:font=["']([^"']+)["']/i)?.[1] || '').toLowerCase();
  const ch = (symTag.match(/\bw:char=["']([^"']+)["']/i)?.[1] || '').toUpperCase();
  const useF0 = ch.startsWith('F0');
  if (ch === '2610' || ch === '2611' || ch === '2612') {
    return shouldCheck ? '2611' : '2610';
  }
  if (/wingdings\s*2/.test(font)) {
    return shouldCheck ? (useF0 ? 'F052' : '0052') : (useF0 ? 'F0A3' : '00A3');
  }
  if (/wingdings/.test(font)) {
    return shouldCheck ? (useF0 ? 'F0FE' : '00FE') : (useF0 ? 'F0A8' : '00A8');
  }
  return shouldCheck ? '0052' : '00A3';
}

function hasDocxCheckboxMarkup(xml: string): boolean {
  if (/<w:checkBox\b|<w14:checkbox\b|[☐□☑☒✔✓■]/i.test(xml)) return true;
  const syms = xml.match(/<w:sym\b[^>]*>/gi);
  return Boolean(syms && syms.some(isCheckboxSymTag));
}

function hasBlankUnderscoreOrBracket(text: string): boolean {
  return /_{3,}|\[\s*\]|\(\s{2,}\)|：\s*$|:\s*$/.test(text);
}

function findNextTagStart(xml: string, tag: string, fromIndex: number): number {
  const token = `<${tag}`;
  let cursor = fromIndex;
  while (cursor < xml.length) {
    const idx = xml.indexOf(token, cursor);
    if (idx < 0) return -1;
    const nextCh = xml[idx + token.length];
    if (
      nextCh === '>' ||
      nextCh === ' ' ||
      nextCh === '\t' ||
      nextCh === '\r' ||
      nextCh === '\n' ||
      nextCh === '/'
    ) {
      return idx;
    }
    cursor = idx + token.length;
  }
  return -1;
}

function findOpenTagEnd(xml: string, openStart: number): number {
  let idx = openStart;
  let inQuote: '"' | "'" | null = null;
  while (idx < xml.length) {
    const ch = xml[idx];
    if (inQuote) {
      if (ch === inQuote) inQuote = null;
    } else {
      if (ch === '"' || ch === "'") inQuote = ch;
      else if (ch === '>') return idx;
    }
    idx++;
  }
  return -1;
}

function findMatchingTagEnd(xml: string, tag: string, openStart: number): number {
  const openToken = `<${tag}`;
  const closeToken = `</${tag}>`;
  const gtIdx = findOpenTagEnd(xml, openStart + openToken.length);
  if (gtIdx < 0) return xml.length;
  if (xml[gtIdx - 1] === '/') {
    return gtIdx + 1;
  }

  let depth = 1;
  let scan = gtIdx + 1;
  while (depth > 0 && scan < xml.length) {
    const nextOpen = findNextTagStart(xml, tag, scan);
    const nextClose = xml.indexOf(closeToken, scan);
    if (nextClose < 0) return xml.length;
    if (nextOpen >= 0 && nextOpen < nextClose) {
      const innerGt = findOpenTagEnd(xml, nextOpen + openToken.length);
      if (innerGt < 0) break;
      if (xml[innerGt - 1] !== '/') {
        depth++;
      }
      scan = innerGt + 1;
    } else {
      depth--;
      scan = nextClose + closeToken.length;
    }
  }
  return scan;
}

function extractDirectNodesByTags<T extends string>(
  containerXml: string,
  tags: readonly T[],
  startOffset = 0
): Array<{ tag: T; start: number; end: number; xml: string }> {
  const nodes: Array<{ tag: T; start: number; end: number; xml: string }> = [];
  let cursor = startOffset;
  while (cursor < containerXml.length) {
    let bestTag: T | null = null;
    let bestStart = -1;
    for (const tag of tags) {
      const idx = findNextTagStart(containerXml, tag, cursor);
      if (idx >= 0 && (bestStart < 0 || idx < bestStart)) {
        bestStart = idx;
        bestTag = tag;
      }
    }
    if (!bestTag || bestStart < 0) break;
    const end = findMatchingTagEnd(containerXml, bestTag, bestStart);
    nodes.push({
      tag: bestTag,
      start: bestStart,
      end,
      xml: containerXml.slice(bestStart, end),
    });
    cursor = end;
  }
  return nodes;
}

function maskXmlSubtrees(
  xml: string,
  tags: readonly string[],
  startOffset = 0
): { maskedXml: string; placeholders: string[] } {
  const nodes = extractDirectNodesByTags(xml, tags, startOffset);
  if (nodes.length === 0) {
    return { maskedXml: xml, placeholders: [] };
  }
  const placeholders: string[] = [];
  let maskedXml = '';
  let lastPos = 0;
  for (const node of nodes) {
    maskedXml += xml.slice(lastPos, node.start);
    const tokenIdx = placeholders.length;
    placeholders.push(node.xml);
    maskedXml += `\uE000DOCXMASK${tokenIdx}\uE001`;
    lastPos = node.end;
  }
  maskedXml += xml.slice(lastPos);
  return { maskedXml, placeholders };
}

function unmaskXmlSubtrees(xml: string, placeholders: string[]): string {
  if (placeholders.length === 0) return xml;
  return xml.replace(/\uE000DOCXMASK(\d+)\uE001/g, (full, idxStr) => {
    const idx = Number(idxStr);
    return idx >= 0 && idx < placeholders.length ? placeholders[idx] : full;
  });
}

function getHeaderFooterPathsFromZip(zip: JSZip): string[] {
  return Object.keys(zip.files)
    .filter((name) => !zip.files[name].dir && /^word\/(?:header|footer)\d*\.xml$/i.test(name))
    .sort();
}

function extractXmlContainerSlice(
  xml: string,
  tagPattern: RegExp
): { start: number; inner: string } | null {
  const m = xml.match(tagPattern);
  if (!m || m.index === undefined) return null;
  const innerOffset = m[0].indexOf(m[1]);
  return {
    start: m.index + innerOffset,
    inner: m[1],
  };
}

function resolveContextualFieldKey(
  rawLabel: string,
  sectionCtx: string,
  afterUnit = '',
  rowHint?: {
    rowRole?: 'father' | 'mother' | 'spouse' | 'sister' | 'brother' | '';
    dataRowIdx?: number;
  }
): string {
  const s = (rawLabel || '').toLowerCase().trim();
  const after = (afterUnit || '').trim().toLowerCase();
  if (!s && !after) return 'custom';
  if (/教派|\bsect\b/.test(s)) return 'custom';
  if (sectionCtx === 'china_history') {
    if (/^(?:months?\s*\/\s*years?|months?|years?)\b/.test(after) || /months?\s*\/\s*years?/.test(s)) {
      return 'chineseStudyDuration';
    }
    if (/^(?:country|国家)(?:\b|[,，\s]|$)/.test(after) || /(?:studied|in)\s*$/.test(s) && /country/.test(after)) {
      return 'chineseStudyCountry';
    }
    if (/^(?:city|城市)(?:\b|[,，\s]|$)/.test(after) || /city|城市/.test(s)) {
      return 'chineseStudyCity';
    }
    return 'custom';
  }
  if (sectionCtx === 'inconsistent_address') {
    if (/if\s*inconsistent|如不一致|address|地址/.test(s)) return 'address';
    return 'custom';
  }
  if (sectionCtx === 'other') {
    if (
      /(?:申请日期|日期|\bdate\b)/.test(s) &&
      !/birth|\bdob\b|出生|valid|expir|issue|annual\s*income|hobbies|兴趣爱好/.test(s)
    ) {
      return heuristicFieldMap(rawLabel, afterUnit);
    }
    return 'custom';
  }
  if (sectionCtx === 'birthplace') {
    if (/^(?:city|城市)(?:\b|[:：\s,，]|$)/.test(after) || /城市|\bcity\b/.test(s)) {
      return 'birthCity';
    }
    if (/^(?:country|国家)(?:\b|[:：\s,，]|$)/.test(after) || /国家|\bcountry\b/.test(s)) {
      return 'birthCountry';
    }
    if (/place\s*of\s*birth|出生地/.test(s)) return 'placeOfBirth';
  }
  if (sectionCtx === 'work_experience') {
    const rowIdx = rowHint?.dataRowIdx ?? 0;
    const prefix = rowIdx === 0 ? 'workExp1' : rowIdx === 1 ? 'workExp2' : '';
    if (!prefix) return 'clearMask';
    if (/起止时间|time|from\s*\/?\s*to|duration|date|期间/.test(s)) return `${prefix}Duration`;
    if (/工作单位|company|institution|employer|unit|organization/.test(s)) return `${prefix}Company`;
    if (/从事工作|work\s*engaged|business|field|industry|duty/.test(s)) return `${prefix}Work`;
    if (/职务|position|title|post|role/.test(s)) return `${prefix}Position`;
    if (/成绩|获奖|achievement|award/.test(s)) return `${prefix}Achievements`;
    return 'clearMask';
  }
  if (sectionCtx === 'referee') {
    if (/姓名|\bname\b/.test(s)) return 'refereeName';
    if (/nationality|国籍/.test(s)) return 'refereeNationality';
    if (/电话.*邮箱|邮箱.*电话|tel\s*&?\s*e?-?mail|phone.*email/.test(s)) return 'refereeContactCombined';
    if (/机构|inst|org|unit|company|school/.test(s)) return 'refereeInstitution';
    if (/职务|title|relation|position/.test(s)) return 'refereeTitle';
    if (/电话|tel|phone|mobile/.test(s)) return 'refereePhone';
    if (/email|邮箱/.test(s)) return 'refereeEmail';
    if (/address|地址/.test(s)) return 'refereeAddress';
  }
  if (sectionCtx === 'emergency') {
    const isSecond = (rowHint?.dataRowIdx ?? 0) === 1;
    const isExtra = (rowHint?.dataRowIdx ?? 0) >= 2;
    if (isExtra) return 'clearMask';
    const famPrefix = isSecond ? 'mother' : 'father';
    if (/关系|relationship|relation/.test(s)) return isSecond ? 'motherRelation' : 'sponsorRelation';
    if (/nationality|国籍/.test(s)) return isSecond ? 'motherNationality' : 'fatherNationality';
    if (/电话.*邮箱|邮箱.*电话|tel\s*&?\s*e?-?mail|phone.*email/.test(s)) {
      return `${famPrefix}ContactCombined`;
    }
    if (/机构|公司|工作|inst|org|unit|company|employer/.test(s)) return `${famPrefix}Organization`;
    if (/职务|职业|position|occup|title/.test(s)) return `${famPrefix}Occupation`;
    if (/电话|tel|phone|mobile/.test(s)) return `${famPrefix}Phone`;
    if (/email|wechat|邮箱|微信/.test(s)) return `${famPrefix}Email`;
    if (/address|地址/.test(s)) return `${famPrefix}Address`;
    if (/姓名|\bname\b/.test(s)) return `${famPrefix}Name`;
  }
  if (sectionCtx === 'family') {
    const role = rowHint?.rowRole || '';
    if (role === 'spouse' || role === 'sister' || role === 'brother') {
      if (/姓名|\bname\b/.test(s)) return `${role}Name`;
      if (/年龄|\bage\b/.test(s)) return `${role}Age`;
      if (/工作|学习|单位|company|institution|org|employer/.test(s)) return `${role}Organization`;
      if (/职业|职务|occup|position|job/.test(s)) return `${role}Occupation`;
      if (/电话.*邮箱|邮箱.*电话|tel\s*&?\s*e?-?mail|phone.*email|tel|email|电话|邮箱/.test(s)) {
        return `${role}ContactCombined`;
      }
      return 'clearMask';
    }
    const targetCtx = role === 'mother' ? 'mother' : role === 'father' ? 'father' : '';
    if (targetCtx) {
      return resolveContextualFieldKey(rawLabel, targetCtx, afterUnit, rowHint);
    }
  }
  if (sectionCtx === 'father') {
    const afterUnitKind = /^(?:年|year\b|\/?\s*y(?:\b|\/|$))/.test(after)
      ? 'year'
      : /^(?:月|month\b|\/?\s*m(?:\b|\/|$))/.test(after)
      ? 'month'
      : /^(?:日|day\b|\/?\s*d(?:\b|\/|$))/.test(after)
      ? 'day'
      : '';
    if (/nationality|国籍/.test(s)) return 'fatherNationality';
    if (/性别|\bgender\b|\bsex\b/.test(s)) return 'fatherGender';
    if (/与申请者的关系|与被监护人的关系|与学生关系|relationship|relation/.test(s)) return 'sponsorRelation';
    if (/出生|birth|\bdob(?:\b|\d)/.test(s)) {
      if (afterUnitKind === 'year') return 'fatherDobYear';
      if (afterUnitKind === 'month') return 'fatherDobMonth';
      if (afterUnitKind === 'day') return 'fatherDobDay';
      return 'fatherDob';
    }
    if (/年龄|\bage\b/.test(s)) return 'fatherAge';
    if (/passport|id\s*(?:card|number|no)|护照|身份证|证件/.test(s)) return 'fatherIdOrPassport';
    if (/电话.*邮箱|邮箱.*电话|tel\s*&?\s*e?-?mail|phone.*email/.test(s)) return 'fatherContactCombined';
    if (/occup|职业|职务|position/.test(s)) return 'fatherOccupation';
    if (/work\s*unit|employer|company|institution|工作单位|工作\/学习单位|公司/.test(s)) return 'fatherOrganization';
    if (/tel|phone|mobile|电话|手机|联系电话/.test(s)) return 'fatherPhone';
    if (/email|e-mail|wechat|邮箱|微信/.test(s)) return 'fatherEmail';
    if (/address|地址|住址/.test(s)) return 'fatherAddress';
    if (/姓名|\bname\b/.test(s)) return 'fatherName';
  }
  if (sectionCtx === 'mother') {
    if (/关系|relationship|relation/.test(s)) return 'motherRelation';
    if (/nationality|国籍/.test(s)) return 'motherNationality';
    if (/年龄|\bage\b/.test(s)) return 'motherAge';
    if (/passport|id\s*(?:card|number|no)|护照|身份证|证件/.test(s)) return 'motherIdOrPassport';
    if (/出生|birth|\bdob(?:\b|\d)/.test(s)) return 'motherDob';
    if (/电话.*邮箱|邮箱.*电话|tel\s*&?\s*e?-?mail|phone.*email/.test(s)) return 'motherContactCombined';
    if (/occup|职业|职务|position/.test(s)) return 'motherOccupation';
    if (/work\s*unit|employer|company|institution|工作单位|工作\/学习单位|公司/.test(s)) return 'motherOrganization';
    if (/tel|phone|mobile|电话|手机|联系电话/.test(s)) return 'motherPhone';
    if (/email|e-mail|wechat|邮箱|微信/.test(s)) return 'motherEmail';
    if (/address|地址|住址/.test(s)) return 'motherAddress';
    if (/姓名|\bname\b/.test(s)) return 'motherName';
  }
  if (sectionCtx === 'education') {
    const rowIdx = rowHint?.dataRowIdx ?? 0;
    if (rowIdx >= 2) {
      return 'clearMask';
    }
    const isJunior = rowIdx === 1;
    if (/学校|\binstitutions?\b/.test(s)) return isJunior ? 'juniorHighSchool' : 'seniorHighSchool';
    if (/主修专业|fields?\s*of\s*study|\bmajor\b/.test(s)) return isJunior ? 'juniorHighMajor' : 'seniorHighMajor';
    if (/所获证书|学位|qualifications?\s*obtained|diploma|certificate/.test(s)) {
      return isJunior ? 'juniorHighStatus' : 'seniorHighDiploma';
    }
    if (/学术成就|获奖|achievements?|awards?/.test(s)) return 'educationAchievement';
    if (/duration|在校时间|years\s*attended|from\s*\/?\s*to/.test(s)) {
      const afterUnitKind = /^(?:年|year\b|\/?\s*y(?:\b|\/|$))/.test(after)
        ? 'year'
        : /^(?:月|month\b|\/?\s*m(?:\b|\/|$))/.test(after)
        ? 'month'
        : '';
      if (afterUnitKind && !isJunior) {
        const isEnd = /(?:至|\bto\b)/.test(s);
        return afterUnitKind === 'year'
          ? isEnd
            ? 'seniorHighEndYear'
            : 'seniorHighStartYear'
          : isEnd
          ? 'seniorHighEndMonth'
          : 'seniorHighStartMonth';
      }
      return isJunior ? 'juniorHighDuration' : 'seniorHighDuration';
    }
  }
  if (sectionCtx === 'permanent_address') {
    if (/^(?:city|城市)(?:\b|[,，\s]|$)/.test(after)) return 'addressCity';
    if (/^(?:country|国家)(?:\b|[,，\s]|$)/.test(after)) return 'country';
    if (/^(?:address|addr|地址|住址)/i.test(s) && !/tel|phone|电话/.test(s)) return 'address';
    if (/phone\s*number|tel|电话/.test(s) && !/address|住址|地址/.test(s)) return 'phone';
    if (/email|e-mail|邮箱/.test(s)) return 'email';
    if (/postal|zip|邮编/.test(s)) return 'addressZip';
    if (/province|state|省/.test(s)) return 'addressProvince';
    if (/city|城市/.test(s)) return 'addressCity';
    if (/country|国家/.test(s)) return 'country';
    if (/address|地址/.test(s)) return 'address';
  }
  const key = heuristicFieldMap(rawLabel, afterUnit);
  if (
    key.startsWith('checkbox') ||
    key === 'genderCheckText' ||
    key === 'sponsorGenderCheckText' ||
    key === 'maritalCheckText' ||
    key === 'englishCheckText'
  ) {
    return 'custom';
  }
  return key;
}

function advanceDocxSectionContext(text: string, curCtx: string): string {
  const s = (text || '').toLowerCase();
  if (
    /申请者基本资料|申请人基本资料|basic\s*information\s*of\s*the\s*applicant|applicant\s*information|(?:二\s*、\s*)?学生信息|student[\u2019']?s?\s*information/.test(
      s
    )
  ) {
    return 'basic';
  }
  if (/chinese\s*embassy\s*\/?\s*consulate|中国驻外使领馆/.test(s)) return 'basic';
  if (/declaration|声明|郑重声明|担保人声明/.test(s)) return 'basic';
  if (/永久通[讯信]地址|permanent\s*address|本国永久住址/.test(s)) return 'permanent_address';
  if (/if\s*inconsistent,\s*please\s*specify|如不一致请写明/.test(s)) return 'inconsistent_address';
  if (/工作经历|work\s*experience|employment\s*history/.test(s)) return 'work_experience';
  if (/受教育情况|教育背景|申请者最后受教育情况|申请人最后受教育情况|education\s*background|educational\s*background/.test(s)) return 'education';
  if (/是否曾在华学习或工作过|studied\s*\/\s*worked\s*in\s*china|是否学过汉语|have\s*you\s*ever\s*studied\s*chinese/.test(s)) return 'china_history';
  if (/推荐人信息|推荐人情况|information\s*of\s*referees|person\s*who\s*recommends|recommender/.test(s)) return 'referee';
  if (/学习期间紧急|紧急事件联系人|紧急联系人|emergency\s*contact|contact\s*in\s*case\s*of\s*emergency/.test(s)) return 'emergency';
  if (/亲属情况|family\s*members|family\s*background/.test(s)) return 'family';
  if (/特长及爱好|special\s*skills\s*or\s*interests|语言能力|language\s*proficiency/.test(s)) return 'other';
  if (/经济担保人或机构|source\s*of\s*financial\s*support|financial\s*support\s*will\s*be\s*provided/.test(s)) return 'financial';
  if (
    /父亲姓名|father[\u2019']?s\s*name|sponsor\s*information|guardian[\u2019']?s\s*personal\s*information|监护人资料|担保人信息|经济担保人信息|(?:一\s*、\s*)?家长信息|parent[\u2019']?s?\s*information/.test(
      s
    )
  ) {
    return 'father';
  }
  if (/母亲姓名|mother[\u2019']?s\s*name/.test(s)) return 'mother';
  if (/在华监护人信息|in-?china\s*guardian\s*information/.test(s)) return 'other';
  if (/家庭年总收入|annual\s*income|financial\s*information|兴趣爱好|hobbies\s*and\s*interests|申请人保证|i\s*hereby\s*affirm/.test(s)) {
    return 'other';
  }
  if (/语言熟悉程度|申请类别|本科项目|研究生项目|非学历项目|申请来华时间/.test(s)) {
    return 'application';
  }
  return curCtx;
}

function extractSplitDateSlotsFromParagraph(
  pXml: string,
  pLocator: string,
  sectionCtx: string,
  labelHint = ''
): OfflineFormSlot[] {
  const plainText = extractTextFromXmlFragment(pXml);
  const markedText = extractTextWithBlankMarkersFromXmlFragment(pXml);
  if (isUniversityStaticContactText(plainText)) return [];
  // Ignore pure header strings like "年/月/日 Date of Birth(YYYY/MM/DD): 2008-07-23" or "出生日期 年 月 日" where no blanks precede 年/月/日
  if (
    (/年\/月\/日/.test(plainText) ||
      /(?:出生日期|签发日期|有效期)\s+年\s+月\s+日\s*$/.test(plainText.trim())) &&
    !/(?:\[___\]|_{2,}|[ \t\u00A0]{2,})(?:年|月|日)/.test(markedText)
  ) {
    return [];
  }

  const lower = `${sectionCtx} ${labelHint} ${plainText}`.toLowerCase();
  let family: 'dob' | 'fatherDob' | 'passportExpiry' | 'passportIssue' | 'seniorHigh' | 'study' | null =
    null;
  if (/出生|date\s*of\s*birth|\bdob\b/.test(lower)) {
    family = sectionCtx === 'father' ? 'fatherDob' : 'dob';
  } else if (/有效|valid\s*(?:until|to)|expir/.test(lower)) {
    family = 'passportExpiry';
  } else if (/签发|issue\s*date|date\s*of\s*issue/.test(lower)) {
    family = 'passportIssue';
  } else if (
    sectionCtx !== 'education' &&
    /计划学习时间|来华时间|学习期限|学习时间|study\s*period|study\s*duration/.test(lower)
  ) {
    family = 'study';
  } else if (/在校时间|dates\s*of\s*attendance/.test(lower) || sectionCtx === 'education') {
    family = 'seniorHigh';
  }
  if (!family) return [];

  // Find unit tokens preceded by blank marker / spaces / underscores / digits (or CJK date unit tokens 月 日 年 separated by spaces/colons/blanks)
  const unitTokenRegex =
    /((?:\[___\]|_{2,}|[ \t\u00A0]{2,}|\d{1,4})(?:\[___\]|_{2,}|[ \t\u00A0]*))(年(?:\s*\/\s*(?:YY|[Yy]ear))?|月(?:\s*\/\s*(?:MM|[Mm]onth))?|日(?:\s*\/\s*(?:DD|[Dd]ay))?|(?<![/A-Za-z])[YMD](?![/A-Za-z]))/g;
  const blankMatches = Array.from(markedText.matchAll(unitTokenRegex)).map((m) => {
    const rawUnit = m[2];
    const u0 = rawUnit.charAt(0).toUpperCase();
    const unitChar =
      u0 === 'Y' ? '年' : u0 === 'M' ? '月' : u0 === 'D' ? '日' : rawUnit.charAt(0);
    return {
      index: m.index || 0,
      unitChar,
      rawUnit,
    };
  });

  const cjkUnitMatches =
    blankMatches.length >= 2 || /年\s*\/\s*月|月\s*\/\s*日|月\s*\/\s*年/.test(plainText)
      ? []
      : Array.from(
          markedText.matchAll(/(?:^|[:：\s\u00A0_\]\d])(年|月|日)(?=$|[\s\u00A0(（至])/g)
        ).map((m) => ({
          index: m.index || 0,
          unitChar: m[1],
          rawUnit: m[1],
        }));

  const matches = blankMatches.length >= 2 ? blankMatches : cjkUnitMatches;

  if (matches.length >= 2) {
    const slots: OfflineFormSlot[] = [];
    const unitOccurrences = new Map<string, number>();
    const firstMatchPos = matches[0].index;
    const relToPos = markedText.slice(firstMatchPos).search(/(?:至|\bto\b)/i);
    const toSplitPos = relToPos >= 0 ? firstMatchPos + relToPos : -1;

    matches.forEach((m, idx) => {
      const unitChar = m.unitChar; // '年' | '月' | '日'
      const nextOcc = (unitOccurrences.get(unitChar) || 0) + 1;
      unitOccurrences.set(unitChar, nextOcc);
      const matchPos = m.index;
      const isSecondHalf = toSplitPos >= 0 && matchPos > toSplitPos;
      const unitKind = unitChar === '年' ? 'Year' : unitChar === '月' ? 'Month' : 'Day';

      let key = '';
      if (family === 'dob') key = `dob${unitKind}`;
      else if (family === 'fatherDob') key = `fatherDob${unitKind}`;
      else if (family === 'passportExpiry') key = `passportExpiry${unitKind}`;
      else if (family === 'passportIssue') key = `passportIssue${unitKind}`;
      else if (family === 'seniorHigh' && (unitKind === 'Year' || unitKind === 'Month')) {
        key = `${isSecondHalf ? 'seniorHighEnd' : 'seniorHighStart'}${unitKind}`;
      } else if (family === 'study') {
        key = `${isSecondHalf ? 'studyEnd' : 'studyStart'}${unitKind}`;
      }

      if (!key) return;
      slots.push({
        id: `slot_${pLocator}_dt_${idx}`,
        page: 1,
        xPct: 0,
        yPct: 0,
        wPct: 0,
        hPct: 0,
        docxLocator: pLocator,
        docxTargetText: `__BEFORE_UNIT__:${m.rawUnit}#${nextOcc}`,
        docxReplaceMode: 'replace_sample',
        detectedLabel: `${family} ${unitKind}`,
        mappedFieldKey: key,
        highlightSource: 'ai_detected',
      });
    });

    if (slots.length >= 2) return slots;
  }

  return [];
}

function cleanInlineLabelCandidate(raw: string): string {
  let cleaned = raw
    .replace(/^.*?(?:[☐□☑☒✔✓■]\s*[A-Za-z\u4e00-\u9fa50-9/()（）.-]{1,28}\s*)+/, '')
    .trim();
  if (!cleaned) cleaned = raw.trim();
  return cleaned.replace(/[:：]\s*$/, '').trim();
}

function isPureSectionHeaderText(raw: string): boolean {
  const cleaned = (raw || '')
    .replace(/^[\s●•◆▪○■□▶►▸★☆※\d.、()（）-]+/, '')
    .replace(/[:：]\s*$/, '')
    .trim();
  return /^(?:推荐人信息|推荐人情况|information\s*of\s*referees|the\s*person\s*who\s*recommends\s*you\s*to\s*apply|经济担保人或机构|source\s*of\s*financial\s*support|紧急联系人|学习期间紧急事件联系人|emergency\s*contact|申请者基本资料|申请人基本资料|basic\s*information|永久通[讯信]地址|permanent\s*address|申请者最后受教育情况|申请人最后受教育情况|latest\s*education|education\s*background|work\s*experience|工作经历|family\s*members|申请人亲属情况|(?:一\s*、\s*)?家长信息|parent[\u2019']?s?\s*information|(?:二\s*、\s*)?学生信息|student[\u2019']?s?\s*information)/i.test(
    cleaned
  );
}

function findNthLabelIndex(haystack: string, needle: string, occ = 1): number {
  const n = (needle || '').trim();
  if (!n) return -1;
  const targetOcc = Math.max(1, occ);
  if (/^[a-z]{2,16}$/i.test(n)) {
    const escaped = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?<![a-z])${escaped}(?![a-z])`, 'gi');
    let m: RegExpExecArray | null;
    let count = 0;
    while ((m = re.exec(haystack)) !== null) {
      count++;
      if (count === targetOcc) return m.index;
    }
    return -1;
  }
  const lowerH = haystack.toLowerCase();
  const lowerN = n.toLowerCase();
  let fromIdx = 0;
  for (let c = 1; c <= targetOcc; c++) {
    const idx = lowerH.indexOf(lowerN, fromIdx);
    if (idx < 0) return -1;
    if (c === targetOcc) return idx;
    fromIdx = idx + Math.max(1, lowerN.length);
  }
  return -1;
}

function countLabelOccurrencesBefore(prefixHaystack: string, needle: string): number {
  const n = (needle || '').trim();
  if (!n || !prefixHaystack) return 0;
  if (/^[a-z]{2,16}$/i.test(n)) {
    const escaped = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const matches = prefixHaystack.match(new RegExp(`(?<![a-z])${escaped}(?![a-z])`, 'gi'));
    return matches ? matches.length : 0;
  }
  const lowerH = prefixHaystack.toLowerCase();
  const lowerN = n.toLowerCase();
  let count = 0;
  let pos = 0;
  while (pos < lowerH.length) {
    const idx = lowerH.indexOf(lowerN, pos);
    if (idx < 0) break;
    count++;
    pos = idx + Math.max(1, lowerN.length);
  }
  return count;
}

function computeInlinePrefixAndOccurrence(
  segBeforeRaw: string,
  cleanedSeg: string,
  fullTextBefore: string
): { prefix: string; occurrence: number } {
  const segTrimmed = segBeforeRaw.trimEnd();
  const tail4 =
    cleanedSeg.trim().match(/([^\s|]{1,30}(?:\s+[^\s|]{1,25}){0,4}[:：]?)$/)?.[1]?.trim() ||
    cleanedSeg.trim();
  const tailWithColon =
    segTrimmed.match(/([^\s|]{1,30}(?:\s+[^\s|]{1,25}){0,4}[:：]?)$/)?.[1]?.trim() || tail4;
  let candidate = tailWithColon || tail4;
  if (candidate && countLabelOccurrencesBefore(fullTextBefore.slice(0, Math.max(0, fullTextBefore.length - segBeforeRaw.length)), candidate) > 0) {
    const wider = segTrimmed.match(/([^\s|]{1,40}(?:\s+[^\s|]{1,30}){0,8}[:：]?)$/)?.[1]?.trim();
    if (wider && wider.length > candidate.length) {
      candidate = wider;
    }
  }
  const trimmedFullBefore = fullTextBefore.trimEnd();
  const priorSlice = trimmedFullBefore.slice(0, Math.max(0, trimmedFullBefore.length - candidate.length));
  const priorCount = countLabelOccurrencesBefore(priorSlice, candidate);
  return {
    prefix: candidate,
    occurrence: priorCount + 1,
  };
}

function collectUnhighlightedUnderlinedValueSlots(
  pXml: string,
  pLocator: string,
  sectionCtx: string,
  existingSlots: OfflineFormSlot[]
): OfflineFormSlot[] {
  const rNodes = extractDirectNodesByTags(pXml, ['w:r']);
  const extra: OfflineFormSlot[] = [];
  const emittedTargets = new Set(
    existingSlots.map((s) => `${s.mappedFieldKey}:${(s.docxTargetText || '').toLowerCase()}`)
  );
  let cumBeforeRun = '';
  for (let rIdx = 0; rIdx < rNodes.length; rIdx++) {
    const rXml = rNodes[rIdx].xml;
    const rTxt = extractTextFromXmlFragment(rXml);
    if (hasRunUnderline(rXml) && !hasWordHighlightMarker(rXml)) {
      const tailLabelM = cumBeforeRun.match(/([^\n\r,，(（;；]{2,40}[:：])\s*$/);
      if (tailLabelM) {
        const rawPref = tailLabelM[1].trim();
        const supKey = resolveContextualFieldKey(rawPref, sectionCtx);
        if (['nationality', 'passportNumber', 'fatherIdOrPassport'].includes(supKey)) {
          let uText = rTxt;
          let lookIdx = rIdx + 1;
          while (
            lookIdx < rNodes.length &&
            hasRunUnderline(rNodes[lookIdx].xml) &&
            !hasWordHighlightMarker(rNodes[lookIdx].xml)
          ) {
            uText += extractTextFromXmlFragment(rNodes[lookIdx].xml);
            lookIdx++;
          }
          const trimmedU = uText.trim();
          const sig = `${supKey}:${trimmedU.toLowerCase()}`;
          if (
            trimmedU &&
            trimmedU.length <= 45 &&
            !/^[_\s\u00A0]+$/.test(trimmedU) &&
            !emittedTargets.has(sig) &&
            !existingSlots.some((s) => s.mappedFieldKey === supKey && s.docxLabelPrefix?.toLowerCase().includes(rawPref.toLowerCase().replace(/[:：]$/, '')))
          ) {
            emittedTargets.add(sig);
            extra.push({
              id: `slot_${pLocator}_ulv_${rIdx}`,
              page: 1,
              xPct: 0,
              yPct: 0,
              wPct: 0,
              hPct: 0,
              docxLocator: pLocator,
              docxLabelPrefix: rawPref,
              docxTargetText: trimmedU,
              docxReplaceMode: 'replace_after_label',
              detectedLabel: rawPref.replace(/[:：]\s*$/, '').trim(),
              mappedFieldKey: supKey,
              highlightSource: 'ai_detected',
            });
          }
        }
      }
    }
    cumBeforeRun += rTxt;
  }
  return extra;
}

function extractInlineSlotsFromParagraphXml(
  pXml: string,
  pLocator: string,
  sectionCtx: string,
  labelHint = ''
): OfflineFormSlot[] {
  const plainText = extractTextFromXmlFragment(pXml);
  if (!plainText || isUniversityStaticContactText(plainText)) return [];
  if (sectionCtx === 'china_history' || sectionCtx === 'inconsistent_address' || sectionCtx === 'other') {
    return [];
  }

  const workingMarkedInit = extractTextWithBlankMarkersFromXmlFragment(pXml);

  // 1. Split-date line detection (plus any non-date fields/blanks sharing the same line BEFORE the date label, e.g. "Passport No.:   Valid Until: 月 日 年" or LNPU guardian letter)
  const splitDates = extractSplitDateSlotsFromParagraph(pXml, pLocator, sectionCtx, labelHint);
  if (splitDates.length > 0) {
    const preDateSlots: OfflineFormSlot[] = [];
    const dateHeadMatch = plainText.match(
      /(?:^|\s+|，|,)(有效期至|valid\s*(?:until|to)|出生日期|date\s*of\s*birth|签发日期|date\s*of\s*issue|学习期限自?|学习时间自?|study\s*period|在校时间)\s*[:：]?/i
    );
    const markedHeadMatch = workingMarkedInit.match(
      /(?:^|\s+|，|,)(有效期至|valid\s*(?:until|to)|出生日期|date\s*of\s*birth|签发日期|date\s*of\s*issue|学习期限自?|学习时间自?|study\s*period|在校时间)\s*[:：]?/i
    );
    if (dateHeadMatch && dateHeadMatch.index !== undefined && dateHeadMatch.index > 3) {
      const beforeDateRaw = plainText.slice(0, dateHeadMatch.index).trim();
      const beforeDateMarked =
        markedHeadMatch && markedHeadMatch.index !== undefined
          ? workingMarkedInit.slice(0, markedHeadMatch.index)
          : '';
      const preBlankRegex = /(\[___\]|_{2,})/g;
      const preBlankMatches = beforeDateMarked ? Array.from(beforeDateMarked.matchAll(preBlankRegex)) : [];

      if (preBlankMatches.length > 0) {
        let pEnd = 0;
        let ubOcc = 0;
        let usOcc = 0;
        preBlankMatches.forEach((bm, bIdx) => {
          const mStart = bm.index || 0;
          if (mStart < pEnd) return;
          const marker = bm[1];
          const segBefore = beforeDateMarked.slice(pEnd, mStart);
          const rawAfterPre = workingMarkedInit
            .slice(mStart + marker.length)
            .replace(/^[\s\u00A0_]+/, '');
          const nextBlankPre = rawAfterPre.search(/\[___\]|_{2,}|\n|。/);
          const afterRaw = (
            nextBlankPre >= 0 ? rawAfterPre.slice(0, nextBlankPre) : rawAfterPre
          ).slice(0, 40);
          pEnd = mStart + marker.length;
          const cleanedSeg = cleanInlineLabelCandidate(segBefore);
          if (!cleanedSeg) return;
          let key = resolveContextualFieldKey(cleanedSeg, sectionCtx, afterRaw);
          if (key === 'custom') {
            const fullPreWin = beforeDateMarked.slice(0, mStart).slice(-220);
            if (fullPreWin && fullPreWin.length > cleanedSeg.length) {
              key = resolveContextualFieldKey(fullPreWin, sectionCtx, afterRaw);
            }
          }
          if (key === 'custom') return;
          const { prefix: prefixTxt, occurrence: prefixOcc } = computeInlinePrefixAndOccurrence(
            segBefore,
            cleanedSeg,
            beforeDateMarked.slice(0, mStart)
          );
          if (marker === '[___]') {
            ubOcc++;
            preDateSlots.push({
              id: `slot_${pLocator}_preub_${bIdx}`,
              page: 1,
              xPct: 0,
              yPct: 0,
              wPct: 0,
              hPct: 0,
              docxLocator: pLocator,
              docxLabelPrefix: prefixTxt,
              docxLabelOccurrence: prefixOcc,
              docxTargetText: `__UNDERLINE_BLANK__#${ubOcc}`,
              docxReplaceMode: 'replace_sample',
              detectedLabel: cleanedSeg,
              mappedFieldKey: key,
              highlightSource: 'ai_detected',
            });
          } else {
            usOcc++;
            preDateSlots.push({
              id: `slot_${pLocator}_preus_${bIdx}`,
              page: 1,
              xPct: 0,
              yPct: 0,
              wPct: 0,
              hPct: 0,
              docxLocator: pLocator,
              docxLabelPrefix: prefixTxt,
              docxLabelOccurrence: prefixOcc,
              docxTargetText: `__UNDERSCORE_BLANK__#${usOcc}`,
              docxReplaceMode: 'replace_sample',
              detectedLabel: cleanedSeg,
              mappedFieldKey: key,
              highlightSource: 'ai_detected',
            });
          }
        });
      } else if (beforeDateRaw && /[:：]\s*$/.test(beforeDateRaw)) {
        const preKey = resolveContextualFieldKey(beforeDateRaw, sectionCtx);
        if (
          preKey !== 'custom' &&
          !splitDates.some((s) => s.mappedFieldKey === preKey)
        ) {
          const cleanLbl = beforeDateRaw.replace(/[:：]\s*$/, '').trim();
          const prefixTail = beforeDateRaw.split(/[:：]\s*$/)[0]?.trim() || cleanLbl;
          const sepMatch = beforeDateRaw.match(/[:：]\s*$/);
          preDateSlots.push({
            id: `slot_${pLocator}_pre`,
            page: 1,
            xPct: 0,
            yPct: 0,
            wPct: 0,
            hPct: 0,
            docxLocator: pLocator,
            docxLabelPrefix: `${prefixTail.split(/\s{2,}/).pop() || prefixTail}${sepMatch ? sepMatch[0].trim() : ':'}`,
            docxReplaceMode: 'replace_after_label',
            detectedLabel: cleanLbl,
            mappedFieldKey: preKey,
            highlightSource: 'ai_detected',
          });
        }
      }
    }
    const ulValueSlots = collectUnhighlightedUnderlinedValueSlots(
      pXml,
      pLocator,
      sectionCtx,
      [...preDateSlots, ...splitDates]
    );
    return [...preDateSlots, ...ulValueSlots, ...splitDates];
  }

  let workingMarked = extractTextWithBlankMarkersFromXmlFragment(pXml);
  let workingPlain = plainText;
  const hasCb = hasDocxCheckboxMarkup(pXml);

  // 2. Lines with checkboxes: NEVER emit checkbox slots, ONLY keep non-checkbox labeled fields on left/right (e.g. "Nationality ___" or "Religion ___")
  if (hasCb) {
    const stripCbExpr =
      /(?:(?:性别|gender|婚姻状况|marital\s*status|身份|status|经济来源|source\s*of\s*funding|汉语水平|chinese\s*level|有无吸毒史|history\s*of\s*drug\s*taking|身体状况|physical\s*status)\b[^☐□☑☒✔✓■]{0,16})?(?:[☐□☑☒✔✓■]\s*[A-Za-z\u4e00-\u9fa50-9/()（）.-]{1,26}\s*)+/gi;
    workingMarked = workingMarked.replace(stripCbExpr, '  ').replace(/\s{2,}/g, ' ').trim();
    workingPlain = workingPlain.replace(stripCbExpr, '  ').replace(/\s{2,}/g, ' ').trim();
    const hasRemainingBlankOrValue =
      workingMarked.includes('[___]') ||
      /_{2,}/.test(workingMarked) ||
      /[:：]\s*[A-Za-z0-9\u4e00-\u9fa5]{2,}/.test(workingPlain);
    if (!workingPlain || /[☐□☑☒]/.test(workingPlain) || !hasRemainingBlankOrValue) {
      return [];
    }
  }

  // 3. Explicit multi-blank or underlined-tab/space / underscore lines
  const blankMarkerRegex = /(\[___\]|_{2,})/g;
  const blankMatches = Array.from(workingMarked.matchAll(blankMarkerRegex));
  if (blankMatches.length > 0) {
    const out: OfflineFormSlot[] = [];
    let prevEnd = 0;
    let underlineBlankOcc = 0;
    let underscoreOcc = 0;

    for (let bIdx = 0; bIdx < blankMatches.length; bIdx++) {
      const bm = blankMatches[bIdx];
      const mStart = bm.index || 0;
      if (mStart < prevEnd) continue;
      const marker = bm[1];
      const segmentBefore = workingMarked.slice(prevEnd, mStart);
      const rawAfterBlank = workingMarked
        .slice(mStart + marker.length)
        .replace(/^[\s\u00A0_]+/, '');
      const nextBlankBound = rawAfterBlank.search(/\[___\]|_{2,}|\n|。/);
      const afterBlankRaw = (
        nextBlankBound >= 0 ? rawAfterBlank.slice(0, nextBlankBound) : rawAfterBlank
      ).slice(0, 40);
      prevEnd = mStart + marker.length;

      // Skip false trailing marker when sample value was already right after "Country: REPUBLIQUE DE GUINEE [___]" unless there is an actual empty blank
      const cleanedSeg = cleanInlineLabelCandidate(segmentBefore);
      if (!cleanedSeg) continue;

      // If segmentBefore ended with "Label: SAMPLE_VAL" AND next marker was just trailing padding spaces, split out ONLY "Label:" and handle trailing values cleanly!
      const colonValM = cleanedSeg.match(/^([\s\S]{2,45}[:：])\s*([A-Za-z0-9@.+,'/ -]{2,})$/);
      const labelRaw = colonValM ? colonValM[1].replace(/[:：]\s*$/, '').trim() : cleanedSeg;
      let key = resolveContextualFieldKey(labelRaw, sectionCtx, afterBlankRaw);
      if (key === 'custom') {
        const fullPrefixWindow = workingMarked.slice(0, mStart).slice(-220);
        if (fullPrefixWindow && fullPrefixWindow.length > labelRaw.length) {
          key = resolveContextualFieldKey(fullPrefixWindow, sectionCtx, afterBlankRaw);
        }
      }
      if (key === 'custom') continue;

      if (colonValM && colonValM[2].trim()) {
        // Pre-filled sample value followed by trailing underlined spaces/underscores
        const prefixTail = colonValM[1].split(/[:：]/).pop()?.trim() || colonValM[1].trim();
        out.push({
          id: `slot_${pLocator}_pv_${bIdx}`,
          page: 1,
          xPct: 0,
          yPct: 0,
          wPct: 0,
          hPct: 0,
          docxLocator: pLocator,
          docxLabelPrefix: prefixTail.endsWith(':') || prefixTail.endsWith('：') ? prefixTail : `${prefixTail}:`,
          docxTargetText: colonValM[2].trim(),
          docxReplaceMode: 'replace_after_label',
          detectedLabel: labelRaw,
          mappedFieldKey: key,
          highlightSource: 'ai_detected',
        });
        continue;
      }

      const { prefix: tailLblWithColon, occurrence: prefixOcc } = computeInlinePrefixAndOccurrence(
        segmentBefore,
        labelRaw,
        workingMarked.slice(0, mStart)
      );

      if (marker === '[___]') {
        underlineBlankOcc++;
        out.push({
          id: `slot_${pLocator}_ub_${bIdx}`,
          page: 1,
          xPct: 0,
          yPct: 0,
          wPct: 0,
          hPct: 0,
          docxLocator: pLocator,
          docxLabelPrefix: tailLblWithColon,
          docxLabelOccurrence: prefixOcc,
          docxTargetText: `__UNDERLINE_BLANK__#${underlineBlankOcc}`,
          docxReplaceMode: 'replace_sample',
          detectedLabel: labelRaw,
          mappedFieldKey: key,
          highlightSource: 'ai_detected',
        });
      } else {
        // Check if an unhighlighted sample value sits inside underscores (e.g. "Occupation:____STUDENT_________________________________")
        const afterScore = workingMarked.slice(mStart + marker.length);
        const sandwichedSampleM = afterScore.match(/^\s*([^\n\r_:：\[\]☐□☑☒]{1,60}?)\s*(_{2,})/);
        const sampleCandidate = sandwichedSampleM?.[1]?.trim() || '';
        const looksLikeNextInlineLabel =
          !sampleCandidate ||
          /^[\/\-.,，;；、|]+$/.test(sampleCandidate) ||
          /(?:^|\s)(?:from|to|年|月|日|given\s*name|surname|nationality|email|phone|tel|address|occupation)\b/i.test(
            sampleCandidate
          );
        if (sandwichedSampleM && !looksLikeNextInlineLabel) {
          prevEnd = mStart + marker.length + sandwichedSampleM[0].length;
          out.push({
            id: `slot_${pLocator}_us_${bIdx}`,
            page: 1,
            xPct: 0,
            yPct: 0,
            wPct: 0,
            hPct: 0,
            docxLocator: pLocator,
            docxLabelPrefix: tailLblWithColon,
            docxLabelOccurrence: prefixOcc,
            docxTargetText: sampleCandidate,
            docxReplaceMode: 'replace_after_label',
            detectedLabel: labelRaw,
            mappedFieldKey: key,
            highlightSource: 'ai_detected',
          });
        } else {
          underscoreOcc++;
          out.push({
            id: `slot_${pLocator}_us_${bIdx}`,
            page: 1,
            xPct: 0,
            yPct: 0,
            wPct: 0,
            hPct: 0,
            docxLocator: pLocator,
            docxLabelPrefix: tailLblWithColon,
            docxLabelOccurrence: prefixOcc,
            docxTargetText: `__UNDERSCORE_BLANK__#${underscoreOcc}`,
            docxReplaceMode: 'replace_sample',
            detectedLabel: labelRaw,
            mappedFieldKey: key,
            highlightSource: 'ai_detected',
          });
        }
      }
    }

    // Catch any unhighlighted underlined values inside the narrative line (e.g. "Nationality: YEMENI")
    const ulValueSlots = collectUnhighlightedUnderlinedValueSlots(pXml, pLocator, sectionCtx, out);
    if (ulValueSlots.length > 0) {
      out.push(...ulValueSlots);
    }

    // Catch any trailing "Postal Code: 00000" after the last [___]/____ on the same line
    const tailAfterLastBlank = workingMarked.slice(prevEnd).trim();
    const tailKv = tailAfterLastBlank.match(/^([^:：]{2,45})([:：])\s*(.+)$/);
    if (tailKv) {
      const tLbl = tailKv[1].trim();
      const tSep = tailKv[2];
      const tVal = tailKv[3].trim();
      const tKey = resolveContextualFieldKey(tLbl, sectionCtx);
      if (tKey !== 'custom' && tVal) {
        out.push({
          id: `slot_${pLocator}_tail`,
          page: 1,
          xPct: 0,
          yPct: 0,
          wPct: 0,
          hPct: 0,
          docxLocator: pLocator,
          docxLabelPrefix: `${tLbl}${tSep}`,
          docxTargetText: tVal,
          docxReplaceMode: 'replace_after_label',
          detectedLabel: tLbl,
          mappedFieldKey: tKey,
          highlightSource: 'ai_detected',
        });
      }
    }

    if (out.length === 1) {
      out[0].id = `slot_${pLocator}`;
    }
    if (out.length > 0) return out;
  }

  // 4. Multi-field or single-field "Label:" / "Label: Value"
  const multiKvRegex = /([^\s:：][^:：]{1,48}?)([:：])\s*([^:：]*?)(?=\s+[^\s:：][^:：]{1,36}[:：]|$)/g;
  const multiMatches = Array.from(workingPlain.matchAll(multiKvRegex));
  if (multiMatches.length >= 2) {
    const out: OfflineFormSlot[] = [];
    multiMatches.forEach((m, idx) => {
      const lblPart = m[1].trim();
      const sep = m[2];
      const valPart = m[3].trim();
      if (/^https?$/i.test(lblPart) || isPureSectionHeaderText(lblPart)) return;
      const mappedKey = resolveContextualFieldKey(lblPart, sectionCtx);
      if (mappedKey === 'custom') return;
      const prefixTail = lblPart.split(/[:：]/).pop()?.trim() || lblPart;
      out.push({
        id: `slot_${pLocator}_kv_${idx}`,
        page: 1,
        xPct: 0,
        yPct: 0,
        wPct: 0,
        hPct: 0,
        docxLocator: pLocator,
        docxLabelPrefix: `${prefixTail}${sep}`,
        docxTargetText: valPart || undefined,
        docxReplaceMode: 'replace_after_label',
        detectedLabel: lblPart,
        mappedFieldKey: mappedKey,
        highlightSource: 'ai_detected',
      });
    });
    if (out.length === 1) {
      out[0].id = `slot_${pLocator}`;
    }
    if (out.length > 0) return out;
  }

  const kv = workingPlain.match(/^(.{2,90}?)([:：])\s*(.*)$/);
  if (kv) {
    const lastColonMatch = workingPlain.match(/^([\s\S]{2,90}?)([:：])\s*([^:：]*)$/);
    const lblPart = (lastColonMatch ? lastColonMatch[1] : kv[1]).trim();
    const sep = lastColonMatch ? lastColonMatch[2] : kv[2];
    const valPart = (lastColonMatch ? lastColonMatch[3] : kv[3]).trim();
    if (
      !/^https?$/i.test(lblPart) &&
      !isPureSectionHeaderText(lblPart) &&
      !/[☐□☑☒]/.test(valPart)
    ) {
      const mappedKey = resolveContextualFieldKey(lblPart, sectionCtx);
      if (mappedKey !== 'custom') {
        const prefixTail = lblPart.split(/[:：]/).pop()?.trim() || lblPart;
        return [
          {
            id: `slot_${pLocator}`,
            page: 1,
            xPct: 0,
            yPct: 0,
            wPct: 0,
            hPct: 0,
            docxLocator: pLocator,
            docxLabelPrefix: `${prefixTail}${sep}`,
            docxTargetText: valPart || undefined,
            docxReplaceMode: 'replace_after_label',
            detectedLabel: lblPart,
            mappedFieldKey: mappedKey,
            highlightSource: 'ai_detected',
          },
        ];
      }
    }
  }

  return [];
}

export async function parseDocxFormStructure(buffer: Buffer): Promise<{
  blocks: DocxFormBlock[];
  suggestedSlots: OfflineFormSlot[];
  plainTextSummary: string;
}> {
  const zip = await JSZip.loadAsync(buffer);
  const docFile = zip.file('word/document.xml');
  if (!docFile) {
    throw new Error('Invalid DOCX file: word/document.xml not found.');
  }

  const docXml = await docFile.async('string');
  const bodySlice = extractXmlContainerSlice(docXml, /<w:body\b[^>]*>([\s\S]*?)<\/w:body>/);
  const bodyXml = bodySlice ? bodySlice.inner : docXml;

  const blocks: DocxFormBlock[] = [];
  const suggestedSlots: OfflineFormSlot[] = [];
  const textLines: string[] = [];
  let hasAnyPhotoSlot = false;
  let floatingPhotoCandidate: { locator: string; hasBlip: boolean } | null = null;
  let docSectionCtx = 'basic';

  const scanTable = (tblXml: string, tblPrefix: string): void => {
    const tblGt = findOpenTagEnd(tblXml, 0);
    const tblStartOffset = tblGt >= 0 ? tblGt + 1 : 0;
    const rowNodes: Array<{ xml: string }> = [];

    const collectRows = (xml: string, offset: number): void => {
      const items = extractDirectNodesByTags(xml, ['w:tr', 'w:sdt'], offset);
      for (const item of items) {
        if (item.tag === 'w:tr') {
          rowNodes.push({ xml: item.xml });
        } else {
          const sdtContents = extractDirectNodesByTags(
            item.xml,
            ['w:sdtContent'],
            Math.max(0, findOpenTagEnd(item.xml, 0) + 1)
          );
          for (const sc of sdtContents) {
            const scGt = findOpenTagEnd(sc.xml, 0);
            const scEnd = sc.xml.lastIndexOf('</w:sdtContent>');
            if (scGt >= 0 && scEnd > scGt) {
              collectRows(sc.xml.slice(scGt + 1, scEnd), 0);
            }
          }
        }
      }
    };
    collectRows(tblXml, tblStartOffset);

    const tableRows: DocxCellPreview[][] = [];
    const vMergeColText: string[] = [];
    let tblSectionCtx = docSectionCtx;
    let activeColHeaders: Array<{ gridStart: number; gridEnd: number; text: string }> = [];
    let sectionDataRowIdx = 0;

    const isColumnHeaderCellText = (txt: string): boolean => {
      const t = txt.trim().toLowerCase().replace(/\s+/g, ' ');
      if (!t || t.length > 90) return false;
      return (
        /^(?:(?:姓名|name)|(?:年龄|age)|(?:国籍|nationality)|(?:职业|occup\w*)|(?:职务|position)|(?:工作\/学习单位|工作单位|工作机构|公司|单位|学校|institutions?|company\/institution|institution\/company)|(?:联系电话和邮箱|tel\s*&?\s*e?-?mail)|(?:在校时间|起止时间|years?\s*attended(?:\s*\(from\/to\))?|time\s*\(from\/to\))|(?:主修专业|从事工作|fields?\s*of\s*study|work\s*engaged)|(?:所获证书、学位|所获证书|qualifications?\s*obtained)|(?:学术成就\/获奖情况|工作成绩\/获奖情况|academic\s*achievements\/awards|achievements\/awards))$/i.test(
          t
        ) ||
        (/[\u4e00-\u9fa5]/.test(t) &&
          /(?:姓名\s*name|年龄\s*age|国籍\s*nationality|职业\s*occup|职务\s*position|工作\/学习单位|工作单位|工作机构|学校\s*inst|联系电话和邮箱|在校时间|起止时间|主修专业|从事工作|所获证书|学术成就|工作成绩)/i.test(
            t
          ))
      );
    };

    const detectFamilyRowRole = (
      txt: string
    ): 'father' | 'mother' | 'spouse' | 'sister' | 'brother' | '' => {
      const t = txt.trim().toLowerCase();
      if (/^(?:father|父亲|dad)$/i.test(t)) return 'father';
      if (/^(?:mother|母亲|mom)$/i.test(t)) return 'mother';
      if (/^(?:spouse|配偶|丈夫|妻子)$/i.test(t)) return 'spouse';
      if (/^(?:sister|姐妹|姐姐|妹妹)$/i.test(t)) return 'sister';
      if (/^(?:brother|兄弟|哥哥|弟弟)$/i.test(t)) return 'brother';
      return '';
    };

    for (let rIdx = 0; rIdx < rowNodes.length; rIdx++) {
      const trXml = rowNodes[rIdx].xml;
      const trGt = findOpenTagEnd(trXml, 0);
      const tcNodes: Array<{ xml: string }> = [];

      const collectCells = (xml: string, offset: number): void => {
        const items = extractDirectNodesByTags(xml, ['w:tc', 'w:sdt'], offset);
        for (const item of items) {
          if (item.tag === 'w:tc') {
            tcNodes.push({ xml: item.xml });
          } else {
            const sdtContents = extractDirectNodesByTags(
              item.xml,
              ['w:sdtContent'],
              Math.max(0, findOpenTagEnd(item.xml, 0) + 1)
            );
            for (const sc of sdtContents) {
              const scGt = findOpenTagEnd(sc.xml, 0);
              const scEnd = sc.xml.lastIndexOf('</w:sdtContent>');
              if (scGt >= 0 && scEnd > scGt) {
                collectCells(sc.xml.slice(scGt + 1, scEnd), 0);
              }
            }
          }
        }
      };
      collectCells(trXml, trGt >= 0 ? trGt + 1 : 0);

      // Pre-pass cells to capture grid column spans, vMerge state, and row-wide section context
      let rowMergedContext = '';
      let gridColCursor = 0;
      const cellMeta = tcNodes.map((tcNode) => {
        const tcXml = tcNode.xml;
        const tcGt = findOpenTagEnd(tcXml, 0);
        const tcStartOffset = tcGt >= 0 ? tcGt + 1 : 0;
        const { maskedXml: directTcXml } = maskXmlSubtrees(tcXml, ['w:tbl', 'w:txbxContent'], tcStartOffset);
        const text = extractTextFromXmlFragment(directTcXml);
        const markedText = extractTextWithBlankMarkersFromXmlFragment(directTcXml);
        const spanMatch = tcXml.match(/<w:gridSpan\b[^>]*w:val=["'](\d+)["']/i);
        const colSpan = spanMatch ? Number(spanMatch[1]) : 1;
        const tcPr = directTcXml.match(/<w:tcPr\b[\s\S]*?<\/w:tcPr>/i)?.[0] || '';
        const isVMergeRestart = /<w:vMerge\b[^>]*w:val=["']restart["']/i.test(tcPr);
        const isVMergeContinue = !isVMergeRestart && /<w:vMerge\b/i.test(tcPr);
        const gridStart = gridColCursor;
        const gridEnd = gridColCursor + colSpan;
        gridColCursor = gridEnd;

        let inheritedVMergeText = '';
        if (isVMergeRestart) {
          for (let g = gridStart; g < gridEnd; g++) vMergeColText[g] = text;
        } else if (isVMergeContinue) {
          inheritedVMergeText = vMergeColText[gridStart] || '';
        } else {
          for (let g = gridStart; g < gridEnd; g++) vMergeColText[g] = '';
        }

        const effectiveText = text || inheritedVMergeText;
        if (effectiveText) rowMergedContext += ` ${effectiveText}`;
        return {
          tcXml,
          tcStartOffset,
          directTcXml,
          text,
          markedText,
          colSpan,
          gridStart,
          gridEnd,
          isVMergeRestart,
          isVMergeContinue,
          inheritedVMergeText,
        };
      });

      const prevTblSectionCtx = tblSectionCtx;
      const nextRowSec = advanceDocxSectionContext(rowMergedContext, tblSectionCtx);
      if (nextRowSec !== prevTblSectionCtx) {
        activeColHeaders = [];
        sectionDataRowIdx = 0;
        tblSectionCtx = nextRowSec;
      } else if (
        (tblSectionCtx === 'emergency' || tblSectionCtx === 'father' || tblSectionCtx === 'mother') &&
        activeColHeaders.length === 0 &&
        rowMergedContext.trim() &&
        !/emergency\s*contact|紧急联系人|紧急事件|关系|relationship|relation|tel|phone|mobile|电话|手机|email|wechat|邮箱|姓名|name|父亲|母亲|father|mother|spouse|sister|brother|sponsor|guardian|担保人|监护|nationality|国籍|passport|id\s*(?:card|number|no)|身份证|护照|occup|职业|职务|position|company|work\s*unit|employer|单位|机构|address|地址|住址|dob|birth|出生|sex|gender|性别/i.test(
          rowMergedContext
        )
      ) {
        tblSectionCtx = 'basic';
      }

      const headerMatchCount = cellMeta.filter((m) => isColumnHeaderCellText(m.text)).length;
      const isSectionBannerRow =
        cellMeta.length === 1 &&
        rowMergedContext.trim().length > 0 &&
        (cellMeta[0].colSpan >= 3 ||
          /^(?:[一二三四五六七八九十]+[、.]|\d+[.、])?\s*(?:家长信息|parent[\u2019']?s?\s*information|学生信息|student[\u2019']?s?\s*information)\s*$/i.test(
            rowMergedContext.trim()
          ));
      const isColumnHeaderRow =
        cellMeta.length >= 3 && headerMatchCount >= 3 && !isSectionBannerRow;

      if (isColumnHeaderRow) {
        activeColHeaders = cellMeta
          .filter((m) => m.text.trim().length > 0)
          .map((m) => ({
            gridStart: m.gridStart,
            gridEnd: m.gridEnd,
            text: m.text.trim(),
          }));
        sectionDataRowIdx = 0;
      } else if (isSectionBannerRow) {
        activeColHeaders = [];
        sectionDataRowIdx = 0;
      }

      const rowRole =
        tblSectionCtx === 'family' || detectFamilyRowRole(cellMeta[0]?.text || '')
          ? detectFamilyRowRole(cellMeta[0]?.text || '')
          : '';
      const isColumnarDataRow =
        activeColHeaders.length >= 3 &&
        !isColumnHeaderRow &&
        !isSectionBannerRow &&
        (tblSectionCtx === 'education' ||
          tblSectionCtx === 'work_experience' ||
          tblSectionCtx === 'family' ||
          tblSectionCtx === 'referee' ||
          tblSectionCtx === 'emergency');
      const currentDataRowIdx = isColumnarDataRow ? sectionDataRowIdx : 0;

      const getAlignedColHeader = (gridStart: number, gridEnd: number): string => {
        if (!isColumnarDataRow || activeColHeaders.length === 0) return '';
        let bestText = '';
        let bestOverlap = 0;
        for (const h of activeColHeaders) {
          const overlap = Math.min(gridEnd, h.gridEnd) - Math.max(gridStart, h.gridStart);
          if (overlap > bestOverlap) {
            bestOverlap = overlap;
            bestText = h.text;
          }
        }
        return bestText;
      };

      const rowPreview: DocxCellPreview[] = [];

      for (let cIdx = 0; cIdx < cellMeta.length; cIdx++) {
        const meta = cellMeta[cIdx];
        const {
          tcXml,
          tcStartOffset,
          directTcXml,
          text,
          markedText,
          colSpan,
          gridStart,
          gridEnd,
          isVMergeRestart,
          isVMergeContinue,
        } = meta;
        const nestedNodes = extractDirectNodesByTags(tcXml, ['w:tbl', 'w:txbxContent'], tcStartOffset);
        const hasNestedStructures = nestedNodes.length > 0;
        const hasEmbeddedImage = /<w:drawing\b|<w:pict\b|<v:imagedata\b/i.test(directTcXml);
        const hasPortraitPhoto = isPortraitOrPhotoFrameXml(directTcXml) && /<a:blip\b|<v:imagedata\b/i.test(directTcXml);
        const hasCheckboxXml = hasDocxCheckboxMarkup(directTcXml);

        const hasHighlight = hasHighlightedRunInXml(directTcXml);
        const hasBlank = hasBlankUnderscoreOrBracket(text) || markedText.includes('[___]');
        const isEmpty = text.length === 0;

        const prevCellText = cIdx > 0 ? rowPreview[cIdx - 1]?.text || '' : '';
        const alignedColHeader = getAlignedColHeader(gridStart, gridEnd);
        const aboveCellText =
          alignedColHeader ||
          (rIdx > 0 && tableRows[rIdx - 1]?.[cIdx] ? tableRows[rIdx - 1][cIdx].text : '');
        const contextHint = [alignedColHeader || prevCellText, aboveCellText]
          .filter(Boolean)
          .join(' | ');
        const locator = `${tblPrefix}:r:${rIdx}:c:${cIdx}`;

        const tcNoTblXml = maskXmlSubtrees(tcXml, ['w:tbl'], tcStartOffset).maskedXml;
        const pNodesNoTbl = extractDirectNodesByTags(tcNoTblXml, ['w:p']);
        const directParagraphs = extractDirectNodesByTags(directTcXml, ['w:p']).map((pNode, pIdx) => {
          const fullParaXml = pNodesNoTbl[pIdx]?.xml || pNode.xml;
          return {
            pIdx,
            xml: pNode.xml,
            text: extractTextFromXmlFragment(pNode.xml),
            markedText: extractTextWithBlankMarkersFromXmlFragment(pNode.xml),
            hasHighlight: hasHighlightedRunInXml(pNode.xml),
            hasEmbeddedImage: /<w:drawing\b|<w:pict\b|<v:imagedata\b/i.test(fullParaXml),
            hasPortraitPhoto:
              isPortraitOrPhotoFrameXml(fullParaXml) && /<a:blip\b|<v:imagedata\b/i.test(fullParaXml),
          };
        });

        const isTopRightEmptyPhotoBox =
          !hasNestedStructures &&
          rIdx <= 4 &&
          cIdx === cellMeta.length - 1 &&
          isEmpty &&
          !hasEmbeddedImage &&
          isVMergeRestart;

        const isStandalonePhotoCell =
          !hasNestedStructures &&
          !(tblPrefix.includes(':tb:') && hasAnyPhotoSlot) &&
          (isTopRightEmptyPhotoBox ||
            /^(?:applicant\s*)?(?:photo|picture|portrait|照片|贴照片处|照片粘贴处)(?:\s*\(.*\))?$/i.test(
              text.trim()
            ) ||
            (hasEmbeddedImage && (isEmpty || /photo|picture|portrait|照片/i.test(text))));

        const cellPreview: DocxCellPreview = {
          locator,
          text: markedText || text,
          hasWordHighlight: hasHighlight,
          hasBlankPattern: hasBlank,
          isLikelyBlank:
            !isVMergeContinue &&
            !hasNestedStructures &&
            (isEmpty || hasBlank || hasHighlight || isStandalonePhotoCell),
          contextHint,
          colSpan,
        };
        rowPreview.push(cellPreview);

        const isEnglishScoreRow =
          /(?:^|\/|\s)(?:分数|score)\s*[:：]?$/i.test(prevCellText.trim()) &&
          rowPreview.some((rc) => /英文水平|english\s*proficiency|toefl|ielts/i.test(rc.text)) &&
          !rowPreview.slice(Math.max(0, cIdx - 3), cIdx).some((rc) => /中文水平|chinese\s*proficiency|hsk/i.test(rc.text));

        const firstParaUnitText = (directParagraphs[0]?.text || text).trim();
        const isRowSplitTodayUnit =
          !isStandalonePhotoCell &&
          /^(?:年\s*\/?\s*Y|月\s*\/?\s*M|日\s*\/?\s*D)(?:\b|\s|\d|$)/i.test(firstParaUnitText) &&
          /日期|\bdate\b/i.test(rowMergedContext) &&
          !/birth|dob|出生|valid|expir|issue/i.test(rowMergedContext);

        const isAgencyFixedPermanentBlock =
          /guangzhou|guangdong|广州市越秀区|mmarufbd@|\+8618613114366/i.test(text);

        const isGenderOrMaritalCheckboxCell =
          hasCheckboxXml &&
          directParagraphs.length <= 4 &&
          (/性别|gender|\bsex\b/i.test(`${prevCellText} ${text}`) ||
            /男.*male|女.*female/i.test(text) ||
            /婚姻|marital/i.test(`${prevCellText} ${text}`) ||
            /单身.*single|已婚.*married|未婚.*single/i.test(text) ||
            /英文水平|english\s*proficiency|toefl|ielts/i.test(`${prevCellText} ${text}`));

        const isBirthplaceCell =
          /出生地|birth\s*place|place\s*of\s*birth/i.test(prevCellText) &&
          (/城市|city/i.test(text) || /国家|country/i.test(text));
        const cellEffectiveCtx = isBirthplaceCell ? 'birthplace' : tblSectionCtx;
        const isFamilyRoleLabelCell = isColumnarDataRow && cIdx === 0 && Boolean(rowRole);

        const resolveCellOrParaKey = (
          primaryLabel: string,
          afterText = ''
        ): string => {
          // 1. In columnar tables (Education, Work Experience, Family, Referee, Emergency), ALWAYS use grid-aligned colHeader first!
          if (isColumnarDataRow && alignedColHeader) {
            const colKey = resolveContextualFieldKey(alignedColHeader, tblSectionCtx, afterText, {
              rowRole,
              dataRowIdx: currentDataRowIdx,
            });
            if (colKey !== 'custom') return colKey;
          }
          // 2. Evaluate specific paragraph/inline label FIRST so prevCellText ("出生地" / "永久住址和电话") never overrides City/Country/Address!
          if (primaryLabel && primaryLabel.trim().length >= 2) {
            const directKey = resolveContextualFieldKey(primaryLabel, cellEffectiveCtx, afterText, {
              rowRole,
              dataRowIdx: currentDataRowIdx,
            });
            if (directKey !== 'custom') return directKey;
          }
          // 3. Fall back to prevCellText only if not a columnar data cell with a data-value neighbor
          if (!isColumnarDataRow && prevCellText) {
            const prevKey = resolveContextualFieldKey(
              `${primaryLabel} ${prevCellText}`.trim(),
              cellEffectiveCtx,
              afterText,
              { rowRole, dataRowIdx: currentDataRowIdx }
            );
            if (prevKey !== 'custom') return prevKey;
          }
          if (alignedColHeader) {
            return resolveContextualFieldKey(alignedColHeader, cellEffectiveCtx, afterText, {
              rowRole,
              dataRowIdx: currentDataRowIdx,
            });
          }
          return 'custom';
        };

        if (isColumnHeaderRow || isSectionBannerRow || isFamilyRoleLabelCell) {
          // Printed headers and Father/Mother/Spouse/Sister/Brother row labels must never be overwritten!
        } else if (isStandalonePhotoCell) {
          hasAnyPhotoSlot = true;
          suggestedSlots.push({
            id: `slot_${locator}`,
            page: 1,
            xPct: 0,
            yPct: 0,
            wPct: 0,
            hPct: 0,
            docxLocator: locator,
            docxReplaceMode: 'photo',
            detectedLabel: 'Applicant Photo (照片)',
            mappedFieldKey: 'studentPhoto',
            highlightSource: hasHighlight ? 'word_highlight' : 'ai_detected',
          });
        } else if (isVMergeContinue && isEmpty && !hasHighlight && !hasEmbeddedImage) {
          // Merged vertical continuation cell (like rows 1-2 below top-right Photo box) must NEVER be treated as a separate field!
        } else if (isGenderOrMaritalCheckboxCell) {
          const comboCb = `${prevCellText} ${text}`;
          const cbKey = /英文水平|english\s*proficiency|toefl|ielts/i.test(comboCb)
            ? 'englishCheckText'
            : /婚姻|marital|单身|已婚|single|married/i.test(comboCb)
            ? 'maritalCheckText'
            : tblSectionCtx === 'father' || /guardian|sponsor|监护/i.test(comboCb)
            ? 'sponsorGenderCheckText'
            : 'genderCheckText';
          suggestedSlots.push({
            id: `slot_${locator}`,
            page: 1,
            xPct: 0,
            yPct: 0,
            wPct: 0,
            hPct: 0,
            docxLocator: locator,
            docxReplaceMode: 'checkbox',
            detectedLabel: prevCellText.replace(/[:：\n]+/g, ' ').trim() || cbKey,
            mappedFieldKey: cbKey,
            highlightSource: hasHighlight ? 'word_highlight' : 'ai_detected',
          });
        } else if (isEnglishScoreRow && !hasNestedStructures) {
          suggestedSlots.push({
            id: `slot_${locator}`,
            page: 1,
            xPct: 0,
            yPct: 0,
            wPct: 0,
            hPct: 0,
            docxLocator: locator,
            docxTargetText: text.trim() || undefined,
            docxReplaceMode: 'auto',
            detectedLabel: 'English Proficiency Score',
            mappedFieldKey: 'englishScore',
            highlightSource: hasHighlight ? 'word_highlight' : 'ai_detected',
          });
        } else if (isRowSplitTodayUnit) {
          const tTrim = text.trim();
          const unitKey = /^年/i.test(tTrim)
            ? 'todayYear'
            : /^月/i.test(tTrim)
            ? 'todayMonth'
            : 'todayDay';
          const unitLbl =
            unitKey === 'todayYear' ? 'Year' : unitKey === 'todayMonth' ? 'Month' : 'Day';
          if (directParagraphs.length >= 2) {
            const valPara = directParagraphs[1];
            suggestedSlots.push({
              id: `slot_${locator}:p:${valPara.pIdx}`,
              page: 1,
              xPct: 0,
              yPct: 0,
              wPct: 0,
              hPct: 0,
              docxLocator: `${locator}:p:${valPara.pIdx}`,
              docxTargetText: valPara.text || undefined,
              docxReplaceMode: 'auto',
              detectedLabel: `Today Date - ${unitLbl}`,
              mappedFieldKey: unitKey,
              highlightSource: valPara.hasHighlight || hasHighlight ? 'word_highlight' : 'ai_detected',
            });
          } else {
            suggestedSlots.push({
              id: `slot_${locator}`,
              page: 1,
              xPct: 0,
              yPct: 0,
              wPct: 0,
              hPct: 0,
              docxLocator: locator,
              docxLabelPrefix: tTrim.slice(0, 2),
              docxReplaceMode: 'replace_after_label',
              detectedLabel: `Today Date - ${unitLbl}`,
              mappedFieldKey: unitKey,
              highlightSource: hasHighlight ? 'word_highlight' : 'ai_detected',
            });
          }
        } else if (hasHighlight && directParagraphs.length >= 2) {
          let cellSecCtx = cellEffectiveCtx;
          for (const pItem of directParagraphs) {
            cellSecCtx = isBirthplaceCell ? 'birthplace' : advanceDocxSectionContext(pItem.text, cellSecCtx);
            const pLoc = `${locator}:p:${pItem.pIdx}`;
            if (pItem.hasPortraitPhoto && (rIdx <= 4 || cellSecCtx === 'basic')) {
              hasAnyPhotoSlot = true;
              suggestedSlots.push({
                id: `slot_${pLoc}_photo`,
                page: 1,
                xPct: 0,
                yPct: 0,
                wPct: 0,
                hPct: 0,
                docxLocator: pLoc,
                docxReplaceMode: 'photo',
                detectedLabel: 'Applicant Photo (照片)',
                mappedFieldKey: 'studentPhoto',
                highlightSource: 'ai_detected',
              });
            }
            if (pItem.hasHighlight) {
              const pHlRuns = extractHighlightedGroups(pItem.xml);
              if (pHlRuns.length >= 2) {
                pHlRuns.forEach((grp, hlIdx) => {
                  const hlLoc = `${pLoc}:hl:${hlIdx}`;
                  const immLbl = grp.contextBefore || '';
                  let mappedKey = resolveContextualFieldKey(
                    immLbl,
                    cellSecCtx,
                    grp.contextAfter,
                    { rowRole, dataRowIdx: currentDataRowIdx }
                  );
                  if (mappedKey === 'custom' && grp.fullBefore) {
                    mappedKey = resolveContextualFieldKey(
                      grp.fullBefore,
                      cellSecCtx,
                      grp.contextAfter,
                      { rowRole, dataRowIdx: currentDataRowIdx }
                    );
                  }
                  if (mappedKey === 'custom') {
                    mappedKey = resolveCellOrParaKey(immLbl || grp.text, grp.contextAfter);
                  }
                  if (!mappedKey.startsWith('checkbox') && mappedKey !== 'genderCheckText') {
                    suggestedSlots.push({
                      id: `slot_${hlLoc}`,
                      page: 1,
                      xPct: 0,
                      yPct: 0,
                      wPct: 0,
                      hPct: 0,
                      docxLocator: hlLoc,
                      docxTargetText: grp.text || undefined,
                      docxReplaceMode: 'auto',
                      detectedLabel: grp.contextBefore || alignedColHeader || prevCellText || pItem.text.slice(0, 48),
                      mappedFieldKey: mappedKey,
                      highlightSource: 'word_highlight',
                    });
                  }
                });
              } else if (pHlRuns.length === 1) {
                const sg = pHlRuns[0];
                const paraCleanLbl = pItem.text.replace(/_{2,}/g, '').replace(/[:：]\s*$/, '').trim();
                const label =
                  sg.contextBefore ||
                  (paraCleanLbl !== sg.text ? paraCleanLbl : '') ||
                  alignedColHeader ||
                  prevCellText ||
                  aboveCellText;
                let mappedKey = resolveContextualFieldKey(
                  sg.contextBefore || (paraCleanLbl !== sg.text ? paraCleanLbl : ''),
                  cellSecCtx,
                  `${sg.contextAfter} ${sg.text}`.trim(),
                  { rowRole, dataRowIdx: currentDataRowIdx }
                );
                if (mappedKey === 'custom' && sg.fullBefore) {
                  mappedKey = resolveContextualFieldKey(
                    sg.fullBefore,
                    cellSecCtx,
                    `${sg.contextAfter} ${sg.text}`.trim(),
                    { rowRole, dataRowIdx: currentDataRowIdx }
                  );
                }
                if (mappedKey === 'custom') {
                  mappedKey = resolveCellOrParaKey(
                    sg.contextBefore || label,
                    `${sg.contextAfter} ${sg.text}`.trim()
                  );
                }
                if (!mappedKey.startsWith('checkbox') && mappedKey !== 'genderCheckText') {
                  suggestedSlots.push({
                    id: `slot_${pLoc}`,
                    page: 1,
                    xPct: 0,
                    yPct: 0,
                    wPct: 0,
                    hPct: 0,
                    docxLocator: pLoc,
                    docxTargetText: sg.text || undefined,
                    docxReplaceMode: 'auto',
                    detectedLabel: label,
                    mappedFieldKey: mappedKey,
                    highlightSource: 'word_highlight',
                  });
                }
              }
            } else if (
              !(cellSecCtx === 'permanent_address' && isAgencyFixedPermanentBlock) &&
              !(cellSecCtx === 'referee' && /malishaedu|\+8618613114366|mmarufbd@/i.test(pItem.text))
            ) {
              const inlineSlots = extractInlineSlotsFromParagraphXml(pItem.xml, pLoc, cellSecCtx, alignedColHeader || prevCellText);
              suggestedSlots.push(...inlineSlots);
            }
          }
        } else if (
          hasHighlight &&
          !(hasCheckboxXml && !/[A-Za-z0-9]/.test(text.replace(/[☐□☑☒✔✓■MaleFemaleYesNoSingleMarried]/gi, '')))
        ) {
          const hlRuns = extractHighlightedGroups(directTcXml);
          if (hlRuns.length >= 2) {
            hlRuns.forEach((grp, hlIdx) => {
              const hlLoc = `${locator}:hl:${hlIdx}`;
              const label =
                grp.contextBefore || alignedColHeader || prevCellText || aboveCellText || `Highlighted #${hlIdx + 1}`;
              let mappedKey = resolveContextualFieldKey(
                grp.contextBefore || '',
                cellEffectiveCtx,
                grp.contextAfter,
                { rowRole, dataRowIdx: currentDataRowIdx }
              );
              if (mappedKey === 'custom' && grp.fullBefore) {
                mappedKey = resolveContextualFieldKey(
                  grp.fullBefore,
                  cellEffectiveCtx,
                  grp.contextAfter,
                  { rowRole, dataRowIdx: currentDataRowIdx }
                );
              }
              if (mappedKey === 'custom') {
                const topicHead = text.split(/[:：]/)[0]?.trim() || '';
                mappedKey = resolveCellOrParaKey(
                  (grp.fullBefore || `${topicHead} ${grp.contextBefore || ''}`).trim() || label,
                  grp.contextAfter
                );
              }
              if (!mappedKey.startsWith('checkbox') && mappedKey !== 'genderCheckText') {
                suggestedSlots.push({
                  id: `slot_${hlLoc}`,
                  page: 1,
                  xPct: 0,
                  yPct: 0,
                  wPct: 0,
                  hPct: 0,
                  docxLocator: hlLoc,
                  docxTargetText: grp.text || undefined,
                  docxReplaceMode: 'auto',
                  detectedLabel: label,
                  mappedFieldKey: mappedKey,
                  highlightSource: 'word_highlight',
                });
              }
            });
          } else if (hlRuns.length === 1) {
            const singleGrp = hlRuns[0];
            const label =
              singleGrp.contextBefore ||
              alignedColHeader ||
              prevCellText ||
              text.replace(/_{2,}/g, '').replace(/[:：]\s*$/, '').trim() ||
              aboveCellText ||
              `Table Row ${rIdx + 1} Col ${cIdx + 1}`;
            const specificInlineLabel =
              singleGrp.contextBefore &&
              !/^(?:from|to|自|至|y|m|d|no\.?)$/i.test(singleGrp.contextBefore.trim())
                ? singleGrp.contextBefore
                : '';
            const mappedKey = resolveCellOrParaKey(
              specificInlineLabel || (isColumnarDataRow ? alignedColHeader : ''),
              singleGrp.contextAfter || singleGrp.text
            );
            if (!mappedKey.startsWith('checkbox') && mappedKey !== 'genderCheckText') {
              suggestedSlots.push({
                id: `slot_${locator}`,
                page: 1,
                xPct: 0,
                yPct: 0,
                wPct: 0,
                hPct: 0,
                docxLocator: locator,
                docxTargetText: singleGrp.text || undefined,
                docxReplaceMode: 'auto',
                detectedLabel: label,
                mappedFieldKey: mappedKey,
                highlightSource: 'word_highlight',
              });
            }
          }
        } else if (
          !hasNestedStructures &&
          isEmpty &&
          !hasEmbeddedImage &&
          isColumnarDataRow &&
          alignedColHeader
        ) {
          const mappedKey = resolveContextualFieldKey(alignedColHeader, tblSectionCtx, '', {
            rowRole,
            dataRowIdx: currentDataRowIdx,
          });
          if (mappedKey !== 'custom' && mappedKey !== 'clearMask') {
            suggestedSlots.push({
              id: `slot_${locator}`,
              page: 1,
              xPct: 0,
              yPct: 0,
              wPct: 0,
              hPct: 0,
              docxLocator: locator,
              docxReplaceMode: 'auto',
              detectedLabel: alignedColHeader,
              mappedFieldKey: mappedKey,
              highlightSource: 'ai_detected',
            });
          }
        } else if (
          !hasNestedStructures &&
          isEmpty &&
          !hasEmbeddedImage &&
          prevCellText.length >= 2 &&
          !/[:：]\s*\S+/.test(prevCellText)
        ) {
          const mappedKey = resolveContextualFieldKey(prevCellText, tblSectionCtx);
          if (mappedKey !== 'custom') {
            suggestedSlots.push({
              id: `slot_${locator}`,
              page: 1,
              xPct: 0,
              yPct: 0,
              wPct: 0,
              hPct: 0,
              docxLocator: locator,
              docxReplaceMode: 'auto',
              detectedLabel: prevCellText.replace(/[:：]\s*$/, '').trim(),
              mappedFieldKey: mappedKey,
              highlightSource: 'ai_detected',
            });
          }
        } else if (!hasNestedStructures || directParagraphs.some((p) => p.hasPortraitPhoto)) {
          const nextMeta = cIdx + 1 < cellMeta.length ? cellMeta[cIdx + 1] : null;
          const nextIsRightMergedPhoto =
            Boolean(nextMeta) &&
            rIdx <= 4 &&
            cIdx + 1 === cellMeta.length - 1 &&
            nextMeta!.text.length === 0 &&
            (nextMeta!.isVMergeRestart || nextMeta!.isVMergeContinue);
          const nextIsValueOrSplitDateCell =
            Boolean(nextMeta) &&
            !nextIsRightMergedPhoto &&
            (nextMeta!.text.length === 0 ||
              /(?:年.*月|月.*日|日.*年|month.*day.*year|year.*month.*day)/i.test(nextMeta!.text));
          const cellIsPureLabelForNextCell =
            nextIsValueOrSplitDateCell &&
            !markedText.includes('[___]') &&
            !/_{2,}/.test(text) &&
            !hasHighlight &&
            /[:：]\s*$/.test(text);

          if (!cellIsPureLabelForNextCell) {
            let cellSecCtx = cellEffectiveCtx;
            const useParaSubLoc = directParagraphs.length >= 2;
            for (const pItem of directParagraphs) {
              cellSecCtx = isBirthplaceCell ? 'birthplace' : advanceDocxSectionContext(pItem.text, cellSecCtx);
              const pLoc = useParaSubLoc ? `${locator}:p:${pItem.pIdx}` : locator;
              if (pItem.hasPortraitPhoto && (rIdx <= 4 || cellSecCtx === 'basic')) {
                hasAnyPhotoSlot = true;
                suggestedSlots.push({
                  id: `slot_${pLoc}_photo`,
                  page: 1,
                  xPct: 0,
                  yPct: 0,
                  wPct: 0,
                  hPct: 0,
                  docxLocator: pLoc,
                  docxReplaceMode: 'photo',
                  detectedLabel: 'Applicant Photo (照片)',
                  mappedFieldKey: 'studentPhoto',
                  highlightSource: 'ai_detected',
                });
              }
              if (
                !hasNestedStructures &&
                !(cellSecCtx === 'permanent_address' && isAgencyFixedPermanentBlock) &&
                !(cellSecCtx === 'referee' && /malishaedu|\+8618613114366|mmarufbd@/i.test(pItem.text))
              ) {
                const inlineSlots = extractInlineSlotsFromParagraphXml(pItem.xml, pLoc, cellSecCtx, alignedColHeader || prevCellText);
                suggestedSlots.push(...inlineSlots);
              }
            }
            // If non-empty unhighlighted cell in an active columnar data row (e.g. Father/Mother/Education/WorkExp/Emergency sample text) wasn't captured inline, map it via alignedColHeader!
            // Keep unhighlighted non-empty referee rows (fixed agency referee blocks) untouched.
            const alreadyCaptured = suggestedSlots.some(
              (s) => s.docxLocator === locator || (s.docxLocator || '').startsWith(`${locator}:`)
            );
            if (
              !alreadyCaptured &&
              isColumnarDataRow &&
              alignedColHeader &&
              text.trim() &&
              tblSectionCtx !== 'referee'
            ) {
              const colKey = resolveContextualFieldKey(alignedColHeader, tblSectionCtx, '', {
                rowRole,
                dataRowIdx: currentDataRowIdx,
              });
              if (colKey !== 'custom') {
                suggestedSlots.push({
                  id: `slot_${locator}`,
                  page: 1,
                  xPct: 0,
                  yPct: 0,
                  wPct: 0,
                  hPct: 0,
                  docxLocator: locator,
                  docxTargetText: text.trim(),
                  docxReplaceMode: 'auto',
                  detectedLabel: alignedColHeader,
                  mappedFieldKey: colKey,
                  highlightSource: 'ai_detected',
                });
              }
            }
          }
        }

        // Recurse into nested tables & textboxes inside this cell
        let ntIdx = 0;
        let tbIdx = 0;
        for (const nested of nestedNodes) {
          if (nested.tag === 'w:tbl') {
            scanTable(nested.xml, `${locator}:nt:${ntIdx++}`);
          } else if (nested.tag === 'w:txbxContent') {
            const tbGt = findOpenTagEnd(nested.xml, 0);
            const tbEnd = nested.xml.lastIndexOf('</w:txbxContent>');
            if (tbGt >= 0 && tbEnd > tbGt) {
              scanContainer(nested.xml.slice(tbGt + 1, tbEnd), `${locator}:tb:${tbIdx++}`, {
                p: 0,
                t: 0,
              });
            }
          }
        }
      }

      if (isColumnarDataRow) {
        sectionDataRowIdx++;
      }

      tableRows.push(rowPreview);
      const rowSummary = rowPreview
        .map((c, cIndex) => {
          const m = cellMeta[cIndex];
          const tcXmlForMeta = m?.tcXml || '';
          const { maskedXml: directMeta } = maskXmlSubtrees(
            tcXmlForMeta,
            ['w:tbl', 'w:txbxContent'],
            Math.max(0, findOpenTagEnd(tcXmlForMeta, 0) + 1)
          );
          const hasImg = /<w:drawing\b|<w:pict\b|<v:imagedata\b/i.test(directMeta);
          const hasCb = hasDocxCheckboxMarkup(directMeta);
          const pNodes = extractDirectNodesByTags(directMeta, ['w:p'])
            .map((pNode, pIdx) => ({ pIdx, text: extractTextWithBlankMarkersFromXmlFragment(pNode.xml) }))
            .filter((p) => p.text.length > 0);
          const paraNote =
            pNodes.length >= 2
              ? ` {${pNodes.map((p) => `p:${p.pIdx}="${p.text}"`).join('; ')}}`
              : '';
          const colHdr = m ? getAlignedColHeader(m.gridStart, m.gridEnd) : '';
          const colHdrNote = colHdr ? `[colHeader="${colHdr}"]` : '';
          const tags = [
            c.hasWordHighlight ? '(HIGHLIGHTED)' : '',
            hasImg ? '(HAS_EMBEDDED_PHOTO)' : '',
            m?.isVMergeRestart && !m.text && cIndex === cellMeta.length - 1 ? '(PHOTO_BOX_VMERGE)' : '',
            m?.isVMergeContinue && !m.text ? '(VMERGE_CONT)' : '',
            hasCb ? '(CHECKBOX)' : '',
          ]
            .filter(Boolean)
            .join('');
          return `[${c.locator}]${colHdrNote} "${c.text || '<EMPTY>'}"${tags}${paraNote}`;
        })
        .join(' | ');
      textLines.push(rowSummary);
    }

    blocks.push({ kind: 'table', rows: tableRows });
  };

  const scanContainer = (
    containerXml: string,
    locPrefix: string,
    counters: { p: number; t: number }
  ): void => {
    const nodes = extractDirectNodesByTags(containerXml, ['w:p', 'w:tbl', 'w:sdt']);
    for (const node of nodes) {
      if (node.tag === 'w:sdt') {
        const sdtContents = extractDirectNodesByTags(
          node.xml,
          ['w:sdtContent'],
          Math.max(0, findOpenTagEnd(node.xml, 0) + 1)
        );
        for (const sc of sdtContents) {
          const scGt = findOpenTagEnd(sc.xml, 0);
          const scEnd = sc.xml.lastIndexOf('</w:sdtContent>');
          if (scGt >= 0 && scEnd > scGt) {
            scanContainer(sc.xml.slice(scGt + 1, scEnd), locPrefix, counters);
          }
        }
        continue;
      }

      if (node.tag === 'w:p') {
        const pIdx = counters.p++;
        const locator = locPrefix ? `${locPrefix}:p:${pIdx}` : `p:${pIdx}`;
        const pGt = findOpenTagEnd(node.xml, 0);
        const pStartOffset = pGt >= 0 ? pGt + 1 : 0;
        const { maskedXml: directPXml } = maskXmlSubtrees(
          node.xml,
          ['w:txbxContent'],
          pStartOffset
        );
        const text = extractTextFromXmlFragment(directPXml);
        const markedText = extractTextWithBlankMarkersFromXmlFragment(directPXml);
        const hasHighlight = hasHighlightedRunInXml(directPXml);
        const hasBlank = hasBlankUnderscoreOrBracket(text) || markedText.includes('[___]');
        const hasCb = hasDocxCheckboxMarkup(directPXml);
        const hasFloatingPhotoFrame = !locPrefix && pIdx <= 12 && isPortraitOrPhotoFrameXml(directPXml);

        if (text) {
          docSectionCtx = advanceDocxSectionContext(text, docSectionCtx);
        }

        if (hasFloatingPhotoFrame) {
          const hasBlip = /<a:blip\b|<v:imagedata\b/i.test(directPXml);
          if (!floatingPhotoCandidate || (!floatingPhotoCandidate.hasBlip && hasBlip)) {
            floatingPhotoCandidate = { locator, hasBlip };
          }
        }

        if (text || hasHighlight || hasCb || hasFloatingPhotoFrame) {
          blocks.push({
            kind: 'paragraph',
            locator,
            text: markedText || text,
            hasWordHighlight: hasHighlight,
            hasBlankPattern: hasBlank,
          });
          textLines.push(
            `[${locator}] ${markedText || text}${hasHighlight ? ' [WORD_HIGHLIGHT]' : ''}${hasCb ? ' [CHECKBOX]' : ''}${hasFloatingPhotoFrame ? ' [FLOATING_PHOTO_FRAME]' : ''}`
          );
        }

        if (hasHighlight) {
          const hlRuns = extractHighlightedGroups(directPXml);
          const emittedKeysInPara = new Set<string>();
          if (hlRuns.length >= 2) {
            hlRuns.forEach((grp, hlIdx) => {
              const hlLoc = `${locator}:hl:${hlIdx}`;
              const label = grp.contextBefore || text.slice(0, 60) || `Highlighted #${hlIdx + 1}`;
              let mappedKey = resolveContextualFieldKey(
                `${grp.contextBefore} ${grp.text}`.trim(),
                docSectionCtx,
                grp.contextAfter
              );
              if (mappedKey === 'custom' && grp.fullBefore) {
                mappedKey = resolveContextualFieldKey(
                  `${grp.fullBefore} ${grp.text}`.trim(),
                  docSectionCtx,
                  grp.contextAfter
                );
              }
              if (mappedKey === 'custom') {
                const topicHead = text.split(/[:：]/)[0]?.trim() || '';
                if (topicHead && topicHead !== text.trim()) {
                  mappedKey = resolveContextualFieldKey(
                    `${topicHead} ${label} ${grp.text}`,
                    docSectionCtx,
                    grp.contextAfter
                  );
                }
              }
              if (!mappedKey.startsWith('checkbox') && mappedKey !== 'genderCheckText') {
                emittedKeysInPara.add(mappedKey);
                suggestedSlots.push({
                  id: `slot_${hlLoc}`,
                  page: 1,
                  xPct: 0,
                  yPct: 0,
                  wPct: 0,
                  hPct: 0,
                  docxLocator: hlLoc,
                  docxTargetText: grp.text || undefined,
                  docxReplaceMode: 'auto',
                  detectedLabel: label,
                  mappedFieldKey: mappedKey,
                  highlightSource: 'word_highlight',
                });
              }
            });
          } else if (hlRuns.length === 1) {
            const singleGrp = hlRuns[0];
            let mappedKey = resolveContextualFieldKey(
              singleGrp.contextBefore || text,
              docSectionCtx,
              singleGrp.contextAfter || singleGrp.text
            );
            if (mappedKey === 'custom' && singleGrp.fullBefore) {
              mappedKey = resolveContextualFieldKey(
                `${singleGrp.fullBefore} ${singleGrp.text}`.trim(),
                docSectionCtx,
                singleGrp.contextAfter || singleGrp.text
              );
            }
            if (!mappedKey.startsWith('checkbox') && mappedKey !== 'genderCheckText') {
              emittedKeysInPara.add(mappedKey);
              suggestedSlots.push({
                id: `slot_${locator}`,
                page: 1,
                xPct: 0,
                yPct: 0,
                wPct: 0,
                hPct: 0,
                docxLocator: locator,
                docxTargetText: singleGrp.text || undefined,
                docxReplaceMode: 'auto',
                detectedLabel:
                  singleGrp.contextBefore ||
                  text.replace(/_{2,}/g, '').replace(/[:：]\s*$/, '').trim() ||
                  'Highlighted Field',
                mappedFieldKey: mappedKey,
                highlightSource: 'word_highlight',
              });
            }
          }

          // Catch mixed narrative lines where a field after "Label:" is underlined but accidentally left unhighlighted (e.g. "Nationality: YEMENI)" inside a highlighted paragraph)
          const rNodes = extractDirectNodesByTags(directPXml, ['w:r']);
          let cumBeforeRun = '';
          for (let rIdx = 0; rIdx < rNodes.length; rIdx++) {
            const rXml = rNodes[rIdx].xml;
            const rTxt = extractTextFromXmlFragment(rXml);
            if (hasRunUnderline(rXml) && !hasWordHighlightMarker(rXml)) {
              const tailLabelM = cumBeforeRun.match(/([^\n\r,，(（;；]{2,40}[:：])\s*$/);
              if (tailLabelM) {
                const rawPref = tailLabelM[1].trim();
                const supKey = resolveContextualFieldKey(rawPref, docSectionCtx);
                if (
                  !emittedKeysInPara.has(supKey) &&
                  ['nationality', 'passportNumber', 'fatherIdOrPassport', 'fatherName', 'fullName'].includes(supKey)
                ) {
                  let uText = rTxt;
                  let lookIdx = rIdx + 1;
                  while (
                    lookIdx < rNodes.length &&
                    hasRunUnderline(rNodes[lookIdx].xml) &&
                    !hasWordHighlightMarker(rNodes[lookIdx].xml)
                  ) {
                    uText += extractTextFromXmlFragment(rNodes[lookIdx].xml);
                    lookIdx++;
                  }
                  const trimmedU = uText.trim();
                  if (trimmedU && !/^[_\s\u00A0]+$/.test(trimmedU)) {
                    emittedKeysInPara.add(supKey);
                    suggestedSlots.push({
                      id: `slot_${locator}_sup_${rIdx}`,
                      page: 1,
                      xPct: 0,
                      yPct: 0,
                      wPct: 0,
                      hPct: 0,
                      docxLocator: locator,
                      docxLabelPrefix: rawPref,
                      docxTargetText: trimmedU,
                      docxReplaceMode: 'replace_after_label',
                      detectedLabel: rawPref.replace(/[:：]\s*$/, '').trim(),
                      mappedFieldKey: supKey,
                      highlightSource: 'ai_detected',
                    });
                  } else if (rTxt.length >= 2 || /<w:tab\b/i.test(rXml)) {
                    emittedKeysInPara.add(supKey);
                    suggestedSlots.push({
                      id: `slot_${locator}_sup_${rIdx}`,
                      page: 1,
                      xPct: 0,
                      yPct: 0,
                      wPct: 0,
                      hPct: 0,
                      docxLocator: locator,
                      docxLabelPrefix: rawPref,
                      docxTargetText: '__UNDERLINE_BLANK__#1',
                      docxReplaceMode: 'replace_sample',
                      detectedLabel: rawPref.replace(/[:：]\s*$/, '').trim(),
                      mappedFieldKey: supKey,
                      highlightSource: 'ai_detected',
                    });
                  }
                }
              }
            }
            cumBeforeRun += rTxt;
          }
        } else {
          const inlineSlots = extractInlineSlotsFromParagraphXml(directPXml, locator, docSectionCtx);
          suggestedSlots.push(...inlineSlots);
        }

        // Recurse into any <w:txbxContent> text boxes embedded inside this paragraph
        const tbNodes = extractDirectNodesByTags(node.xml, ['w:txbxContent'], pStartOffset);
        tbNodes.forEach((tb, tbIdx) => {
          const tbGt = findOpenTagEnd(tb.xml, 0);
          const tbEnd = tb.xml.lastIndexOf('</w:txbxContent>');
          if (tbGt >= 0 && tbEnd > tbGt) {
            scanContainer(tb.xml.slice(tbGt + 1, tbEnd), `${locator}:tb:${tbIdx}`, {
              p: 0,
              t: 0,
            });
          }
        });
      } else if (node.tag === 'w:tbl') {
        const tIdx = counters.t++;
        const tblPrefix = locPrefix ? `${locPrefix}:t:${tIdx}` : `t:${tIdx}`;
        scanTable(node.xml, tblPrefix);
      }
    }
  };

  scanContainer(bodyXml, '', { p: 0, t: 0 });

  const fp = floatingPhotoCandidate as { locator: string; hasBlip: boolean } | null;
  if (!hasAnyPhotoSlot && fp) {
    suggestedSlots.push({
      id: `slot_${fp.locator}_photo`,
      page: 1,
      xPct: 0,
      yPct: 0,
      wPct: 0,
      hPct: 0,
      docxLocator: fp.locator,
      docxReplaceMode: 'photo',
      detectedLabel: 'Applicant Photo (照片)',
      mappedFieldKey: 'studentPhoto',
      highlightSource: 'ai_detected',
    });
  }

  // Also scan header/footer XML parts if highlights or blank patterns exist there
  const headerFooterPaths = getHeaderFooterPathsFromZip(zip);
  for (const partPath of headerFooterPaths) {
    const partFile = zip.file(partPath);
    if (!partFile) continue;
    const partXml = await partFile.async('string');
    const slice = extractXmlContainerSlice(partXml, /<w:(?:hdr|ftr)\b[^>]*>([\s\S]*?)<\/w:(?:hdr|ftr)>/);
    const partInner = slice ? slice.inner : partXml;
    if (!hasHighlightedRunInXml(partInner) && !/_{3,}/.test(extractTextFromXmlFragment(partInner))) {
      continue;
    }
    const baseName = path.posix.basename(partPath);
    scanContainer(partInner, baseName, { p: 0, t: 0 });
  }

  // Enforce Rule #5: keep Gender / Marital / English Proficiency option-group checkboxes; drop arbitrary unrequested checkboxes
  const filteredSlots = suggestedSlots.filter((s) => {
    const isManagedOptionCb =
      s.mappedFieldKey === 'genderCheckText' ||
      s.mappedFieldKey === 'sponsorGenderCheckText' ||
      s.mappedFieldKey === 'maritalCheckText' ||
      s.mappedFieldKey === 'englishCheckText';
    if (isManagedOptionCb) return true;
    return !s.mappedFieldKey.startsWith('checkbox');
  });

  return {
    blocks,
    suggestedSlots: filteredSlots,
    plainTextSummary: textLines.join('\n').slice(0, 28000),
  };
}

function extractHighlightedGroups(xml: string): Array<{
  index: number;
  text: string;
  contextBefore: string;
  contextAfter: string;
  fullBefore: string;
}> {
  const { maskedXml } = maskXmlSubtrees(xml, ['w:tbl', 'w:txbxContent']);
  const groups: Array<{
    index: number;
    text: string;
    contextBefore: string;
    contextAfter: string;
    fullBefore: string;
  }> = [];
  const runRegex = /<w:r\b[\s\S]*?<\/w:r>/g;
  let m: RegExpExecArray | null;
  let runningText = '';
  let cumulativeText = '';
  let inGroup = false;
  let currentGroupText = '';
  let currentBefore = '';
  let currentFullBefore = '';
  let prevRunEnd = 0;
  let pendingAfterIdx = -1;

  while ((m = runRegex.exec(maskedXml)) !== null) {
    const between = maskedXml.slice(prevRunEnd, m.index);
    prevRunEnd = m.index + m[0].length;
    if (/<\/w:p>/.test(between)) {
      if (inGroup) {
        groups.push({
          index: groups.length,
          text: currentGroupText.trim(),
          contextBefore: currentBefore,
          contextAfter: '',
          fullBefore: currentFullBefore,
        });
        inGroup = false;
        currentGroupText = '';
      }
      pendingAfterIdx = -1;
      runningText = '';
      cumulativeText = '';
    }

    const runXml = m[0];
    const runRawTxt = (() => {
      const withBreaks = runXml.replace(/<w:br\b[^>]*\/>/g, ' ').replace(/<w:tab\b[^>]*\/>/g, ' ');
      let out = '';
      const tRe = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g;
      let tm: RegExpExecArray | null;
      while ((tm = tRe.exec(withBreaks)) !== null) {
        out += decodeXmlEntities(tm[1]);
      }
      return out;
    })();
    const runTxt = runRawTxt.trim();
    const isHl = hasWordHighlightMarker(runXml);
    if (isHl) {
      pendingAfterIdx = -1;
      if (!inGroup) {
        inGroup = true;
        currentBefore = runningText.replace(/[:：]\s*$/, '').trim().slice(-64);
        currentFullBefore = cumulativeText.replace(/\s+/g, ' ').trim().slice(-220);
        currentGroupText = runRawTxt;
      } else {
        currentGroupText += runRawTxt;
      }
      cumulativeText += runRawTxt;
    } else {
      if (inGroup) {
        groups.push({
          index: groups.length,
          text: currentGroupText.trim(),
          contextBefore: currentBefore,
          contextAfter: runTxt.slice(0, 24),
          fullBefore: currentFullBefore,
        });
        pendingAfterIdx = runTxt ? -1 : groups.length - 1;
        inGroup = false;
        currentGroupText = '';
        runningText = '';
      } else if (pendingAfterIdx >= 0 && runTxt) {
        groups[pendingAfterIdx].contextAfter = runTxt.slice(0, 24);
        pendingAfterIdx = -1;
      }
      runningText += runRawTxt;
      cumulativeText += runRawTxt;
    }
  }
  if (inGroup) {
    groups.push({
      index: groups.length,
      text: currentGroupText.trim(),
      contextBefore: currentBefore,
      contextAfter: '',
      fullBefore: currentFullBefore,
    });
  }
  return groups;
}

export function heuristicFieldMap(rawLabel: string, contextAfter = ''): string {
  // Strip leading checkbox options (e.g. "婚姻状况 Marital status □Married ☑Single 宗教信仰Religion ISLAM")
  // so an earlier unchecked/checked box never shadows the trailing non-checkbox field label.
  const strippedLeadingCb = rawLabel
    .replace(
      /^.*?(?:(?:性别|gender|婚姻状况|marital\s*status|身份|status)\s*[:：]?\s*)?(?:[☐□☑☒✔✓■]\s*[A-Za-z\u4e00-\u9fa50-9/()（）.-]{1,24}\s*)+(?=(?:宗教|religion|国籍|nationality|护照|passport|电话|tel|phone|email|地址|address|出生|birth|姓名|name|职业|occup|学校|inst|diploma|所获证书|在校时间|duration))/i,
      ''
    )
    .trim();
  const s = (strippedLeadingCb || rawLabel).toLowerCase();
  const after = (contextAfter || '').trim().toLowerCase();
  const afterUnit = /^(?:年|year\b|\/?\s*y(?:\b|\/|$))/.test(after)
    ? 'year'
    : /^(?:月|month\b|\/?\s*m(?:\b|\/|$))/.test(after)
    ? 'month'
    : /^(?:日|day\b|\/?\s*d(?:\b|\/|$))/.test(after)
    ? 'day'
    : '';

  if (/photo|picture|portrait|照片/.test(s)) return 'studentPhoto';
  if (/years?\s*old/.test(after) || /student.*age|applicant.*age/.test(s)) {
    return 'studentAge';
  }
  if (/^(?:months?\s*\/\s*years?|months?|years?)(?:\b|$)(?!\s*old\b)/.test(after)) {
    return 'chineseStudyDuration';
  }
  if (/^(?:city|城市)(?:\b|[,，\s]|$)/.test(after)) {
    if (/studied/i.test(s)) return 'chineseStudyCity';
    if (/embassy|consulate|签证|使领馆/i.test(s)) return 'addressCity';
    return 'birthCity';
  }
  if (/^(?:country|国家)(?:\b|[,，\s]|$)/.test(after)) {
    if (/studied/i.test(s)) return 'chineseStudyCountry';
    if (/embassy|consulate|签证|使领馆/i.test(s)) return 'country';
    return 'birthCountry';
  }
  if (/当前学习\/?工作单位|current\s*institution|enrolled\s*\/?\s*employed|present\s*(?:school|institution|work\s*unit)/.test(s)) {
    return 'currentInstitution';
  }

  // Beihang Form #5 (Recommendation for Admission)
  if (
    /pleased\s+to\s+recommend|firmly\s+believe\s+that|we\s+trust\s+that/.test(s) ||
    /has\s+consistently\s+demonstrated|dedication\s+to\s+learning|will\s+excel/.test(`${s} ${after}`)
  ) {
    return 'fullName';
  }
  if (/^,?\s*student\s+of\b/.test(after)) {
    return 'genderTitleCase';
  }
  if (/student\s+of\b/.test(s) && /^[\s,]*passport/i.test(after)) {
    return 'countryTitleCase';
  }

  // Anchored English slash study-date range ("study at ... from YYYY / MM / DD to YYYY / MM / DD")
  const anchoredStudySlashMatch = s.match(
    /(?:study\s+at\b|university\b|study\s*(?:period|duration)\b)[\s\S]{0,80}(\bfrom\b(?:\s*(?:\[___\]|_{2,}|\d{1,4}|\/|\bto\b))*)$/i
  );
  if (anchoredStudySlashMatch) {
    const tail = anchoredStudySlashMatch[1];
    const kwMatches = Array.from(tail.matchAll(/\b(from|to)\b/gi));
    const lastKwMatch = kwMatches[kwMatches.length - 1];
    if (lastKwMatch && lastKwMatch.index !== undefined) {
      const isEnd = lastKwMatch[1].toLowerCase() === 'to';
      const afterLastKw = tail.slice(lastKwMatch.index + lastKwMatch[0].length);
      const slashCount = (afterLastKw.match(/\//g) || []).length;
      if (slashCount === 0) return isEnd ? 'studyEndYear' : 'studyStartYear';
      if (slashCount === 1) return isEnd ? 'studyEndMonth' : 'studyStartMonth';
      if (slashCount >= 2) return isEnd ? 'studyEndDay' : 'studyStartDay';
    }
  }

  // LNPU & Bilingual Guardian Authorization Letter rules
  if (
    /^[)\s,，]*(?:（\s*(?:家长|在华监护人|监护人)姓名|\(\s*(?:parent|guardian)[\u2019']?s\s*name)/i.test(
      after
    ) ||
    (!afterUnit &&
      /(?:本人正式授权|i\s+authorize)\s*(?:[a-z\s.'-]{0,40})?$/i.test(s) &&
      !/（\s*学生姓名|\(\s*student[\u2019']?s\s*name|我的子女|my\s+child/i.test(after))
  ) {
    return 'fatherName';
  }
  if (
    /^[)\s,，]*(?:（\s*学生姓名|\(\s*student[\u2019']?s\s*name)/i.test(after) ||
    (!afterUnit && /(?:我的子女|send\s+my\s+child)\s*(?:[a-z\s.'-]{0,40})?$/i.test(s))
  ) {
    return 'fullName';
  }

  // Beihang Form #4 Part 1 (Guardian's Guarantee Letter) & Form #1 (Financial Guarantor Declaration)
  if (/（国籍）|\(nationality\)/.test(after)) {
    return 'nationality';
  }
  if (/（姓名）|\(name\)/.test(after) || (/留学生\b/.test(s) && /在华事务监护人/.test(after))) {
    return 'fullName';
  }
  if (/guardian\s+for\s+the\b/.test(s)) {
    return 'fullName';
  }
  if (/mr\.?\s*\/?\s*miss\b/i.test(s) && !/applicant|student\s*name/.test(s)) {
    return 'fatherName';
  }
  if (/^[,，\s]*(?:do\s+hereby\s+declare|特此声明|郑重声明)/.test(after)) {
    return 'fatherName';
  }
  if (
    /as\s+the\s+sponsor\s+of|act\s+as\s+sponsor\s+for|担任.*?的?(?:经济)?担保人|作为申请人.*?的?担保人/.test(
      s
    ) ||
    (/作为/.test(s) && /的?(?:经济)?担保人/.test(after))
  ) {
    return 'fullName';
  }
  if (/(?:^|[.\s])i\s*,/i.test(s) && !/sponsor\s+(?:of|for)/.test(s)) {
    return 'fatherName';
  }

  if (
    !afterUnit &&
    /passport\s*(no|num|#)|护照号|身份证号\/护照号|身份证件类型及号码|type\s*(?:&|and)\s*no\.?\s*of\s*identity\s*document|identity\s*document/.test(
      s
    )
  ) {
    const lastParentIdx = Math.max(
      s.lastIndexOf('家长'),
      s.lastIndexOf('监护'),
      s.lastIndexOf('父亲'),
      s.lastIndexOf('parent'),
      s.lastIndexOf('guardian'),
      s.lastIndexOf('father'),
      s.lastIndexOf('sponsor')
    );
    const lastStudentIdx = Math.max(
      s.lastIndexOf('学生'),
      s.lastIndexOf('子女'),
      s.lastIndexOf('student'),
      s.lastIndexOf('child'),
      s.lastIndexOf('applicant')
    );
    if (lastParentIdx > lastStudentIdx && lastParentIdx >= 0) {
      return 'fatherIdOrPassport';
    }
    return 'passportNumber';
  }
  if (
    /(issue\s*date|签发日期|date\s*of\s*issue).*year/.test(s) ||
    (/(issue\s*date|签发日期|date\s*of\s*issue)/.test(s) && afterUnit === 'year')
  ) {
    return 'passportIssueYear';
  }
  if (
    /(issue\s*date|签发日期|date\s*of\s*issue).*month/.test(s) ||
    (/(issue\s*date|签发日期|date\s*of\s*issue)/.test(s) && afterUnit === 'month')
  ) {
    return 'passportIssueMonth';
  }
  if (
    /(issue\s*date|签发日期|date\s*of\s*issue).*day/.test(s) ||
    (/(issue\s*date|签发日期|date\s*of\s*issue)/.test(s) && afterUnit === 'day')
  ) {
    return 'passportIssueDay';
  }
  if (/issue\s*date|签发日期|date\s*of\s*issue/.test(s)) return 'passportIssueDate';
  if (
    /(expir|valid\s*(until|to)|有效期).*year|有效期.*年/.test(s) ||
    (/(expir|valid\s*(until|to)|有效期)/.test(s) && afterUnit === 'year')
  ) {
    return 'passportExpiryYear';
  }
  if (
    /(expir|valid\s*(until|to)|有效期).*month|有效期.*月/.test(s) ||
    (/(expir|valid\s*(until|to)|有效期)/.test(s) && afterUnit === 'month')
  ) {
    return 'passportExpiryMonth';
  }
  if (
    /(expir|valid\s*(until|to)|有效期).*day|有效期.*日/.test(s) ||
    (/(expir|valid\s*(until|to)|有效期)/.test(s) && afterUnit === 'day')
  ) {
    return 'passportExpiryDay';
  }
  if (/expir|valid\s*(until|to)|有效期/.test(s)) return 'passportExpiryDate';
  if (/given\s*name|first\s*name|\b名\b|名\s*\/\s*given/.test(s) && !/family\s*name|surname/.test(s.slice(-24))) {
    return 'givenName';
  }
  if (/surname|family\s*name|last\s*name|\b姓\b|姓\s*\/\s*surname/.test(s)) return 'surname';
  if (/given\s*name|first\s*name|\b名\b/.test(s)) return 'givenName';
  if (/sponsor.*relation|relationship.*to.*applicant|relation.*to.*student|与申请者的关系|与被监护人的关系|与学生关系|financial\s*support.*provided|support\s*will\s*be\s*provided\s*by/.test(s)) {
    return 'sponsorRelation';
  }
  if (/full\s*name\s*of\s*sponsor|sponsor.*name|经济担保人/.test(s)) return 'fatherName';
  if (/father.*name|父亲.*姓名/.test(s)) return 'fatherName';
  if (/father.*age|父亲.*年龄/.test(s)) return 'fatherAge';
  if (/father.*(occup|job|work)|sponsor.*occup|父亲.*职业/.test(s)) return 'fatherOccupation';
  if (/father.*(org|comp|unit|employer)|sponsor.*comp|父亲.*单位/.test(s)) return 'fatherOrganization';
  if (
    /father.*(dob|birth).*year|父亲.*出生.*年/.test(s) ||
    (/father.*(dob|birth)|父亲.*出生/.test(s) && afterUnit === 'year')
  ) {
    return 'fatherDobYear';
  }
  if (
    /father.*(dob|birth).*month|父亲.*出生.*月/.test(s) ||
    (/father.*(dob|birth)|父亲.*出生/.test(s) && afterUnit === 'month')
  ) {
    return 'fatherDobMonth';
  }
  if (
    /father.*(dob|birth).*day|父亲.*出生.*日/.test(s) ||
    (/father.*(dob|birth)|父亲.*出生/.test(s) && afterUnit === 'day')
  ) {
    return 'fatherDobDay';
  }
  if (/father.*(dob|birth)|父亲.*出生/.test(s)) return 'fatherDob';
  if (/father.*(phone|contact|tel|mobile)|父亲.*电话/.test(s)) return 'fatherPhone';
  if (/father.*(email|wechat|邮箱|微信)|父亲.*(邮箱|微信)/.test(s)) return 'fatherEmail';
  if (/father.*(address|地址|住址)|父亲.*(地址|住址)/.test(s)) return 'fatherAddress';
  if (/father.*(id|pass)|父亲.*(证件|护照)/.test(s)) return 'fatherIdOrPassport';
  if (/mother.*(relation|关系)|母亲.*关系/.test(s)) return 'motherRelation';
  if (/mother.*name|母亲.*姓名/.test(s)) return 'motherName';
  if (/mother.*age|母亲.*年龄/.test(s)) return 'motherAge';
  if (/mother.*(occup|job|work)|母亲.*职业/.test(s)) return 'motherOccupation';
  if (/mother.*(org|comp|unit|employer)|母亲.*单位/.test(s)) return 'motherOrganization';
  if (/mother.*(dob|birth)|母亲.*出生/.test(s)) return 'motherDob';
  if (/mother.*(phone|contact|tel|mobile)|母亲.*电话/.test(s)) return 'motherPhone';
  if (/mother.*(email|wechat|邮箱|微信)|母亲.*(邮箱|微信)/.test(s)) return 'motherEmail';
  if (/mother.*(address|地址|住址)|母亲.*(地址|住址)/.test(s)) return 'motherAddress';
  if (/mother.*(id|pass)|母亲.*(证件|护照)/.test(s)) return 'motherIdOrPassport';
  if (/emergency\s*contact|紧急联系人/.test(s)) {
    if (/relationship|relation|关系/.test(s)) return 'sponsorRelation';
    if (/tel|phone|mobile|电话/.test(s)) return 'fatherPhone';
    if (/email|wechat|邮箱|微信/.test(s)) return 'fatherEmail';
    if (/address|地址/.test(s)) return 'fatherAddress';
    return 'fatherName';
  }
  if (/最高学历|最后学历|highest\s*academic\s*degree|academic\s*degree\s*obtained/.test(s)) return 'seniorHighStatus';
  if (/applying.*major|anticipated\s*major|intended\s*major|major\s*applied|拟学专业|申请专业|来校学习专业|field\s*of\s*study\s*in\b|major\s*of\s*study|学习专业/.test(s)) {
    return 'targetMajor';
  }
  const studyKwMatch = s.match(/(?:计划学习时间|study\s*duration|study\s*period|学习期限|学习时间)/i);
  if (studyKwMatch && afterUnit) {
    const toMatches = Array.from(
      s.matchAll(/(?:至|\bto\b(?!\s+(?:study|send|attend|be|go|apply)\b))/gi)
    );
    const fromMatches = Array.from(s.matchAll(/(?:自|\bfrom\b)/gi));
    const lastToIdx = toMatches.length > 0 ? (toMatches[toMatches.length - 1].index ?? -1) : -1;
    const lastFromIdx =
      fromMatches.length > 0 ? (fromMatches[fromMatches.length - 1].index ?? -1) : -1;
    const isEnd = lastToIdx > lastFromIdx && lastToIdx >= 0;
    if (afterUnit === 'year') return isEnd ? 'studyEndYear' : 'studyStartYear';
    if (afterUnit === 'month') return isEnd ? 'studyEndMonth' : 'studyStartMonth';
    if (afterUnit === 'day') return isEnd ? 'studyEndDay' : 'studyStartDay';
  }
  if (/(?:study\s+at\b|university\b|study\s*(?:period|duration)\b)[\s\S]*\bfrom\b/i.test(s)) {
    const kwMatches = Array.from(s.matchAll(/\b(from|to)\b/gi));
    const lastKwMatch = kwMatches[kwMatches.length - 1];
    if (lastKwMatch && lastKwMatch.index !== undefined) {
      const isEnd = lastKwMatch[1].toLowerCase() === 'to';
      const afterLastKw = s.slice(lastKwMatch.index + lastKwMatch[0].length);
      const slashCount = (afterLastKw.match(/\//g) || []).length;
      if (slashCount === 0) return isEnd ? 'studyEndYear' : 'studyStartYear';
      if (slashCount === 1) return isEnd ? 'studyEndMonth' : 'studyStartMonth';
      if (slashCount >= 2) return isEnd ? 'studyEndDay' : 'studyStartDay';
    }
  }
  if (/(?:study\s*period|学习期限).*from(?:[^a-z]|$)/.test(s)) return 'studyStartMmYyyy';
  if (/(?:study\s*period|学习期限).*to(?:[^a-z]|$)/.test(s)) return 'studyEndMmYyyy';
  if (/junior.*(school|univ|inst)|初中/.test(s)) return 'juniorHighSchool';
  if (/junior.*(dur|date|period|from|to)/.test(s)) return 'juniorHighDuration';
  if (/junior.*(major|subj)/.test(s)) return 'juniorHighMajor';
  if (/senior.*(school|univ|inst)|high\s*school|高中|毕业学校|school\s*(name|affiliated)|学习单位/.test(s)) {
    return 'seniorHighSchool';
  }
  if (/(?:senior.*(dur|date|period)|在校时间|dates\s*of\s*attendance)/.test(s) && afterUnit) {
    const isEnd = /(?:至|\bto\b)/.test(s);
    if (afterUnit === 'year') return isEnd ? 'seniorHighEndYear' : 'seniorHighStartYear';
    if (afterUnit === 'month') return isEnd ? 'seniorHighEndMonth' : 'seniorHighStartMonth';
  }
  if (/senior.*(dur|date|period)|在校时间|dates\s*of\s*attendance/.test(s)) return 'seniorHighDuration';
  if (/senior.*(major|subj)|certificate\s*or\s*diploma/.test(s)) return 'seniorHighStatus';
  if (/^(?:城市|city)\s*[:：]?$/i.test(s.trim())) return 'birthCity';
  if (/^(?:国家|country)\s*[:：]?$/i.test(s.trim())) return 'birthCountry';
  if (/place\s*of\s*birth|birth\s*place|出生地/.test(s)) return 'placeOfBirth';
  if (/date\s*of\s*birth.*dd[-/.]mm[-/.]yyyy|出生日期（年-月-日）/.test(s)) return 'dobDmy';
  if (
    /(date\s*of\s*birth|dob|出生).*year|\b年\/year/.test(s) ||
    (/(date\s*of\s*birth|dob|出生)/.test(s) && afterUnit === 'year')
  ) {
    return 'dobYear';
  }
  if (
    /(date\s*of\s*birth|dob|出生).*month|\b月\/month/.test(s) ||
    (/(date\s*of\s*birth|dob|出生)/.test(s) && afterUnit === 'month')
  ) {
    return 'dobMonth';
  }
  if (
    /(date\s*of\s*birth|dob|出生).*day|\b日\/day/.test(s) ||
    (/(date\s*of\s*birth|dob|出生)/.test(s) && afterUnit === 'day')
  ) {
    return 'dobDay';
  }
  if (/date\s*of\s*birth|birth\s*date|dob|出生日期/.test(s)) return 'dateOfBirth';
  if (
    /^(?:签署日期|申请日期|日期|date)\s*[:：]?(?:\s+(?:\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}|\d{4}\s*\/\s*y.*))?$/i.test(
      s.trim()
    ) ||
    /(?:^|\s|signature\s*[:：]?\s*)(?:签署日期|申请日期|日期)\s*(?:date\b)?\s*[:：]?(?:\s*(?:\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}|\d{4}\s*\/\s*y.*))?$/i.test(
      s.trim()
    ) ||
    /(?:^|[\s:：])(?:签署日期|申请日期|日期)\s*(?:date\b)?\s*[:：]?$/i.test(s)
  ) {
    if (/^\d{4}\s*\/\s*y\s+\d{1,2}\s*\/\s*m/i.test(after)) return 'todayYmdSpacedUnits';
    if (/^\d{2}\/\d{2}\/\d{4}$/.test(after)) return 'todayDmy';
    if (/^\d{4}\/\d{2}\/\d{2}$/.test(after)) return 'todayYmdSlash';
    if (afterUnit === 'year') return 'todayYear';
    if (afterUnit === 'month') return 'todayMonth';
    if (afterUnit === 'day') return 'todayDay';
    return 'todayDate';
  }
  if (/native\s*language|母语/.test(s)) return 'nativeLanguage';
  if (/nationality|citizenship|国籍/.test(s)) return 'nationality';
  if (/if\s*inconsistent[\s\S]{0,20}specify|如不一致请写明/.test(s)) return 'address';
  if (/教派|\bsect\b/.test(s)) return 'custom';
  if (/religion|宗教/.test(s)) return 'religion';
  if (/marital|婚姻/.test(s) && !/[☐□☑☒✔✓]/.test(s)) return 'maritalStatus';
  if (/(?:checkbox|[□☐☑✔✓]).*female|女\/female/.test(s)) return 'checkboxFemale';
  if (/(?:checkbox|[□☐☑✔✓]).*male|男\/male/.test(s)) return 'checkboxMale';
  if (/(?:checkbox|[□☐☑✔✓]).*single|未婚/.test(s)) return 'checkboxSingle';
  if (/(?:checkbox|[□☐☑✔✓]).*married|已婚/.test(s)) return 'checkboxMarried';
  if (/(?:checkbox|[□☐☑✔✓]).*(bachelor|undergraduate|本科)/.test(s)) return 'checkboxBachelor';
  if (/(?:checkbox|[□☐☑✔✓]).*(master|硕士)/.test(s)) return 'checkboxMaster';
  if (/(?:checkbox|[□☐☑✔✓]).*(phd|doctor|博士)/.test(s)) return 'checkboxPhd';
  if (/gender|sex|性别/.test(s)) return 'gender';
  if (/marital|婚姻/.test(s)) return 'maritalStatus';
  if (/occupation|current\s*job|职业|身份/.test(s)) return 'currentOccupation';
  if (/drug\s*taking|history\s*of\s*drug|吸毒/.test(s)) return 'drugHistory';
  if (/physical\s*status|health\s*status|健康状况|身体状况/.test(s)) return 'physicalStatus';
  if (/referee|recommender|recommend.*person|推荐人/.test(s)) {
    if (/nationality|国籍/.test(s)) return 'refereeNationality';
    if (/电话.*邮箱|邮箱.*电话|tel\s*&?\s*e?-?mail/.test(s)) return 'refereeContactCombined';
    if (/inst|org|unit|school|company|单位|学校|机构/.test(s)) return 'refereeInstitution';
    if (/title|relation|position|职务|关系/.test(s)) return 'refereeTitle';
    if (/phone|tel|mobile|电话/.test(s)) return 'refereePhone';
    if (/email|e-mail|邮箱/.test(s)) return 'refereeEmail';
    if (/address|地址/.test(s)) return 'refereeAddress';
    return 'refereeName';
  }
  if (/financial\s*(support|sponsor)|source\s*of\s*financial|经费来源|经济担保/.test(s)) {
    if (/relation|关系/.test(s)) return 'financialSupporterRelation';
    if (/occup|job|职业/.test(s)) return 'financialSupporterOccupation';
    if (/work\s*unit|employer|org|company|单位/.test(s)) return 'financialSupporterWorkUnit';
    if (/phone|tel|mobile|电话/.test(s)) return 'financialSupporterPhone';
    if (/email|e-mail|邮箱/.test(s)) return 'financialSupporterEmail';
    if (/address|地址/.test(s)) return 'financialSupporterAddress';
    return 'financialSupporterName';
  }
  if (/diploma\s*received|certificate\s*obtained|所获证书|毕业证书/.test(s)) return 'seniorHighDiploma';
  if (/email|e-mail|邮箱|电子邮件/.test(s)) return 'email';
  if (/^(?:tel|phone|mobile|电话)\s*[:：]?$/i.test(s.trim())) return 'phone';
  if (/^(?:address|addr|地址|住址)\s*[:：]?$/i.test(s.trim())) return 'address';
  if (/address|residence|家庭地址|住址|通信地址|联系地址|永久通信地址|邮寄地址/.test(s)) return 'address';
  if (/phone|mobile|tel|电话|手机|联系方式/.test(s)) return 'phone';
  if (/province|state|省/.test(s)) return 'addressProvince';
  if (/zip|postal|邮编/.test(s)) return 'addressZip';
  if (/city|城市/.test(s)) return 'addressCity';
  if (/applying.*univ|university|school\s*applied|申请院校|申请学院/.test(s)) return 'targetUniversity';
  if (/full\s*name|applicant\s*name|name\s*as\s*in\s*passport|承诺人姓名|姓名|护照用名|^name\b/.test(s)) return 'fullName';
  if (/country|国家/.test(s)) return 'country';
  return 'custom';
}

export function detectOfflineFormFormat(fileName: string, mimeType: string): OfflineFormFormat {
  const ext = path.extname(fileName).toLowerCase();
  if (
    ext === '.docx' ||
    ext === '.doc' ||
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    mimeType === 'application/msword'
  ) {
    return 'docx';
  }
  if (ext === '.pdf' || mimeType === 'application/pdf') {
    return 'pdf';
  }
  return 'image';
}

export async function normalizeUploadedOfflineFormBuffer(params: {
  fileBuffer: Buffer;
  fileName: string;
  mimeType: string;
}): Promise<{
  buffer: Buffer;
  fileName: string;
  mimeType: string;
  fileFormat: OfflineFormFormat;
}> {
  const { fileBuffer, fileName, mimeType } = params;
  const ext = path.extname(fileName).toLowerCase();

  // Check actual magic bytes first (agencies often save .docx or .pdf with .doc extension)
  if (fileBuffer.subarray(0, 4).equals(Buffer.from([0x25, 0x50, 0x44, 0x46]))) {
    return {
      buffer: fileBuffer,
      fileName: ext === '.pdf' ? fileName : `${fileName}.pdf`,
      mimeType: 'application/pdf',
      fileFormat: 'pdf',
    };
  }

  // Genuine .docx OOXML archive (PK\x03\x04): keep raw buffer untouched so tables, borders, images, and yellow highlights remain intact
  if (fileBuffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) {
    const normalizedName =
      ext === '.docx'
        ? fileName
        : ext === '.doc'
        ? fileName.replace(/\.doc$/i, '.docx')
        : `${fileName}.docx`;
    return {
      buffer: fileBuffer,
      fileName: normalizedName,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      fileFormat: 'docx',
    };
  }

  const isOleLegacyDoc = fileBuffer
    .subarray(0, 8)
    .equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]));

  if (isOleLegacyDoc || ext === '.doc' || mimeType === 'application/msword') {
    throw new Error(
      'Legacy .doc files cannot preserve original tables, borders, images, or yellow highlights. Please open the file in Microsoft Word or WPS, Save As .docx, and upload the .docx file.'
    );
  }

  if (ext === '.docx' || mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
    throw new Error(
      'Invalid or corrupted .docx file. Please open and re-save the document as a valid .docx file in Word.'
    );
  }

  const fileFormat = detectOfflineFormFormat(fileName, mimeType);
  return { buffer: fileBuffer, fileName, mimeType, fileFormat };
}

function safeParseJson<T>(raw: string | undefined, fallback: T): T {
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

const CATALOG_PROMPT_LIST = OFFLINE_FORM_FIELD_OPTIONS.map(
  (o) => `- "${o.key}": ${o.label} (${o.group})`
).join('\n');

export async function analyzeOfflineFormSlotsWithAI(params: {
  fileFormat: OfflineFormFormat;
  fileBuffer: Buffer;
  mimeType: string;
  fileName: string;
  slots: OfflineFormSlot[];
  docxPlainText?: string;
  fillPrompt?: string;
}): Promise<OfflineFormSlot[]> {
  if (params.slots.length === 0) return [];

  const slotDescriptors = params.slots.map((s) => ({
    id: s.id,
    page: s.page,
    xPct: Number(s.xPct.toFixed(1)),
    yPct: Number(s.yPct.toFixed(1)),
    wPct: Number(s.wPct.toFixed(1)),
    hPct: Number(s.hPct.toFixed(1)),
    docxLocator: s.docxLocator || '',
    docxTargetText: s.docxTargetText || '',
    docxLabelPrefix: s.docxLabelPrefix || '',
    currentHint: s.detectedLabel || '',
    suggestedKey: s.mappedFieldKey || '',
  }));

  const userInstructionsBlock = params.fillPrompt?.trim()
    ? `\nMANDATORY USER FILLING PROMPT (Follow these exact instructions with highest priority when mapping fields, choosing keys, and setting formatHint/detectedLabel):\n"""\n${params.fillPrompt.trim()}\n"""\n`
    : '';

  const isDocx = params.fileFormat === 'docx';
  const promptText = `You are analyzing a University Offline Application Form ("${params.fileName}").
The user has highlighted/marked specific spots, boxes, or cells where student portfolio information must be inserted or replaced.
${userInstructionsBlock}
Your task: For EACH slot below, inspect the form right BEFORE, ABOVE, or AROUND that spot (whether in English, Chinese, or bilingual) to determine what title/field the form is asking for (for example: Name, Passport Number, Gender, Religion, Date of Birth, Father's Name, Senior High School, etc.), and map it to the best canonical key from this catalog:

${CATALOG_PROMPT_LIST}

Slots to analyze:
${JSON.stringify(slotDescriptors, null, 2)}

Rules (PERMANENT SYSTEM RULES FOR ALL NEWLY UPLOADED & ANALYZED FORMS):
- For PDF/Image coordinates: xPct/yPct is the TOP-LEFT corner in percentage (0-100 across width/height). Look immediately to the LEFT of (xPct, yPct) or ABOVE (xPct, yPct) — or at table column headers above that column (like Education History or Family Members rows) — to understand what data belongs inside that highlighted box!
- For DOCX locators (e.g. t:0:r:2:c:1, t:0:r:2:c:1:p:1, or p:14): look at the cell to the left, row context, or column header above it in the document structure.
- DATE FIELDS (PERMANENT RULE): ALWAYS split Date of Birth, Valid Until / Passport Expiry, and Study Duration into Year, Month, Day slots matching exact template units (e.g. "月/日/年" or "Month/Day/Year")${isDocx ? ' using "__BEFORE_UNIT__:月#1", "__BEFORE_UNIT__:日#1", "__BEFORE_UNIT__:年#1"' : ''}. NEVER dump a single YYYY-MM-DD into a split Month/Day/Year cell!
- LNPU (Liaoning Petrochemical University / 辽宁石油化工大学) GUARDIAN LETTER & TABLES: Page 1 parent/guardian name & ID/passport map to "fatherName" / "fatherIdOrPassport", Nationality -> "nationality", child/student name & passport -> "fullName" / "passportNumber", study period dates -> "studyStartYear"/"studyStartMonth"/"studyStartDay" and "studyEndYear"/"studyEndMonth"/"studyEndDay". Page 2 "签署日期 Date" -> "todayDate", Section I "一、家长信息 Parent Information" maps Name/Passport/Gender/Nationality/Relation/Phone/Email/Address -> "fatherName"/"fatherIdOrPassport"/"fatherGender"/"fatherNationality"/"sponsorRelation"/"fatherPhone"/"fatherEmail"/"fatherAddress", Section II "二、学生信息 Student Information" maps Name/Passport/DOB/Gender -> "fullName"/"passportNumber"/"dateOfBirth"/"gender".
- EMERGENCY CONTACT & SPONSOR (PERMANENT RULE): NEVER map Emergency Contact ("紧急联系人") or Sponsor to refereeName / refereeTitle (MALISHAEDU/AGENT). Always map Emergency Contact Name -> "fatherName", Relationship -> "sponsorRelation", Tel -> "fatherPhone", Email/WeChat -> "fatherEmail".
- ACADEMIC DEGREE, MAILING ADDRESS & STATIC FOOTERS (PERMANENT RULE): Map "Highest Academic Degree Obtained / 最后学历" -> "seniorHighStatus", "Mailing Address / 邮寄地址" -> "address", "Native Language / 母语" -> "nativeLanguage". Leave "教派(sect)" and static university emails/websites ("admissions@", ".edu.cn", "Website:") unmapped/skipped.
- CHECKBOXES (PERMANENT RULE): Do NOT auto-check or modify checkboxes (☐/☑) unless explicitly instructed in MANDATORY USER FILLING PROMPT — skip checkbox slots cleanly.
${isDocx ? `- IMPORTANT FOR WORD (.docx) IN-PLACE TYPING: If a cell/paragraph contains BOTH a static printed label AND an old/sample student value (e.g. "姓(Family name)：PAULA" or "Anticipated major: Computer Science"), ALWAYS preserve the printed label in "docxLabelPrefix" and put ONLY the old sample value in "docxTargetText" with "docxReplaceMode": "replace_after_label".
- For "[___]" underlined tab/space blanks, keep "docxLabelPrefix" right before the blank and "docxTargetText": "__UNDERLINE_BLANK__#N" with "docxReplaceMode": "replace_sample".
- PHOTO BOXES (PERMANENT RULE): For "(PHOTO_BOX_VMERGE)", "(HAS_EMBEDDED_PHOTO)", "[FLOATING_PHOTO_FRAME]", or "Photo/照片" cells, map to "studentPhoto" and set "docxReplaceMode": "photo". NEVER write text like surname into "(VMERGE_CONT)" or the photo box!` : '- PHOTO BOXES (PERMANENT RULE): Map top-right/portrait photo frame slots cleanly to "studentPhoto".'}
- If the user prompt specifies custom rules or fixed text for a slot, or if a box asks for something combined/custom not matching a single key, use "custom" and describe clearly in detectedLabel what is requested per the user's prompt.
- Return STRICT JSON ONLY:
{
  "analyzed": [
    {
      "id": "<exact slot id>",
      "detectedLabel": "<exact short label/title from the form in English, e.g. 'Passport Number (护照号码)'>",
      "mappedFieldKey": "<one key from the catalog>",
      "docxTargetText": "<optional exact old/sample text inside that slot to erase>",
      "docxLabelPrefix": "<optional exact static label prefix to preserve untouched>",
      "docxReplaceMode": "<optional: 'auto' | 'replace_after_label' | 'replace_sample' | 'checkbox' | 'photo' | 'clear'>",
      "formatHint": "<optional e.g. 'uppercase' | 'date_ymd' | 'normal'>",
      "confidence": 0.95
    }
  ]
}`;

  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
  if (params.fileFormat === 'docx') {
    parts.push({
      text: `${promptText}\n\n--- DOCX Form Structure & Text ---\n${(params.docxPlainText || '').slice(0, 26000)}`,
    });
  } else {
    const normalizedMime =
      params.mimeType === 'image/jpg'
        ? 'image/jpeg'
        : params.mimeType || (params.fileFormat === 'pdf' ? 'application/pdf' : 'image/png');
    parts.push({ text: promptText });
    parts.push({
      inlineData: {
        mimeType: normalizedMime,
        data: params.fileBuffer.toString('base64'),
      },
    });
  }

  let rawText = '';
  try {
    rawText = await callGeminiJsonWithQuotaFallback(parts, `analyze_${params.fileName}`);
  } catch (err) {
    if (isGeminiQuotaError(err) || (err instanceof Error && err.message === 'QUOTA_COOLDOWN')) {
      return params.slots;
    }
    throw err;
  }

  const parsed = safeParseJson<{
    analyzed?: Array<{
      id: string;
      detectedLabel?: string;
      mappedFieldKey?: string;
      docxTargetText?: string;
      docxLabelPrefix?: string;
      docxReplaceMode?: OfflineFormSlot['docxReplaceMode'];
      formatHint?: string;
      confidence?: number;
    }>;
  }>(rawText, {});

  const byId = new Map((parsed.analyzed || []).map((a) => [a.id, a]));
  const mappedSlots = params.slots.map((slot) => {
    const match = byId.get(slot.id);
    if (!match) return slot;
    const key =
      match.mappedFieldKey && VALID_FIELD_KEYS.has(match.mappedFieldKey)
        ? match.mappedFieldKey
        : heuristicFieldMap(match.detectedLabel || slot.detectedLabel);
    return {
      ...slot,
      detectedLabel: match.detectedLabel?.trim() || slot.detectedLabel,
      mappedFieldKey: key,
      docxTargetText: match.docxTargetText?.trim() || slot.docxTargetText,
      docxLabelPrefix: match.docxLabelPrefix?.trim() || slot.docxLabelPrefix,
      docxReplaceMode: match.docxReplaceMode || slot.docxReplaceMode,
      formatHint: match.formatHint || slot.formatHint || 'normal',
      confidence: typeof match.confidence === 'number' ? match.confidence : 0.9,
    };
  });
  return applyPermanentOfflineFormRulesToSlots(mappedSlots, params.fillPrompt);
}

export function applyPermanentOfflineFormRulesToSlots(
  slots: OfflineFormSlot[],
  fillPrompt?: string
): OfflineFormSlot[] {
  const allowCheckboxes = Boolean(
    fillPrompt && /(?:checkbox|check\s*box|tick\b|☑|打勾|勾选)/i.test(fillPrompt)
  );
  return slots.filter((s) => {
    const labelText = `${s.detectedLabel || ''} ${s.docxLabelPrefix || ''} ${s.docxTargetText || ''}`;
    if (isUniversityStaticContactText(labelText)) return false;
    // Rule 3: Skip 教派(sect) unless explicitly mapped to religion
    if (/(?:\bsect\b|教派)/i.test(labelText) && !/religion|宗教/i.test(labelText)) {
      return false;
    }
    // Keep Gender / Marital / English Proficiency option-group checkboxes active; drop arbitrary unrequested checkboxes
    const isManagedOptionCb =
      s.mappedFieldKey === 'genderCheckText' ||
      s.mappedFieldKey === 'sponsorGenderCheckText' ||
      s.mappedFieldKey === 'maritalCheckText' ||
      s.mappedFieldKey === 'englishCheckText';
    if (
      !allowCheckboxes &&
      !isManagedOptionCb &&
      (s.mappedFieldKey.startsWith('checkbox') || s.docxReplaceMode === 'checkbox')
    ) {
      return false;
    }
    return true;
  });
}

type PdfCtm = [number, number, number, number, number, number];

const PDF_CONTENT_TOKEN_REGEX =
  /\((?:\\.|[^\\)])*\)|<<|>>|<[0-9A-Fa-f\s]*>|\/[^\s()<>[\]{}/%]+|\[|\]|[-+]?(?:\d*\.\d+|\d+\.?)|[A-Za-z*'"]+/g;

function multiplyPdfCtm(m: PdfCtm, cur: PdfCtm): PdfCtm {
  const [a, b, c, d, e, f] = m;
  const [a1, b1, c1, d1, e1, f1] = cur;
  return [
    a * a1 + b * c1,
    a * b1 + b * d1,
    c * a1 + d * c1,
    c * b1 + d * d1,
    e * a1 + f * c1 + e1,
    e * b1 + f * d1 + f1,
  ];
}

function applyPdfCtm(x: number, y: number, ctm: PdfCtm): [number, number] {
  return [ctm[0] * x + ctm[2] * y + ctm[4], ctm[1] * x + ctm[3] * y + ctm[5]];
}

function isPdfOperandToken(tok: string): boolean {
  return (
    /^[-+]?(?:\d*\.\d+|\d+\.?)$/.test(tok) ||
    tok.startsWith('/') ||
    tok.startsWith('(') ||
    tok.startsWith('<') ||
    tok === '[' ||
    tok === ']'
  );
}

function isYellowRgb(r: number, g: number, b: number): boolean {
  return r >= 0.85 && g >= 0.72 && b <= 0.5;
}

function decodePdfStreamBytes(stream: PDFRawStream): string {
  const raw = Buffer.from(stream.contents);
  const filter = stream.dict.get(PDFName.of('Filter'));
  const filterStr = filter ? filter.toString() : '';
  if (filterStr.includes('FlateDecode')) {
    try {
      return zlib.inflateSync(raw).toString('latin1');
    } catch {
      try {
        return zlib.inflateRawSync(raw).toString('latin1');
      } catch {
        return raw.toString('latin1');
      }
    }
  }
  return raw.toString('latin1');
}

export async function extractYellowHighlightsFromPdf(
  pdfBuffer: Buffer
): Promise<OfflineFormSlot[]> {
  const pdfDoc = await PDFDocument.load(pdfBuffer, { ignoreEncryption: true });
  const pages = pdfDoc.getPages();
  const detected: OfflineFormSlot[] = [];

  for (let pIdx = 0; pIdx < pages.length; pIdx++) {
    const page = pages[pIdx];
    const { width: pageW, height: pageH } = page.getSize();
    const rawBoxes: Array<{ xPct: number; yPct: number; wPct: number; hPct: number }> = [];
    const portraitPhotoBoxes: Array<{ xPct: number; yPct: number; wPct: number; hPct: number }> = [];

    // Collect portrait /Image XObject names on Page 1 to recognize pre-filled applicant photo slots
    const portraitImageNames = new Set<string>();
    if (pIdx === 0) {
      try {
        const xobjs = page.node.Resources()?.lookup(PDFName.of('XObject'));
        if (xobjs instanceof PDFDict) {
          for (const key of xobjs.keys()) {
            const obj = pdfDoc.context.lookup(xobjs.get(key));
            if (obj instanceof PDFRawStream) {
              const subtype = obj.dict.get(PDFName.of('Subtype'))?.toString() || '';
              const iw = Number(obj.dict.get(PDFName.of('Width'))?.toString() || 0);
              const ih = Number(obj.dict.get(PDFName.of('Height'))?.toString() || 0);
              if (subtype === '/Image' && iw > 100 && ih > iw * 1.15) {
                portraitImageNames.add(key.toString());
              }
            }
          }
        }
      } catch {
        // ignore XObject inspection failure
      }
    }

    // 1. Check PDF Highlight Annotations (/Annots with /Subtype /Highlight)
    const annotsRef = page.node.get(PDFName.of('Annots'));
    if (annotsRef) {
      const annots = pdfDoc.context.lookupMaybe(annotsRef, PDFArray);
      if (annots) {
        for (let i = 0; i < annots.size(); i++) {
          const dict = pdfDoc.context.lookup(annots.get(i));
          if (!(dict instanceof PDFDict)) continue;
          const subtype = dict.get(PDFName.of('Subtype'))?.toString() || '';
          if (subtype.includes('Highlight')) {
            const rectArr = pdfDoc.context.lookupMaybe(dict.get(PDFName.of('Rect')) as never, PDFArray);
            if (rectArr && rectArr.size() === 4) {
              const nums = [0, 1, 2, 3].map((idx) => {
                const n = rectArr.get(idx);
                return n instanceof PDFNumber ? n.asNumber() : 0;
              });
              const x1 = Math.min(nums[0], nums[2]);
              const y1 = Math.min(nums[1], nums[3]);
              const x2 = Math.max(nums[0], nums[2]);
              const y2 = Math.max(nums[1], nums[3]);
              const w = x2 - x1;
              const h = y2 - y1;
              if (w > 4 && h > 4 && w < pageW * 0.92) {
                rawBoxes.push({
                  xPct: (x1 / pageW) * 100,
                  yPct: ((pageH - y2) / pageH) * 100,
                  wPct: (w / pageW) * 100,
                  hPct: (h / pageH) * 100,
                });
              }
            }
          }
        }
      }
    }

    // 2. Check PDF vector shading rectangles with full CTM (cm) & q/Q stack tracking
    const contentsNode = page.node.Contents();
    const contentStreams: PDFRawStream[] = [];
    if (contentsNode instanceof PDFRawStream) {
      contentStreams.push(contentsNode);
    } else if (contentsNode instanceof PDFArray) {
      for (let i = 0; i < contentsNode.size(); i++) {
        const item = pdfDoc.context.lookup(contentsNode.get(i));
        if (item instanceof PDFRawStream) contentStreams.push(item);
      }
    }

    for (const stream of contentStreams) {
      const text = decodePdfStreamBytes(stream);
      const tokenRegex = new RegExp(PDF_CONTENT_TOKEN_REGEX.source, 'g');
      const stateStack: Array<{ activeYellow: boolean; ctm: PdfCtm }> = [
        { activeYellow: false, ctm: [1, 0, 0, 1, 0, 0] },
      ];
      let operands: string[] = [];
      let lastRect: { x: number; y: number; w: number; h: number } | null = null;
      let m: RegExpExecArray | null;

      while ((m = tokenRegex.exec(text)) !== null) {
        const tok = m[0];
        if (isPdfOperandToken(tok)) {
          operands.push(tok);
          continue;
        }

        const st = stateStack[stateStack.length - 1];

        if (tok === 'q') {
          stateStack.push({
            activeYellow: st.activeYellow,
            ctm: [...st.ctm] as PdfCtm,
          });
        } else if (tok === 'Q') {
          if (stateStack.length > 1) stateStack.pop();
        } else if (tok === 'cm' && operands.length >= 6) {
          const mat = operands.slice(-6).map(Number) as PdfCtm;
          if (mat.every((v) => Number.isFinite(v))) {
            st.ctm = multiplyPdfCtm(mat, st.ctm);
          }
        } else if (tok === 'rg' && operands.length >= 3) {
          const r = Number(operands[operands.length - 3]);
          const g = Number(operands[operands.length - 2]);
          const b = Number(operands[operands.length - 1]);
          st.activeYellow = isYellowRgb(r, g, b);
        } else if (tok === 'g' && operands.length >= 1) {
          st.activeYellow = false;
        } else if (tok === 'k' && operands.length >= 4) {
          const c = Number(operands[operands.length - 4]);
          const mg = Number(operands[operands.length - 3]);
          const y = Number(operands[operands.length - 2]);
          const k = Number(operands[operands.length - 1]);
          st.activeYellow = c <= 0.15 && mg <= 0.15 && y >= 0.78 && k <= 0.15;
        } else if (tok === 're' && operands.length >= 4) {
          lastRect = {
            x: Number(operands[operands.length - 4]),
            y: Number(operands[operands.length - 3]),
            w: Number(operands[operands.length - 2]),
            h: Number(operands[operands.length - 1]),
          };
        } else if (tok === 'f' || tok === 'f*' || tok === 'F') {
          if (st.activeYellow && lastRect) {
            const [xA, yA] = applyPdfCtm(lastRect.x, lastRect.y, st.ctm);
            const [xB, yB] = applyPdfCtm(lastRect.x + lastRect.w, lastRect.y + lastRect.h, st.ctm);
            const minX = Math.min(xA, xB);
            const maxX = Math.max(xA, xB);
            const minY = Math.min(yA, yB);
            const maxY = Math.max(yA, yB);
            const w = maxX - minX;
            const h = maxY - minY;
            if (w > 4 && h > 4 && w < pageW * 0.9 && h < pageH * 0.4) {
              rawBoxes.push({
                xPct: Math.max(0, (minX / pageW) * 100),
                yPct: Math.max(0, ((pageH - maxY) / pageH) * 100),
                wPct: Math.min(96, (w / pageW) * 100),
                hPct: Math.min(35, (h / pageH) * 100),
              });
            }
          }
          lastRect = null;
        } else if (tok === 'S' || tok === 's' || tok === 'B' || tok === 'B*' || tok === 'n') {
          lastRect = null;
        } else if (tok === 'Do' && pIdx === 0 && operands.length >= 1) {
          const imgName = operands[operands.length - 1];
          if (portraitImageNames.has(imgName)) {
            const [xA, yA] = applyPdfCtm(0, 0, st.ctm);
            const [xB, yB] = applyPdfCtm(1, 1, st.ctm);
            const minX = Math.min(xA, xB);
            const maxX = Math.max(xA, xB);
            const minY = Math.min(yA, yB);
            const maxY = Math.max(yA, yB);
            const w = maxX - minX;
            const h = maxY - minY;
            const xPct = (minX / pageW) * 100;
            const yPct = ((pageH - maxY) / pageH) * 100;
            const wPct = (w / pageW) * 100;
            const hPct = (h / pageH) * 100;
            if (
              xPct >= 62 &&
              yPct >= 8 &&
              yPct <= 42 &&
              wPct >= 9 &&
              wPct <= 28 &&
              hPct >= 10 &&
              hPct <= 28 &&
              h >= w * 1.15
            ) {
              portraitPhotoBoxes.push({
                xPct: Number(xPct.toFixed(2)),
                yPct: Number(yPct.toFixed(2)),
                wPct: Number(wPct.toFixed(2)),
                hPct: Number(hPct.toFixed(2)),
              });
            }
          }
        }

        operands = [];
      }
    }

    // Merge touching rects on the exact same line (gap < 0.7% width), never bridging separate columns
    rawBoxes.sort((a, b) => (Math.abs(a.yPct - b.yPct) > 0.85 ? a.yPct - b.yPct : a.xPct - b.xPct));
    const merged: typeof rawBoxes = [];
    for (const box of rawBoxes) {
      const prev = merged[merged.length - 1];
      if (
        prev &&
        Math.abs(prev.yPct - box.yPct) < 0.85 &&
        Math.abs(prev.hPct - box.hPct) < 0.8 &&
        box.xPct <= prev.xPct + prev.wPct + 0.65 &&
        prev.xPct <= box.xPct + box.wPct + 0.65
      ) {
        const right = Math.max(prev.xPct + prev.wPct, box.xPct + box.wPct);
        const bottom = Math.max(prev.yPct + prev.hPct, box.yPct + box.hPct);
        prev.xPct = Math.min(prev.xPct, box.xPct);
        prev.yPct = Math.min(prev.yPct, box.yPct);
        prev.wPct = right - prev.xPct;
        prev.hPct = bottom - prev.yPct;
      } else {
        merged.push({ ...box });
      }
    }

    // Drop outer cell-background yellow boxes that enclose smaller tight text-highlight boxes
    const cleanBoxes = merged.filter((outer, idx) => {
      if (outer.wPct < 0.7 || outer.hPct < 0.5) return false;
      const outerArea = outer.wPct * outer.hPct;
      const enclosesSmaller = merged.some((inner, jIdx) => {
        if (idx === jIdx) return false;
        const innerArea = inner.wPct * inner.hPct;
        if (outerArea <= innerArea * 1.25) return false;
        const tol = 0.6;
        return (
          inner.xPct >= outer.xPct - tol &&
          inner.yPct >= outer.yPct - tol &&
          inner.xPct + inner.wPct <= outer.xPct + outer.wPct + tol &&
          inner.yPct + inner.hPct <= outer.yPct + outer.hPct + tol
        );
      });
      return !enclosesSmaller;
    });

    for (const b of cleanBoxes) {
      detected.push({
        id: `slot_pdfhl_p${pIdx + 1}_${detected.length + 1}`,
        page: pIdx + 1,
        xPct: Number(b.xPct.toFixed(2)),
        yPct: Number(b.yPct.toFixed(2)),
        wPct: Number(b.wPct.toFixed(2)),
        hPct: Number(b.hPct.toFixed(2)),
        detectedLabel: `Highlighted Spot #${detected.length + 1}`,
        mappedFieldKey: 'custom',
        highlightSource: 'word_highlight',
      });
    }

    // Emit deduplicated top-right portrait photo slot on Page 1 if detected and not already highlighted
    if (pIdx === 0 && portraitPhotoBoxes.length > 0 && cleanBoxes.length > 0) {
      const pb = portraitPhotoBoxes[0];
      const alreadyCovered = cleanBoxes.some(
        (b) =>
          Math.abs(b.xPct - pb.xPct) < 5 &&
          Math.abs(b.yPct - pb.yPct) < 5 &&
          b.wPct > 7 &&
          b.hPct > 8
      );
      if (!alreadyCovered) {
        detected.push({
          id: `slot_pdfhl_p1_photo`,
          page: 1,
          xPct: pb.xPct,
          yPct: pb.yPct,
          wPct: pb.wPct,
          hPct: pb.hPct,
          detectedLabel: 'Applicant Photo (Top-Right)',
          mappedFieldKey: 'studentPhoto',
          highlightSource: 'ai_detected',
        });
      }
    }
  }

  return enrichPdfHighlightSlotsWithText(pdfBuffer, detected);
}

interface PdfTextRun {
  str: string;
  x1: number;
  x2: number;
  y1: number;
  y2: number;
  cx: number;
  cy: number;
}

export async function enrichPdfHighlightSlotsWithText(
  pdfBuffer: Buffer,
  slots: OfflineFormSlot[]
): Promise<OfflineFormSlot[]> {
  if (slots.length === 0) return slots;
  try {
    const loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(pdfBuffer),
      useSystemFonts: true,
      verbosity: 0,
    });
    const doc = await loadingTask.promise;
    const pageRuns = new Map<number, PdfTextRun[]>();

    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const vp = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      const runs: PdfTextRun[] = [];
      for (const rawItem of tc.items as Array<{
        str?: string;
        transform?: number[];
        width?: number;
        height?: number;
      }>) {
        const str = String(rawItem.str || '').trim();
        if (!str || !Array.isArray(rawItem.transform)) continue;
        const x1 = (rawItem.transform[4] / vp.width) * 100;
        const h = Math.max(1.1, (Math.abs(rawItem.height || 10) / vp.height) * 100);
        const yBottom = (rawItem.transform[5] / vp.height) * 100;
        const y1 = 100 - yBottom - h;
        const tw = (Math.abs(rawItem.width || 0) / vp.width) * 100;
        runs.push({
          str,
          x1,
          x2: x1 + tw,
          y1,
          y2: y1 + h,
          cx: x1 + tw / 2,
          cy: y1 + h / 2,
        });
      }
      pageRuns.set(p, runs);
    }

    const enriched: OfflineFormSlot[] = [];
    const slotCleanLefts: string[] = [];
    const eduRowsSeenByPage = new Map<number, number[]>();

    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i];
      if (slot.mappedFieldKey === 'studentPhoto') {
        enriched.push(slot);
        slotCleanLefts.push('');
        continue;
      }

      const runs = pageRuns.get(slot.page) || [];
      const slotMidY = slot.yPct + slot.hPct / 2;
      const slotRight = slot.xPct + slot.wPct;

      const insideParts: string[] = [];
      const splitLeftParts: Array<{ x: number; text: string }> = [];
      const splitRightParts: Array<{ x: number; text: string }> = [];

      const sameRowRuns = runs
        .filter((r) => r.cy >= slot.yPct - 0.35 && r.cy <= slot.yPct + slot.hPct + 0.35)
        .sort((a, b) => a.x1 - b.x1);

      for (const r of sameRowRuns) {
        const spanW = Math.max(0.1, r.x2 - r.x1);
        const crossesLeft = r.x1 < slot.xPct - 1.0 && r.x2 > slot.xPct + 1.0;
        const crossesRight = r.x1 < slotRight - 1.0 && r.x2 > slotRight + 1.0;

        if (crossesLeft || crossesRight) {
          let startIdx = 0;
          let endIdx = r.str.length;
          if (crossesLeft) {
            const propIdx = Math.round(r.str.length * ((slot.xPct - r.x1) / spanW));
            // Prefer splitting right after ':' or '：' if near the boundary
            const colonIdx = r.str.search(/[:：]\s*/);
            if (colonIdx >= 0 && Math.abs(colonIdx + 1 - propIdx) <= 8) {
              const afterColon = r.str.slice(colonIdx + 1).search(/\S/);
              startIdx = afterColon >= 0 ? colonIdx + 1 + afterColon : colonIdx + 1;
            } else {
              startIdx = Math.max(0, Math.min(r.str.length, propIdx));
            }
            const prefix = r.str.slice(0, startIdx).trim();
            if (prefix) splitLeftParts.push({ x: r.x1, text: prefix });
          }
          if (crossesRight) {
            const propEnd = Math.round(r.str.length * ((slotRight - r.x1) / spanW));
            endIdx = Math.max(startIdx, Math.min(r.str.length, propEnd));
            const suffix = r.str.slice(endIdx).trim();
            if (suffix) splitRightParts.push({ x: slotRight, text: suffix });
          }
          const mid = r.str.slice(startIdx, endIdx).trim();
          if (mid) insideParts.push(mid);
        } else if (r.cx >= slot.xPct - 0.3 && r.cx <= slotRight + 0.3) {
          insideParts.push(r.str);
        }
      }

      const inside = insideParts.join(' ').replace(/\s+/g, ' ').trim();

      const pureLeftRuns = runs
        .filter(
          (r) =>
            r.x2 <= slot.xPct + 1.0 &&
            r.x2 >= slot.xPct - 35 &&
            Math.abs(r.cy - slotMidY) < 2.2
        )
        .map((r) => ({ x: r.x1, x2: r.x2, text: r.str }));

      const allLeftOrdered = [
        ...pureLeftRuns,
        ...splitLeftParts.map((p) => ({ x: p.x, x2: slot.xPct, text: p.text })),
      ].sort((a, b) => a.x - b.x);

      // Keep contiguous same-column label runs immediately preceding the slot (stop at column gap > 3.2%)
      const localLeftRuns: typeof allLeftOrdered = [];
      for (let k = allLeftOrdered.length - 1; k >= 0; k--) {
        const cur = allLeftOrdered[k];
        if (localLeftRuns.length === 0) {
          localLeftRuns.unshift(cur);
        } else {
          const next = localLeftRuns[0];
          if (next.x - cur.x2 <= 3.2) {
            localLeftRuns.unshift(cur);
          } else {
            break;
          }
        }
      }

      const nearestLeftGap =
        localLeftRuns.length > 0 ? slot.xPct - localLeftRuns[localLeftRuns.length - 1].x2 : 999;

      const leftNear = allLeftOrdered
        .map((r) => r.text)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();

      const localLeftText = localLeftRuns
        .map((r) => r.text)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();

      const rowFullLeft = runs
        .filter((r) => r.x2 <= slot.xPct + 1.0 && Math.abs(r.cy - slotMidY) < 2.4)
        .sort((a, b) => a.x1 - b.x1)
        .map((r) => r.str)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();

      const pureRightRuns = runs
        .filter(
          (r) =>
            r.x1 >= slotRight - 1.2 &&
            r.x1 <= slotRight + 6.5 &&
            Math.abs(r.cy - slotMidY) < 2.0
        )
        .map((r) => ({ x: r.x1, text: r.str }));

      const rightNear = [...splitRightParts, ...pureRightRuns]
        .sort((a, b) => a.x - b.x)
        .map((r) => r.text)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();

      const getAbove = (maxDist: number, xTol = 4) =>
        runs
          .filter(
            (r) =>
              r.y2 <= slot.yPct + 0.8 &&
              r.y2 >= slot.yPct - maxDist &&
              r.x1 <= slotRight + xTol &&
              r.x2 >= slot.xPct - xTol
          )
          .sort((a, b) => a.y1 - b.y1 || a.x1 - b.x1)
          .map((r) => r.str)
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();

      const aboveTight = getAbove(4.5, 1.0);
      const aboveNear = getAbove(6.0, 2.5);
      const aboveWide = getAbove(11.5, 0.5);

      const prevSlot = i > 0 ? enriched[i - 1] : null;
      const isLineContinuation =
        Boolean(prevSlot) &&
        prevSlot!.page === slot.page &&
        slot.yPct > prevSlot!.yPct &&
        slot.yPct - prevSlot!.yPct < 4.0 &&
        slot.xPct < 24 &&
        !leftNear &&
        (prevSlot!.mappedFieldKey === 'fullName' ||
          prevSlot!.mappedFieldKey === 'fatherName' ||
          prevSlot!.mappedFieldKey === 'address');

      const compactInside = inside.replace(/\s+/g, '');
      const cleanLeft = (nearestLeftGap <= 5.5 ? localLeftText : localLeftText || leftNear)
        .replace(/[:：]\s*$/, '')
        .trim();
      const effectiveLeft =
        nearestLeftGap > 5.5 && aboveTight.length >= 4 ? '' : cleanLeft;
      const contextCombo = `${effectiveLeft} | ${aboveNear} | ${inside}`.trim();

      // Detect table section context (Family / Education)
      const isFatherRow = /\bFATHER\b|父亲/i.test(rowFullLeft);
      const isMotherRow = /\bMOTHER\b|母亲/i.test(rowFullLeft);
      const inEmergencyBlock = /emergency\s*contact|紧急联系人/i.test(`${rowFullLeft} ${aboveWide}`);
      const inEducationTable = /dates\s*of\s*attendance|school\s*name|certificate\s*or\s*diploma|教育背景/i.test(
        aboveWide
      );

      let mapped = slot.mappedFieldKey;
      let detectedLabel = slot.detectedLabel;

      const dateYearMatch = compactInside.match(/^(\d{4})(?:Year|年)?$/i);
      const isMonthRight = /^(?:月|month\b|m\b|\/m\b)/i.test(rightNear);
      const isDayRight = /^(?:日|day\b|d\b|\/d\b)/i.test(rightNear);
      const isYearRight = /^(?:年|year\b|y\b|\/y\b)/i.test(rightNear);

      if (isLineContinuation) {
        mapped = 'clearMask';
        detectedLabel = `Wrapped Line Continuation (${inside || 'Clear'})`;
      } else if (/☑.*Male.*Female|Male.*Female/i.test(inside)) {
        mapped = /guardian|sponsor|father|监护/i.test(`${rowFullLeft} ${aboveWide}`)
          ? 'sponsorGenderCheckText'
          : 'genderCheckText';
        detectedLabel = 'Gender (Male / Female)';
      } else if (/☑.*Single.*Married|Single.*Married/i.test(inside)) {
        mapped = 'maritalCheckText';
        detectedLabel = 'Marital Status (Single / Married)';
      } else if (/☑.*(自费|Self-Supporting)/i.test(inside)) {
        mapped = 'custom';
        detectedLabel = 'Source of Funding (Self-Supporting)';
      } else if (inEducationTable) {
        const pageRows = eduRowsSeenByPage.get(slot.page) || [];
        let rowIdx = pageRows.findIndex((ry) => Math.abs(ry - slot.yPct) <= 2.1);
        if (rowIdx < 0) {
          pageRows.push(slot.yPct);
          pageRows.sort((a, b) => a - b);
          eduRowsSeenByPage.set(slot.page, pageRows);
          rowIdx = pageRows.findIndex((ry) => Math.abs(ry - slot.yPct) <= 2.1);
        }
        const colHeader = aboveWide.toLowerCase();
        const prefix = rowIdx === 0 ? 'seniorHigh' : rowIdx === 1 ? 'juniorHigh' : '';
        if (prefix) {
          if (/dates\s*of\s*attendance|期间/.test(colHeader) && slot.xPct < 28) {
            mapped = `${prefix}Duration`;
            detectedLabel = `${rowIdx === 0 ? 'Senior High' : 'Junior High'} Dates of Attendance`;
          } else if (/school\s*name|学校/.test(colHeader) && slot.xPct >= 25 && slot.xPct < 66) {
            mapped = `${prefix}School`;
            detectedLabel = `${rowIdx === 0 ? 'Senior High' : 'Junior High'} School Name`;
          } else if (/certificate|diploma|major|证书|文凭/.test(colHeader) && slot.xPct >= 66) {
            mapped = `${prefix}Status`;
            detectedLabel = `${rowIdx === 0 ? 'Senior High' : 'Junior High'} Certificate / Diploma`;
          } else {
            mapped = heuristicFieldMap(contextCombo);
          }
        } else if (inside) {
          mapped = 'clearMask';
          detectedLabel = `Extra Education Row (Clear Sample: ${inside.slice(0, 28)})`;
        }
      } else if (/^\d{4}\/Y\d{1,2}\/M\d{1,2}\/D$/i.test(compactInside)) {
        mapped = 'todayYmdSpacedUnits';
        detectedLabel = 'Date (YYYY /Y MM /M DD/D)';
      } else if (/^\d{2}\s*\/\s*\d{2}\s*\/\s*\d{4}$/.test(compactInside)) {
        mapped = 'todayDmy';
        detectedLabel = 'Date (DD/MM/YYYY)';
      } else if (/^\d{4}\s*\/\s*\d{2}\s*\/\s*\d{2}$/.test(compactInside)) {
        mapped = 'todayYmdSlash';
        detectedLabel = 'Date (YYYY/MM/DD)';
      } else if (/^\d{2}-\d{2}-\d{4}$/.test(compactInside)) {
        mapped = 'dobDmy';
        detectedLabel = 'Date of Birth (DD-MM-YYYY)';
      } else if (/^\d{4}-\d{2}-\d{2}$/.test(compactInside)) {
        mapped = /date\s*[:：]|日期|^date\b/i.test(`${effectiveLeft} ${aboveNear}`)
          ? 'todayDate'
          : 'dateOfBirth';
        detectedLabel =
          mapped === 'todayDate' ? 'Declaration Date (YYYY-MM-DD)' : 'Date of Birth (YYYY-MM-DD)';
      } else if (
        /学习期限|duration\s*of\s*study|study\s*period/i.test(`${leftNear} ${aboveNear}`) &&
        (/^\d{1,2}$/.test(compactInside) || Boolean(dateYearMatch))
      ) {
        const hasToBefore =
          /(至|\bto\b)\s*(?:\d{1,2}\s*月\s*)?$/i.test(leftNear.slice(-14)) ||
          (/(至|\bto\b)/i.test(aboveNear) && slot.yPct > 26.2) ||
          enriched.some((p) => p.page === slot.page && p.mappedFieldKey === 'studyEndMonth');
        if (dateYearMatch || isYearRight) {
          mapped = hasToBefore ? 'studyEndYear' : 'studyStartYear';
          detectedLabel = hasToBefore ? 'Duration of Study To - Year' : 'Duration of Study From - Year';
        } else if (isDayRight) {
          mapped = hasToBefore ? 'studyEndDay' : 'studyStartDay';
          detectedLabel = hasToBefore ? 'Duration of Study To - Day' : 'Duration of Study From - Day';
        } else {
          mapped = hasToBefore ? 'studyEndMonth' : 'studyStartMonth';
          detectedLabel = hasToBefore ? 'Duration of Study To - Month' : 'Duration of Study From - Month';
        }
      } else if (/^(FATHER|MOTHER)$/i.test(compactInside)) {
        mapped = /^MOTHER$/i.test(compactInside) ? 'motherRelation' : 'sponsorRelation';
        detectedLabel = 'Relationship to Applicant';
      } else if (/^BUSINESS\s*MAN$|^BUSINESSMAN$/i.test(inside)) {
        mapped = isMotherRow ? 'motherOccupation' : 'fatherOccupation';
        detectedLabel = isMotherRow ? "Mother's Occupation" : "Father's Occupation";
      } else if (/^HOUSE\s*WI\s*FE$|^HOUSEWIFE$/i.test(compactInside.toUpperCase())) {
        mapped = isFatherRow ? 'fatherOccupation' : 'motherOccupation';
        detectedLabel = isFatherRow ? "Father's Occupation" : "Mother's Occupation";
      } else if (/^PERSONAL\s*BUSINESS$/i.test(inside)) {
        mapped = 'fatherOrganization';
        detectedLabel = 'Sponsor Company / Organization';
      } else if (
        /valid\s*until|expir|有效期/i.test(`${leftNear} ${aboveNear}`) &&
        (Boolean(dateYearMatch) || /^\d{1,2}$/.test(compactInside))
      ) {
        if (dateYearMatch || isYearRight) {
          mapped = 'passportExpiryYear';
          detectedLabel = 'Passport Valid Until - Year';
        } else if (isMonthRight) {
          mapped = 'passportExpiryMonth';
          detectedLabel = 'Passport Valid Until - Month';
        } else if (isDayRight) {
          mapped = 'passportExpiryDay';
          detectedLabel = 'Passport Valid Until - Day';
        } else {
          const isDay = /M|月/i.test(leftNear) && !/Y|年/i.test(leftNear.slice(-6));
          mapped = isDay ? 'passportExpiryDay' : 'passportExpiryMonth';
          detectedLabel = 'Passport Valid Until Part';
        }
      } else if (
        /date|日期|birth|出生/i.test(`${leftNear} ${aboveNear}`) &&
        (Boolean(dateYearMatch) || /^\d{1,2}$/.test(compactInside))
      ) {
        const isBirth = /dob|birth|出生/i.test(`${leftNear} ${aboveNear}`);
        if (dateYearMatch || isYearRight) {
          mapped = isBirth
            ? /father|guardian|监护/i.test(aboveNear)
              ? 'fatherDobYear'
              : 'dobYear'
            : 'todayYear';
          detectedLabel = `${effectiveLeft || aboveNear || 'Date'} - Year`;
        } else {
          let isDay: boolean;
          if (isMonthRight) isDay = false;
          else if (isDayRight) isDay = true;
          else isDay = /M|月/i.test(leftNear) && !/Y|年/i.test(leftNear.slice(-6));
          if (isBirth) {
            mapped = isDay ? 'dobDay' : 'dobMonth';
          } else {
            mapped = isDay || /M\b|月/.test(leftNear.slice(-8)) ? 'todayDay' : 'todayMonth';
          }
          detectedLabel = `${effectiveLeft || aboveNear || 'Date'} Part`;
        }
      } else if (isFatherRow || isMotherRow) {
        const prefix = isMotherRow ? 'mother' : 'father';
        // Check tight column header directly above this cell first
        const tightColHeader = aboveWide.toLowerCase();
        if (/relationship|关系/.test(tightColHeader) && slot.xPct < 18) {
          mapped = isMotherRow ? 'motherRelation' : 'sponsorRelation';
          detectedLabel = `${isMotherRow ? 'Mother' : 'Father'} Relationship`;
        } else if (/age|年龄/.test(tightColHeader) && slot.xPct >= 28 && slot.xPct < 36) {
          mapped = `${prefix}Age`;
          detectedLabel = `${isMotherRow ? "Mother's" : "Father's"} Age`;
        } else if (/occup|职业/.test(tightColHeader)) {
          mapped = `${prefix}Occupation`;
          detectedLabel = `${isMotherRow ? "Mother's" : "Father's"} Occupation`;
        } else if (/tel|phone|电话/.test(tightColHeader)) {
          mapped = `${prefix}Phone`;
          detectedLabel = `${isMotherRow ? "Mother's" : "Father's"} Tel`;
        } else if (/email|wechat|邮箱/.test(tightColHeader)) {
          mapped = `${prefix}Email`;
          detectedLabel = `${isMotherRow ? "Mother's" : "Father's"} Email / WeChat`;
        } else if (/address|地址/.test(tightColHeader)) {
          mapped = `${prefix}Address`;
          detectedLabel = `${isMotherRow ? "Mother's" : "Father's"} Address`;
        } else if (/name|姓名/.test(tightColHeader)) {
          mapped = `${prefix}Name`;
          detectedLabel = `${isMotherRow ? "Mother's" : "Father's"} Name`;
        } else {
          const leftKey = effectiveLeft ? heuristicFieldMap(effectiveLeft) : 'custom';
          mapped = leftKey !== 'custom' ? leftKey : heuristicFieldMap(contextCombo);
          detectedLabel = effectiveLeft.slice(0, 48) || slot.detectedLabel;
        }
      } else if (inEmergencyBlock) {
        const emCtx = `${effectiveLeft || cleanLeft}`.toLowerCase();
        if (/relationship|关系/.test(emCtx)) {
          mapped = 'sponsorRelation';
          detectedLabel = 'Emergency Contact Relationship';
        } else if (/tel|phone|电话/.test(emCtx)) {
          mapped = 'fatherPhone';
          detectedLabel = 'Emergency Contact Tel';
        } else if (/email|wechat|邮箱/.test(emCtx)) {
          mapped = 'fatherEmail';
          detectedLabel = 'Emergency Contact Email / WeChat';
        } else if (/name|姓名/.test(emCtx)) {
          mapped = 'fatherName';
          detectedLabel = 'Emergency Contact Name';
        } else {
          const leftKey = effectiveLeft ? heuristicFieldMap(effectiveLeft) : 'custom';
          mapped = leftKey !== 'custom' ? leftKey : heuristicFieldMap(contextCombo);
        }
      } else {
        const leftKey = effectiveLeft ? heuristicFieldMap(effectiveLeft) : 'custom';
        const aboveKey = leftKey === 'custom' && aboveTight ? heuristicFieldMap(aboveTight) : 'custom';
        const candidateMap =
          leftKey !== 'custom'
            ? leftKey
            : aboveKey !== 'custom'
            ? aboveKey
            : heuristicFieldMap(contextCombo);
        if (candidateMap !== 'custom') {
          mapped = candidateMap;
        }
        detectedLabel =
          effectiveLeft.slice(0, 48) ||
          aboveTight.slice(0, 48) ||
          (inside ? `Field ("${inside.slice(0, 32)}")` : aboveNear.slice(0, 48)) ||
          slot.detectedLabel;
      }

      // Collapse multi-line wrapped highlights inside the SAME narrow table cell so text is not stamped 2-3x
      if (mapped !== 'custom' && mapped !== 'clearMask' && !mapped.startsWith('checkbox')) {
        const maxWrapSpanY = isFatherRow || isMotherRow || inEducationTable ? 3.4 : 2.4;
        const primaryMatch = enriched.find((prev, prevIdx) => {
          if (prev.page !== slot.page) return false;
          if (prev.mappedFieldKey !== mapped) return false;
          if (slot.yPct <= prev.yPct || slot.yPct - prev.yPct > maxWrapSpanY) return false;
          const overlapX =
            Math.min(prev.xPct + prev.wPct, slotRight) - Math.max(prev.xPct, slot.xPct);
          if (overlapX <= 0.5) return false;
          // Only collapse when there isn't a brand-new field label immediately to the left of this line
          const prevLeft = slotCleanLefts[prevIdx] || '';
          const sameCellLeft = !cleanLeft || cleanLeft === prevLeft || isFatherRow || isMotherRow || inEducationTable;
          return sameCellLeft;
        });

        if (primaryMatch) {
          const minX = Math.min(primaryMatch.xPct, slot.xPct);
          const maxX = Math.max(primaryMatch.xPct + primaryMatch.wPct, slotRight);
          primaryMatch.xPct = Number(minX.toFixed(2));
          primaryMatch.wPct = Number((maxX - minX).toFixed(2));
          mapped = 'clearMask';
          detectedLabel = `Wrapped Line Continuation (${inside || 'Clear'})`;
        }
      }

      slotCleanLefts.push(cleanLeft);
      enriched.push({
        ...slot,
        detectedLabel,
        mappedFieldKey: mapped,
      });
    }

    return enriched;
  } catch {
    return slots;
  }
}

export async function autoDetectOfflineFormSpotsWithAI(params: {
  fileFormat: OfflineFormFormat;
  fileBuffer: Buffer;
  mimeType: string;
  fileName: string;
  docxPlainText?: string;
  fillPrompt?: string;
}): Promise<OfflineFormSlot[]> {
  if (params.fileFormat === 'docx') {
    const parsedDocx = await parseDocxFormStructure(params.fileBuffer);
    if (!parsedDocx.plainTextSummary.trim() || !process.env.GEMINI_API_KEY) {
      return parsedDocx.suggestedSlots;
    }

    const userPromptBlock = params.fillPrompt?.trim()
      ? `\nMANDATORY USER FILLING PROMPT (Prioritize these exact instructions when selecting locators and mapping keys):\n"""\n${params.fillPrompt.trim()}\n"""\n`
      : '';

    const wordHighlightCount = parsedDocx.suggestedSlots.filter(
      (s) => s.highlightSource === 'word_highlight'
    ).length;
    const isHighlightDrivenTemplate =
      wordHighlightCount >= 6 && !params.fillPrompt?.trim();

    const preDetectedSummary =
      parsedDocx.suggestedSlots.length > 0
        ? `\nPre-detected slots (${
            isHighlightDrivenTemplate
              ? 'HIGHLIGHT-MARKED FORM — refine/fix ONLY ambiguous/"custom" pre-detected slots below, NEVER add extra unhighlighted fields like agency permanent addresses, MALISHAEDU referees, hobbies, or unhighlighted study durations!'
              : 'refine/fix these if needed AND add EVERY other missing fillable/replaceable field in the form'
          }):\n${JSON.stringify(
            parsedDocx.suggestedSlots.map((s) => ({
              docxLocator: s.docxLocator,
              detectedLabel: s.detectedLabel,
              mappedFieldKey: s.mappedFieldKey,
              docxLabelPrefix: s.docxLabelPrefix || '',
              docxTargetText: s.docxTargetText || '',
            })),
            null,
            2
          )}\n`
        : '';

    const docxPrompt = `You are an expert Word (.docx) Application Form analyzer. Inspect this ENTIRE Word University Application Form ("${params.fileName}") and identify EVERY spot where student portfolio data must be typed, replaced, or photo-embedded WITHOUT altering the document's layout/structure.
${userPromptBlock}
IMPORTANT PERMANENT RULES FOR EXACT IN-PLACE WORD TYPING:
1. Scan EVERY paragraph [p:N], table cell [t:T:r:R:c:C], and multi-paragraph cell sub-line {p:0="...", p:1="..."} (which can be targeted precisely as "t:T:r:R:c:C:p:P").
2. ${
      isHighlightDrivenTemplate
        ? 'THIS TEMPLATE ALREADY USES YELLOW HIGHLIGHTS: Focus STRICTLY on the pre-detected yellow-highlighted slots and portrait photo boxes. Do NOT add slots for unhighlighted fixed agency addresses (e.g. City:GUANGZHOU), unhighlighted referee blocks (MALISHAEDU), unhighlighted checkboxes, or unhighlighted bottom study durations.'
        : 'Identify ALL fillable spots—whether Yellow highlighted "(HIGHLIGHTED)" / "[WORD_HIGHLIGHT]", Underlined tab/space blanks marked "[___]" (preserve "docxLabelPrefix" before each blank and set "docxTargetText": "__UNDERLINE_BLANK__#1", etc. per occurrence order on that line!), Empty cells "<EMPTY>" next to a label, trailing colons, Underscored blanks "____", or Old/sample typed student values.'
    }
   - DATE FIELDS (MANDATORY): ALWAYS split Date of Birth, Valid Until / Passport Expiry, and Study Duration into Year/Month/Day parts matching the exact template units (e.g. "__BEFORE_UNIT__:月#1", "__BEFORE_UNIT__:日#1", "__BEFORE_UNIT__:年#1", or "YYYY Y MM M DD D"). Map "Date / 日期" -> "todayDate" ("todayDmy" for DD/MM/YYYY, "todayYmdSlash" for YYYY/MM/DD, "todayYmdSpacedUnits" for YYYY /Y MM /M DD/D, or "todayYear"/"todayMonth"/"todayDay" for split 年Y/月M/日D cells).
   - BEIHANG 5-FORM RULES:
     * Financial Guarantor Declaration: "as the sponsor of [X]" -> "fullName" (Student), "I, [X], do hereby declare" -> "fatherName" (Father/Sponsor), "act as sponsor for [X]" -> "fullName" (Student).
     * Integrity Commitment Letter: "Type & No. of Identity Document / 身份证件类型及号码" -> "passportNumber"; "Date / 日期" -> "todayDmy".
     * Guardian's Letter of Guarantee: Part 1 "guardian for the [X] student" -> "fullName" (Student), "Mr./Miss [X]" -> "fatherName" (Father/Guardian); Part 2 Guardian's Personal Information -> Father's Name ("fatherName"), Sex ("sponsorGenderCheckText"), DOB ("fatherDobYear"/"fatherDobMonth"/"fatherDobDay"), Nationality ("nationality"), Relation ("sponsorRelation"), Tel/Mobile ("fatherPhone"), E-mail ("fatherEmail"), split Date ("todayYear"/"todayMonth"/"todayDay").
     * Recommendation for Admission: Student Name occurrences -> "fullName", Age ("18 years old") -> "studentAge", Passport No -> "passportNumber", Date -> "todayYmdSlash".
   - LNPU (Liaoning Petrochemical University / 辽宁石油化工大学) RULES:
     * Page 1 Authorization Letter: Parent/Guardian Name ("本人 [X]" / "本人正式授权 [X]" / "I, [X]" / "I authorize [X]") -> "fatherName", Parent/Guardian ID or Passport No -> "fatherIdOrPassport", Nationality -> "nationality", Child/Student Name ("我的子女 [X]" / "my child [X]") -> "fullName", Student Passport No -> "passportNumber", Study Duration -> "studyStartYear"/"studyStartMonth"/"studyStartDay" and "studyEndYear"/"studyEndMonth"/"studyEndDay".
     * Page 2 Date & Tables: "签署日期 Date" -> "todayDate", Section I "一、家长信息 Parent Information" -> Father/Sponsor fields ("fatherName", "fatherIdOrPassport", "fatherGender", "fatherNationality", "sponsorRelation", "fatherPhone", "fatherEmail", "fatherAddress"), Section II "二、学生信息 Student Information" -> Student fields ("fullName", "passportNumber", "dateOfBirth", "gender").
   - PHOTO BOXES: "(PHOTO_BOX_VMERGE)", "[FLOATING_PHOTO_FRAME]", "(HAS_EMBEDDED_PHOTO)", or "Photo/照片" cells -> mappedFieldKey: "studentPhoto", docxReplaceMode: "photo". NEVER map "(VMERGE_CONT)" cells or empty top-right photo boxes to surname or any text!
3. MANDATORY MAPPING RULES:
   - NEVER map Emergency Contact ("紧急联系人") or Sponsor to refereeName / refereeTitle (MALISHAEDU / AGENT). Always map Emergency Contact Name -> "fatherName", Relationship -> "sponsorRelation", Tel -> "fatherPhone", Email/WeChat -> "fatherEmail". Only "推荐人 / Information of Referees" uses referee* keys.
   - Inside "Source of Financial Support / 经济担保人或机构": map Father's Work Unit/Employer & Tel -> "fatherOrganization" & "fatherPhone", and Mother's Work Unit/Employer & Tel -> "motherOrganization" & "motherPhone".
   - ALWAYS map "最后学历 / Highest Academic Degree Obtained" -> "seniorHighStatus", "邮寄地址 / Mailing Address" or "如不一致请写明 / If inconsistent, please specify" -> "address", "母语 / Native Language" -> "nativeLanguage". Leave "教派(sect)" unmapped.
   - CHECKBOXES: Keep highlighted Gender ("genderCheckText"/"sponsorGenderCheckText"), Marital Status ("maritalCheckText"), and English Proficiency ("englishCheckText") checkboxes; leave unhighlighted checkboxes (like HSK) untouched unless explicitly requested in MANDATORY USER FILLING PROMPT!
   - NEVER map static university footers ("admissions@", ".edu.cn", "Website:", "sjzmc.cn") or "Studied/Worked in China -> No" lines or "申请人保证 / Notes" (except the highlighted "日期Date:" inside the affirmation box -> "todayDate").
   - NEVER overwrite pre-detected split-date or "[___]" slots with generic single-cell text.
${preDetectedSummary}
Catalog of canonical field keys:
${CATALOG_PROMPT_LIST}

--- Full DOCX Structure ---
${parsedDocx.plainTextSummary.slice(0, 26000)}

Return STRICT JSON ONLY:
{
  "spots": [
    {
      "docxLocator": "t:0:r:0:c:1:p:0",
      "docxLabelPrefix": "姓(Family name)：",
      "docxTargetText": "PAULA",
      "docxReplaceMode": "replace_after_label",
      "detectedLabel": "Surname / Family Name",
      "mappedFieldKey": "surname",
      "confidence": 0.96
    }
  ]
}`;
    let respText = '';
    try {
      respText = await callGeminiJsonWithQuotaFallback(
        [{ text: docxPrompt }],
        `detect_docx_full_${params.fileName}_${parsedDocx.plainTextSummary.length}`
      );
    } catch (err) {
      if (isGeminiQuotaError(err) || (err instanceof Error && err.message === 'QUOTA_COOLDOWN')) {
        return parsedDocx.suggestedSlots;
      }
      throw err;
    }
    const parsed = safeParseJson<{
      spots?: Array<{
        docxLocator?: string;
        docxLabelPrefix?: string;
        docxTargetText?: string;
        docxReplaceMode?: OfflineFormSlot['docxReplaceMode'];
        detectedLabel?: string;
        mappedFieldKey?: string;
        confidence?: number;
      }>;
    }>(respText, {});

    const allowCheckboxes = Boolean(params.fillPrompt && /(?:checkbox|check\s*box|tick\b|☑|打勾|勾选)/i.test(params.fillPrompt));
    const aiSpots: OfflineFormSlot[] = (parsed.spots || [])
      .filter((s) => typeof s.docxLocator === 'string' && s.docxLocator.trim().length > 0)
      .filter((s) => !isUniversityStaticContactText(`${s.detectedLabel || ''} ${s.docxLabelPrefix || ''} ${s.docxTargetText || ''}`))
      .filter((s) => allowCheckboxes || (!(s.mappedFieldKey || '').startsWith('checkbox') && s.mappedFieldKey !== 'genderCheckText' && s.docxReplaceMode !== 'checkbox'))
      .map((s, idx) => {
        const loc = s.docxLocator!.trim();
        const label = (s.detectedLabel || `Field ${idx + 1}`).trim();
        let key =
          s.mappedFieldKey && VALID_FIELD_KEYS.has(s.mappedFieldKey)
            ? s.mappedFieldKey
            : heuristicFieldMap(label);
        if (!allowCheckboxes && (key.startsWith('checkbox') || key === 'genderCheckText')) {
          key = 'custom';
        }
        return {
          id: `slot_${loc}_${idx}`,
          page: 1,
          xPct: 0,
          yPct: 0,
          wPct: 0,
          hPct: 0,
          docxLocator: loc,
          docxLabelPrefix: s.docxLabelPrefix?.trim() || undefined,
          docxTargetText: s.docxTargetText?.trim() || undefined,
          docxReplaceMode: s.docxReplaceMode || undefined,
          detectedLabel: label,
          mappedFieldKey: key,
          confidence: typeof s.confidence === 'number' ? s.confidence : 0.92,
          highlightSource: 'ai_detected' as const,
        };
      })
      .filter((s) => s.mappedFieldKey !== 'custom' || Boolean(params.fillPrompt?.trim()));

    if (aiSpots.length === 0) {
      return parsedDocx.suggestedSlots;
    }

    // Merge: keep all deterministic split-date, [___], photo, and :hl: spots with highest priority, then add unique AI refinements
    const merged: OfflineFormSlot[] = parsedDocx.suggestedSlots.map((slot) => ({ ...slot }));
    const coveredSig = new Set(
      parsedDocx.suggestedSlots.map(
        (s) => `${(s.docxLocator || '').replace(/:hl:\d+$/, '').replace(/:p:\d+$/, '')}|${s.mappedFieldKey}`
      )
    );
    const coveredExactLoc = new Set(parsedDocx.suggestedSlots.map((s) => s.docxLocator || ''));
    const hasSplitPartsOnLoc = new Set(
      parsedDocx.suggestedSlots
        .filter((s) => (s.docxTargetText || '').startsWith('__BEFORE_UNIT__:'))
        .map((s) => s.docxLocator || '')
    );
    const isSplitDateKey = (k: string) =>
      /^(?:dob|dobYear|dobMonth|dobDay|dobDmy|dateOfBirth|passportExpiry|passportIssue|fatherDob|studyStart|studyEnd|seniorHighStart|seniorHighEnd)/i.test(
        k
      );

    const coveredNarrativeParaLocs = new Set(
      parsedDocx.suggestedSlots
        .filter((s) => {
          const loc = s.docxLocator || '';
          if (!loc) return false;
          const countForLoc = parsedDocx.suggestedSlots.filter((x) => x.docxLocator === loc).length;
          return countForLoc >= 3;
        })
        .map((s) => s.docxLocator || '')
    );

    for (const ai of aiSpots) {
      const aiLoc = ai.docxLocator || '';
      const existingSlot = merged.find((m) => m.docxLocator === aiLoc);
      if (existingSlot) {
        // Refine existing slot ONLY when existing slot was unresolved ('custom') and AI found a valid canonical key
        if (existingSlot.mappedFieldKey === 'custom' && ai.mappedFieldKey !== 'custom') {
          existingSlot.mappedFieldKey = ai.mappedFieldKey;
          if (ai.detectedLabel) existingSlot.detectedLabel = ai.detectedLabel;
        }
        continue;
      }
      if (coveredNarrativeParaLocs.has(aiLoc)) {
        continue;
      }
      if (isHighlightDrivenTemplate && ai.mappedFieldKey !== 'studentPhoto') {
        // Highlight-driven forms (>=6 Word highlights): NEVER inject extra unhighlighted fields!
        continue;
      }
      const baseLoc = aiLoc.replace(/:hl:\d+$/, '').replace(/:p:\d+$/, '');
      if (
        hasSplitPartsOnLoc.has(aiLoc) &&
        !(ai.docxTargetText || '').startsWith('__BEFORE_UNIT__:') &&
        isSplitDateKey(ai.mappedFieldKey)
      ) {
        continue;
      }
      if (coveredSig.has(`${baseLoc}|${ai.mappedFieldKey}`)) continue;
      if (
        coveredExactLoc.has(aiLoc) &&
        !ai.docxTargetText?.startsWith('__BEFORE_UNIT__:') &&
        !ai.docxTargetText?.startsWith('__UNDERLINE_BLANK__')
      ) {
        const existingSameLoc = merged.some(
          (m) =>
            m.docxLocator === aiLoc &&
            (m.docxLabelPrefix === ai.docxLabelPrefix ||
              m.docxReplaceMode === 'photo' ||
              m.mappedFieldKey === ai.mappedFieldKey)
        );
        if (existingSameLoc) continue;
      }
      merged.push(ai);
    }

    return merged;
  }

  if (params.fileFormat === 'pdf') {
    try {
      const exactHighlights = await extractYellowHighlightsFromPdf(params.fileBuffer);
      if (exactHighlights.length >= 2) {
        return analyzeOfflineFormSlotsWithAI({
          ...params,
          slots: exactHighlights,
        });
      }
    } catch (err) {
      console.warn('PDF vector yellow-highlight inspection fallback to full vision scan:', err);
    }
  }

  const normalizedMime =
    params.mimeType === 'image/jpg'
      ? 'image/jpeg'
      : params.mimeType || (params.fileFormat === 'pdf' ? 'application/pdf' : 'image/png');

  const userPromptBlock = params.fillPrompt?.trim()
    ? `\nMANDATORY USER FILLING PROMPT (Follow these exact instructions with highest priority when choosing which spots to detect and how to map/label them):\n"""\n${params.fillPrompt.trim()}\n"""\n`
    : '';

  const prompt = `Inspect this University Application Form ("${params.fileName}") across ALL pages and detect EVERY spot where student-specific information should be entered or replaced:
1. YELLOW-HIGHLIGHTED text or boxes (including example/previous student text highlighted in yellow such as Name, Nationality, Date parts, Passport No., Address, Phone, Education table rows, Family table rows, Study Major, Study Period).
2. Empty fillable lines, underscored spaces (____), empty table cells, and Applicant Photo frames (top-right photo box -> studentPhoto).
${userPromptBlock}
Map each detected spot by analyzing the printed heading/label right BEFORE or ABOVE it (English, Chinese, or bilingual) to the best key from this catalog:
${CATALOG_PROMPT_LIST}

Return STRICT JSON ONLY:
{
  "spots": [
    {
      "page": 1,
      "xPct": 28.5,
      "yPct": 16.0,
      "wPct": 24.0,
      "hPct": 2.6,
      "detectedLabel": "Applicant Name (姓名)",
      "mappedFieldKey": "fullName",
      "confidence": 0.94
    }
  ]
}
Guidelines:
- xPct, yPct are percentage coordinates (0-100) of the TOP-LEFT corner of the HIGHLIGHTED VALUE / BLANK SPACE itself (NOT the static printed label before it!).
- wPct, hPct are the width and height percentage covering that yellow-highlighted value or blank writable area cleanly.
- If a date is split across multiple slots (Date of Birth or Valid Until / Passport Expiry), emit separate spots for Year, Month, Day (e.g., dobYear/dobMonth/dobDay, passportExpiryYear/passportExpiryMonth/passportExpiryDay).
- NEVER map Emergency Contact ("紧急联系人") or Sponsor to refereeName / refereeTitle (MALISHAEDU/AGENT); map Emergency Contact to fatherName, sponsorRelation, fatherPhone, fatherEmail.
- Map Highest Academic Degree Obtained -> seniorHighStatus, Mailing Address -> address, Native Language -> nativeLanguage. Leave 教派(sect) unmapped.
- Do NOT auto-detect or modify checkboxes (☐/□) unless explicitly requested in MANDATORY USER FILLING PROMPT.
- Detect up to 80 spots across all pages (skip instruction-only pages like Application Introduction).`;

  let respText = '';
  try {
    respText = await callGeminiJsonWithQuotaFallback(
      [
        { text: prompt },
        {
          inlineData: {
            mimeType: normalizedMime,
            data: params.fileBuffer.toString('base64'),
          },
        },
      ],
      `detect_vision_${params.fileName}`
    );
  } catch (err) {
    if (isGeminiQuotaError(err) || (err instanceof Error && err.message === 'QUOTA_COOLDOWN')) {
      return [];
    }
    throw err;
  }

  const parsed = safeParseJson<{
    spots?: Array<{
      page?: number;
      xPct?: number;
      yPct?: number;
      wPct?: number;
      hPct?: number;
      detectedLabel?: string;
      mappedFieldKey?: string;
      confidence?: number;
    }>;
  }>(respText, {});

  const allowCheckboxesVision = Boolean(
    params.fillPrompt && /(?:checkbox|check\s*box|tick\b|☑|打勾|勾选)/i.test(params.fillPrompt)
  );

  return (parsed.spots || [])
    .filter(
      (s) =>
        typeof s.xPct === 'number' &&
        typeof s.yPct === 'number' &&
        typeof s.wPct === 'number' &&
        typeof s.hPct === 'number'
    )
    .filter(
      (s) =>
        allowCheckboxesVision ||
        (!(s.mappedFieldKey || '').startsWith('checkbox') && s.mappedFieldKey !== 'genderCheckText')
    )
    .map((s, idx) => {
      const label = (s.detectedLabel || `Field ${idx + 1}`).trim();
      let key =
        s.mappedFieldKey && VALID_FIELD_KEYS.has(s.mappedFieldKey)
          ? s.mappedFieldKey
          : heuristicFieldMap(label);
      if (!allowCheckboxesVision && (key.startsWith('checkbox') || key === 'genderCheckText')) {
        key = 'custom';
      }
      return {
        id: `slot_ai_${Date.now()}_${idx}`,
        page: Math.max(1, Math.round(s.page || 1)),
        xPct: Math.max(0, Math.min(98, s.xPct!)),
        yPct: Math.max(0, Math.min(98, s.yPct!)),
        wPct: Math.max(3, Math.min(95, s.wPct!)),
        hPct: Math.max(1.8, Math.min(25, s.hPct!)),
        detectedLabel: label,
        mappedFieldKey: key,
        confidence: typeof s.confidence === 'number' ? s.confidence : 0.88,
        highlightSource: 'ai_detected' as const,
      };
    });
}

export interface StudentPortfolioFillContext {
  fullName: string;
  surname: string;
  givenName: string;
  passportNumber: string;
  passportIssueDate: string;
  passportExpiryDate: string;
  nationality: string;
  placeOfBirth: string;
  dateOfBirth: string;
  phone: string;
  email: string;
  address: string;
  profileExt: PortfolioExtendedProfile;
  targetUniversity: string;
  targetMajor: string;
}

function computeAgeFromDob(dobStr: string): string {
  const m = (dobStr || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return '';
  const yr = Number(m[1]);
  const mo = Number(m[2]);
  const dy = Number(m[3]);
  const now = new Date();
  let age = now.getUTCFullYear() - yr;
  if (now.getUTCMonth() + 1 < mo || (now.getUTCMonth() + 1 === mo && now.getUTCDate() < dy)) {
    age--;
  }
  return age > 0 && age < 120 ? String(age) : '';
}

function inferNativeLanguage(countryOrNat: string): string {
  const s = (countryOrNat || '').toUpperCase();
  if (/TANZANIA/.test(s)) return 'SWAHILI';
  if (/AFGHAN/.test(s)) return 'DARI / PASHTO';
  if (/GUINEA|SENEGAL|IVORY|CAMEROON|CONGO|MALI|BENIN|TOGO|NIGER|BURKINA|GABON|CHAD|FRANCE|FRENCH/.test(s)) return 'FRENCH';
  if (/MOROCCO|MOROCCAN|LIBYA|EGYPT|SUDAN|YEMEN|SYRIA|IRAQ|SAUDI|JORDAN|TUNIS|ALGER|OMAN|UAE|PALESTIN/.test(s)) return 'ARABIC';
  if (/ETHIOPIA/.test(s)) return 'AMHARIC';
  if (/SOMALI/.test(s)) return 'SOMALI';
  if (/RWANDA/.test(s)) return 'KINYARWANDA';
  if (/BANGLADESH/.test(s)) return 'BENGALI';
  if (/PAKISTAN/.test(s)) return 'URDU';
  if (/IRAN|PERSIA/.test(s)) return 'PERSIAN';
  if (/THAI/.test(s)) return 'THAI';
  if (/INDONESIA/.test(s)) return 'INDONESIAN';
  if (/VIETNAM/.test(s)) return 'VIETNAMESE';
  if (/TURK/.test(s)) return 'TURKISH';
  if (/RUSSIA/.test(s)) return 'RUSSIAN';
  if (/NIGERIA|GHANA|KENYA|ZAMBIA|ZIMBABWE|LIBERIA|SIERRA LEONE|MALAWI|UGANDA|USA|UK|CANADA|AUSTRALIA/.test(s)) return 'ENGLISH';
  if (/INDIA/.test(s)) return 'HINDI';
  if (/NEPAL/.test(s)) return 'NEPALI';
  if (/MYANMAR|BURM/.test(s)) return 'BURMESE';
  if (/CAMBODIA/.test(s)) return 'KHMER';
  return '';
}

export async function resolveOfflineFormValuesForStudent(
  slots: OfflineFormSlot[],
  ctx: StudentPortfolioFillContext,
  fieldOverrides?: Record<string, string>,
  fillPrompt?: string
): Promise<Record<string, string>> {
  const ov = fieldOverrides || {};
  const mergedCtx = applyFieldOverridesToContext(ctx, ov);

  const senior = mergedCtx.profileExt.educationHistory[0] || {
    universityName: '',
    studyDuration: '',
    major: '',
    educationStatus: 'SENIOR HIGH',
  };
  const junior = mergedCtx.profileExt.educationHistory[1] || {
    universityName: '',
    studyDuration: '',
    major: '',
    educationStatus: 'JUNIOR HIGH',
  };
  const father = mergedCtx.profileExt.familyMembers[0] || {
    relation: 'FATHER',
    name: '',
    occupation: '',
    organization: '',
    dateOfBirth: '',
    idOrPassportNumber: '',
  };
  const mother = mergedCtx.profileExt.familyMembers[1] || {
    relation: 'MOTHER',
    name: '',
    occupation: '',
    organization: '',
    dateOfBirth: '',
    idOrPassportNumber: '',
  };

  const today = new Date().toISOString().slice(0, 10);
  const [todayYear, todayMonth, todayDay] = today.split('-');
  const todayDmy = `${todayDay}/${todayMonth}/${todayYear}`;
  const todayYmdSlash = `${todayYear}/${todayMonth}/${todayDay}`;
  const todayYmdSpacedUnits = `${todayYear} /Y  ${todayMonth} /M  ${todayDay}/D`;

  const dobMatch = (mergedCtx.dateOfBirth || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  const dobYear = dobMatch?.[1] || '';
  const dobMonth = dobMatch?.[2] || '';
  const dobDay = dobMatch?.[3] || '';
  const dobDmy = dobMatch ? `${dobDay}-${dobMonth}-${dobYear}` : mergedCtx.dateOfBirth;

  const ppIssMatch = (mergedCtx.passportIssueDate || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  const passportIssueYear = ppIssMatch?.[1] || '';
  const passportIssueMonth = ppIssMatch?.[2] || '';
  const passportIssueDay = ppIssMatch?.[3] || '';

  const ppExpMatch = (mergedCtx.passportExpiryDate || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  const passportExpiryYear = ppExpMatch?.[1] || '';
  const passportExpiryMonth = ppExpMatch?.[2] || '';
  const passportExpiryDay = ppExpMatch?.[3] || '';

  const fDobMatch = (father.dateOfBirth || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  const fatherDobYear = fDobMatch?.[1] || '';
  const fatherDobMonth = fDobMatch?.[2] || '';
  const fatherDobDay = fDobMatch?.[3] || '';

  const toTitleCaseWords = (raw: string): string =>
    (raw || '')
      .trim()
      .toLowerCase()
      .replace(/\b[a-z]/g, (c) => c.toUpperCase());

  const genderNorm = (mergedCtx.profileExt.gender || '').trim().toUpperCase();
  const genderTitleCase = genderNorm.startsWith('F')
    ? 'Female'
    : genderNorm.startsWith('M')
    ? 'Male'
    : '';
  const genderCheckText = genderNorm.startsWith('F')
    ? '[ ] Male  [X] Female'
    : genderNorm.startsWith('M')
    ? '[X] Male  [ ] Female'
    : '';
  const sponsorIsFemale = /MOTHER|MOM|FEMALE/i.test(father.relation || '');
  const sponsorGenderCheckText = sponsorIsFemale
    ? '[ ] Male  [X] Female'
    : '[X] Male  [ ] Female';

  const maritalNorm = (mergedCtx.profileExt.maritalStatus || 'SINGLE').trim().toUpperCase();
  const maritalCheckText = maritalNorm.includes('MARRIED')
    ? '[ ] Single  [X] Married'
    : '[X] Single  [ ] Married';

  const eng = mergedCtx.profileExt.englishProficiency;
  let englishCheckText = '';
  let englishScore = '';
  if (eng && (eng.detected || eng.testType || eng.overallScore)) {
    const t = (eng.testType || eng.testName || '').toUpperCase();
    if (t.includes('TOEFL')) englishCheckText = 'TOEFL';
    else if (t.includes('IELTS')) englishCheckText = 'IELTS';
    else if (t === 'OTHER') englishCheckText = `OTHER:${(eng.testName || 'OTHER').trim()}`;
    else if (t) englishCheckText = `OTHER:${t}`;
    englishScore = (eng.overallScore || '').trim();
  }

  const majorLower = (mergedCtx.targetMajor || '').toLowerCase();
  const isMaster = /master|msc|ma\b|mba|meng/.test(majorLower);
  const isPhd = /phd|doctor/.test(majorLower);
  const isBachelor = !isMaster && !isPhd;

  const intakeYear = Number(todayMonth) >= 7 ? Number(todayYear) + 1 : Number(todayYear);
  const studyYears = isPhd ? 4 : isMaster ? 3 : 4;
  const studyStartYearVal = ov.studyStartYear?.trim() || String(intakeYear);
  const studyStartMonthVal = ov.studyStartMonth?.trim() || '09';
  const studyStartDayVal = ov.studyStartDay?.trim() || '01';
  const studyEndYearVal = ov.studyEndYear?.trim() || String(intakeYear + studyYears);
  const studyEndMonthVal = ov.studyEndMonth?.trim() || '07';
  const studyEndDayVal =
    ov.studyEndDay?.trim() ||
    (() => {
      const y = Number(studyEndYearVal);
      const m = Number(studyEndMonthVal);
      if (y >= 1900 && m >= 1 && m <= 12) {
        return String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0');
      }
      return '31';
    })();

  const rawPob = (mergedCtx.placeOfBirth || '').trim();
  const pobParts = rawPob
    .split(/[,，/]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  const resolvedCountry = (
    mergedCtx.profileExt.country ||
    mergedCtx.profileExt.addressCountry ||
    mergedCtx.nationality ||
    ''
  ).trim();
  const birthCity =
    ov.birthCity?.trim() ||
    (pobParts.length >= 2 ? pobParts[0] : mergedCtx.profileExt.addressCity || pobParts[0] || '');
  const birthCountry =
    ov.birthCountry?.trim() ||
    (pobParts.length >= 2
      ? pobParts[pobParts.length - 1]
      : mergedCtx.profileExt.country || mergedCtx.profileExt.addressCountry || '');

  const work1 = mergedCtx.profileExt.workExperience?.[0];
  const work2 = mergedCtx.profileExt.workExperience?.[1];
  const currentInstitution =
    ov.currentInstitution?.trim() ||
    senior.universityName?.trim() ||
    work1?.company?.trim() ||
    '';

  const findExtraFamilyMember = (rolePattern: RegExp) =>
    mergedCtx.profileExt.familyMembers.find((m) => rolePattern.test(m.relation || ''));
  const spouse = findExtraFamilyMember(/spouse|wife|husband|配偶/i);
  const sister = findExtraFamilyMember(/sister|姐妹|姐姐|妹妹/i);
  const brother = findExtraFamilyMember(/brother|兄弟|哥哥|弟弟/i);

  const hasFatherRecord = Boolean(father.name?.trim());
  const fatherPhoneVal = ov.fatherPhone?.trim() || father.phone || (hasFatherRecord ? mergedCtx.phone : '');
  const fatherEmailVal = ov.fatherEmail?.trim() || father.email || (hasFatherRecord ? mergedCtx.email : '');
  const fatherContactCombined = [fatherPhoneVal, fatherEmailVal].filter(Boolean).join(' & ');

  const hasMotherRecord = Boolean(mother.name?.trim());
  const motherPhoneVal = ov.motherPhone?.trim() || mother.phone || (hasMotherRecord ? mergedCtx.phone : '');
  const motherEmailVal = ov.motherEmail?.trim() || mother.email || (hasMotherRecord ? mergedCtx.email : '');
  const motherContactCombined = [motherPhoneVal, motherEmailVal].filter(Boolean).join(' & ');

  const refProfile = mergedCtx.profileExt.referee;
  const runtimeRef = getRuntimeCrmConfig().referee;
  const refereeNameVal = refProfile?.name || runtimeRef.name || DEFAULT_REFEREE_PROFILE.name;
  const refereeInstVal =
    refProfile?.institution || runtimeRef.institution || DEFAULT_REFEREE_PROFILE.institution;
  const refereeTitleVal =
    refProfile?.title || runtimeRef.title || DEFAULT_REFEREE_PROFILE.title;
  const refereePhoneVal =
    refProfile?.phone || runtimeRef.phone || DEFAULT_REFEREE_PROFILE.phone;
  const refereeEmailVal =
    refProfile?.email || runtimeRef.email || DEFAULT_REFEREE_PROFILE.email;
  const refereeAddressVal =
    refProfile?.address || runtimeRef.address || DEFAULT_REFEREE_PROFILE.address;
  const refereeContactCombined = [refereePhoneVal, refereeEmailVal].filter(Boolean).join(' & ');
  const refereeNationalityVal =
    ov.refereeNationality?.trim() ||
    (refProfile as { nationality?: string } | undefined)?.nationality ||
    (/malisha|\+880/i.test(`${refereeNameVal} ${refereeInstVal} ${refereePhoneVal}`)
      ? 'BANGLADESHI'
      : '');

  const buildCombinedMemberContact = (m?: { phone?: string; email?: string }) =>
    m ? [m.phone || '', m.email || ''].filter(Boolean).join(' & ') : '';

  const directMap: Record<string, string> = {
    fullName: mergedCtx.fullName,
    surname: mergedCtx.surname,
    givenName: mergedCtx.givenName,
    gender: genderNorm,
    genderTitleCase,
    genderCheckText,
    sponsorGenderCheckText,
    maritalCheckText,
    religion: mergedCtx.profileExt.religion,
    maritalStatus: mergedCtx.profileExt.maritalStatus,
    dateOfBirth: mergedCtx.dateOfBirth,
    dobDmy,
    dobYear,
    dobMonth,
    dobDay,
    studentAge: computeAgeFromDob(mergedCtx.dateOfBirth),
    placeOfBirth: mergedCtx.placeOfBirth,
    birthCity,
    birthCountry,
    nationality: mergedCtx.nationality,
    country: resolvedCountry,
    countryTitleCase: toTitleCaseWords(resolvedCountry),
    nativeLanguage:
      ov.nativeLanguage?.trim() ||
      inferNativeLanguage(resolvedCountry),
    currentOccupation: mergedCtx.profileExt.currentOccupation || 'STUDENT',
    currentInstitution,
    drugHistory: mergedCtx.profileExt.drugHistory || 'NO',
    physicalStatus: mergedCtx.profileExt.physicalStatus || 'HEALTHY',
    studentPhoto: 'AUTO_PHOTO',
    address: mergedCtx.address,
    addressCountry: mergedCtx.profileExt.addressCountry || mergedCtx.profileExt.country,
    addressProvince: mergedCtx.profileExt.addressProvince || '',
    addressCity: mergedCtx.profileExt.addressCity || birthCity,
    addressZip: mergedCtx.profileExt.addressZip,
    email: mergedCtx.email,
    phone: mergedCtx.phone,
    passportNumber: mergedCtx.passportNumber,
    passportIssueDate: mergedCtx.passportIssueDate,
    passportIssueYear,
    passportIssueMonth,
    passportIssueDay,
    passportExpiryDate: mergedCtx.passportExpiryDate,
    passportExpiryYear,
    passportExpiryMonth,
    passportExpiryDay,
    targetUniversity: mergedCtx.targetUniversity,
    targetMajor: mergedCtx.targetMajor,
    studyStartYear: studyStartYearVal,
    studyStartMonth: studyStartMonthVal,
    studyStartDay: studyStartDayVal,
    studyEndYear: studyEndYearVal,
    studyEndMonth: studyEndMonthVal,
    studyEndDay: studyEndDayVal,
    studyStartMmYyyy: `${studyStartMonthVal}-${studyStartYearVal}`,
    studyEndMmYyyy: `${studyEndMonthVal}-${studyEndYearVal}`,
    seniorHighSchool: senior.universityName,
    seniorHighDuration: senior.studyDuration,
    seniorHighStartYear: (senior.studyDuration || '').match(/(\d{4})[-/.]\d{1,2}/)?.[1] || '',
    seniorHighStartMonth: ((senior.studyDuration || '').match(/\d{4}[-/.](\d{1,2})/)?.[1] || '').padStart(2, '0').replace(/^00$/, ''),
    seniorHighEndYear: (senior.studyDuration || '').match(/(?:to|至|-|~|—)\s*(\d{4})[-/.]\d{1,2}/i)?.[1] || '',
    seniorHighEndMonth: ((senior.studyDuration || '').match(/(?:to|至|-|~|—)\s*\d{4}[-/.](\d{1,2})/i)?.[1] || '').padStart(2, '0').replace(/^00$/, ''),
    seniorHighMajor: senior.major,
    seniorHighStatus:
      senior.educationStatus && !/^(GRADUATED|COMPLETED)$/i.test(senior.educationStatus.trim())
        ? senior.educationStatus
        : 'SENIOR HIGH',
    seniorHighDiploma: senior.diplomaReceived || 'HIGH SCHOOL DIPLOMA',
    englishCheckText,
    englishScore,
    juniorHighSchool: junior.universityName,
    juniorHighDuration: junior.studyDuration,
    juniorHighMajor: junior.major,
    juniorHighStatus: junior.educationStatus || 'JUNIOR HIGH',
    educationAchievement: ov.educationAchievement?.trim() || '',
    workExp1Duration: work1?.duration?.trim() || '',
    workExp1Company: work1?.company?.trim() || '',
    workExp1Work: work1?.workEngaged?.trim() || '',
    workExp1Position: work1?.position?.trim() || '',
    workExp1Achievements: work1?.achievements?.trim() || '',
    workExp2Duration: work2?.duration?.trim() || '',
    workExp2Company: work2?.company?.trim() || '',
    workExp2Work: work2?.workEngaged?.trim() || '',
    workExp2Position: work2?.position?.trim() || '',
    workExp2Achievements: work2?.achievements?.trim() || '',
    chineseStudyCity: ov.chineseStudyCity?.trim() || '',
    chineseStudyCountry: ov.chineseStudyCountry?.trim() || '',
    chineseStudyDuration: ov.chineseStudyDuration?.trim() || '',
    refereeName: refereeNameVal,
    refereeNationality: refereeNationalityVal,
    refereeInstitution: refereeInstVal,
    refereeTitle: refereeTitleVal,
    refereePhone: refereePhoneVal,
    refereeEmail: refereeEmailVal,
    refereeContactCombined,
    refereeAddress: refereeAddressVal,
    financialSupporterName:
      mergedCtx.profileExt.financialSupport?.supporterName || father.name,
    financialSupporterRelation:
      mergedCtx.profileExt.financialSupport?.relation || father.relation || 'FATHER',
    financialSupporterOccupation:
      mergedCtx.profileExt.financialSupport?.occupation ||
      father.occupation ||
      (hasFatherRecord ? 'BUSINESSMAN' : ''),
    financialSupporterWorkUnit:
      mergedCtx.profileExt.financialSupport?.workUnit ||
      father.organization ||
      (hasFatherRecord ? 'PERSONAL BUSINESS' : ''),
    financialSupporterPhone:
      mergedCtx.profileExt.financialSupport?.phone || fatherPhoneVal,
    financialSupporterEmail:
      mergedCtx.profileExt.financialSupport?.email || fatherEmailVal,
    financialSupporterAddress:
      mergedCtx.profileExt.financialSupport?.address ||
      father.address ||
      (hasFatherRecord ? mergedCtx.address : ''),
    sponsorRelation: father.relation || 'FATHER',
    fatherName: father.name,
    fatherGender:
      ov.fatherGender?.trim().toUpperCase() ||
      (hasFatherRecord ? (sponsorIsFemale ? 'FEMALE' : 'MALE') : ''),
    fatherNationality: hasFatherRecord
      ? ov.fatherNationality?.trim() || mergedCtx.nationality
      : '',
    fatherAge: ov.fatherAge?.trim() || computeAgeFromDob(father.dateOfBirth),
    fatherOccupation: father.occupation || (hasFatherRecord ? 'BUSINESSMAN' : ''),
    fatherOrganization: father.organization || (hasFatherRecord ? 'PERSONAL BUSINESS' : ''),
    fatherDob: father.dateOfBirth,
    fatherDobYear,
    fatherDobMonth,
    fatherDobDay,
    fatherIdOrPassport: father.idOrPassportNumber,
    fatherPhone: fatherPhoneVal,
    fatherEmail: fatherEmailVal,
    fatherContactCombined,
    fatherAddress: ov.fatherAddress?.trim() || father.address || (hasFatherRecord ? mergedCtx.address : ''),
    motherRelation: 'MOTHER',
    motherName: mother.name,
    motherNationality: hasMotherRecord
      ? ov.motherNationality?.trim() || mergedCtx.nationality
      : '',
    motherAge: ov.motherAge?.trim() || computeAgeFromDob(mother.dateOfBirth),
    motherOccupation: mother.occupation || (hasMotherRecord ? 'HOUSEWIFE' : ''),
    motherOrganization: mother.organization || (hasMotherRecord ? 'AT HOME' : ''),
    motherDob: mother.dateOfBirth,
    motherIdOrPassport: mother.idOrPassportNumber,
    motherPhone: motherPhoneVal,
    motherEmail: motherEmailVal,
    motherContactCombined,
    motherAddress: ov.motherAddress?.trim() || mother.address || (hasMotherRecord ? mergedCtx.address : ''),
    spouseName: spouse?.name?.trim() || '',
    spouseAge: spouse?.name ? computeAgeFromDob(spouse.dateOfBirth) : '',
    spouseOrganization: spouse?.organization?.trim() || '',
    spouseOccupation: spouse?.occupation?.trim() || '',
    spouseContactCombined: spouse?.name ? buildCombinedMemberContact(spouse) : '',
    sisterName: sister?.name?.trim() || '',
    sisterAge: sister?.name ? computeAgeFromDob(sister.dateOfBirth) : '',
    sisterOrganization: sister?.organization?.trim() || '',
    sisterOccupation: sister?.occupation?.trim() || '',
    sisterContactCombined: sister?.name ? buildCombinedMemberContact(sister) : '',
    brotherName: brother?.name?.trim() || '',
    brotherAge: brother?.name ? computeAgeFromDob(brother.dateOfBirth) : '',
    brotherOrganization: brother?.organization?.trim() || '',
    brotherOccupation: brother?.occupation?.trim() || '',
    brotherContactCombined: brother?.name ? buildCombinedMemberContact(brother) : '',
    checkboxMale: genderNorm.startsWith('M') ? 'CHECKED' : '',
    checkboxFemale: genderNorm.startsWith('F') ? 'CHECKED' : '',
    checkboxSponsorMale: sponsorIsFemale ? '' : 'CHECKED',
    checkboxSponsorFemale: sponsorIsFemale ? 'CHECKED' : '',
    checkboxSingle: maritalNorm.includes('SINGLE') ? 'CHECKED' : '',
    checkboxMarried: maritalNorm.includes('MARRIED') ? 'CHECKED' : '',
    checkboxBachelor: isBachelor ? 'CHECKED' : '',
    checkboxMaster: isMaster ? 'CHECKED' : '',
    checkboxPhd: isPhd ? 'CHECKED' : '',
    todayDate: today,
    todayDmy,
    todayYmdSlash,
    todayYmdSpacedUnits,
    todayYear,
    todayMonth,
    todayDay,
    clearMask: '',
  };

  for (const [k, v] of Object.entries(ov)) {
    if (k in directMap && typeof v === 'string' && v.trim() !== '') {
      directMap[k] = v.trim();
    }
  }

  const result: Record<string, string> = {};
  const customSlots: OfflineFormSlot[] = [];

const FULL_ISO_DATE_FIELD_KEYS = new Set([
  'dateOfBirth',
  'passportIssueDate',
  'passportExpiryDate',
  'fatherDob',
  'motherDob',
  'todayDate',
]);

function formatIsoDateForSlotLabel(val: string, slot: OfflineFormSlot): string {
  const m = (val || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return val;
  const [, y, mo, d] = m;
  const sample = (slot.docxTargetText || '').trim();
  const cjkUnitM = sample.match(
    /^\d{4}(\s*年\s*(?:\/\s*(?:YY|Y)?)?)(\s*)\d{1,2}(\s*月\s*(?:\/\s*(?:MM|M)?)?)(\s*)\d{1,2}(\s*日\s*(?:\/\s*(?:DD|D)?)?)$/i
  );
  if (cjkUnitM) {
    return `${y}${cjkUnitM[1]}${cjkUnitM[2] || ' '}${mo}${cjkUnitM[3]}${cjkUnitM[4] || ' '}${d}${cjkUnitM[5]}`;
  }
  if (/^\d{4}\s*\/\s*Y\s+\d{1,2}\s*\/\s*M\s+\d{1,2}\s*\/\s*D$/i.test(sample)) {
    return `${y} /Y  ${mo} /M  ${d}/D`;
  }
  if (/^\d{4}\/\d{2}\/\d{2}$/.test(sample)) return `${y}/${mo}/${d}`;
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(sample)) return `${d}/${mo}/${y}`;
  if (/^\d{2}-\d{2}-\d{4}$/.test(sample)) return `${d}-${mo}-${y}`;
  if (/^\d{4}\.\d{2}\.\d{2}$/.test(sample)) return `${y}.${mo}.${d}`;

  const labelCtx = `${slot.detectedLabel || ''} ${slot.docxLabelPrefix || ''} ${slot.formatHint || ''}`.toLowerCase();
  if (/\/\s*y.*\/\s*m.*\/\s*d/i.test(labelCtx)) return `${y} /Y  ${mo} /M  ${d}/D`;
  if (/yyyy\s*\/\s*mm\s*\/\s*dd|date_ymd_slash/.test(labelCtx)) return `${y}/${mo}/${d}`;
  if (/dd\s*\/\s*mm\s*\/\s*yyyy|date_dmy_slash/.test(labelCtx)) return `${d}/${mo}/${y}`;
  if (/mm\s*\/\s*dd\s*\/\s*yyyy|date_mdy_slash/.test(labelCtx)) return `${mo}/${d}/${y}`;
  if (/yyyy\s*\.\s*mm\s*\.\s*dd/.test(labelCtx)) return `${y}.${mo}.${d}`;
  if (/dd\s*\.\s*mm\s*\.\s*yyyy/.test(labelCtx)) return `${d}.${mo}.${y}`;
  if (/dd\s*-\s*mm\s*-\s*yyyy/.test(labelCtx)) return `${d}-${mo}-${y}`;
  if (/yyyy\s*-\s*mm\s*-\s*dd/.test(labelCtx)) return `${y}-${mo}-${d}`;
  return val;
}

function formatDurationForSlotSample(val: string, slot: OfflineFormSlot): string {
  const sample = (slot.docxTargetText || '').trim();
  const sampleM = sample.match(
    /^\d{4}(\s*年\s*(?:\/\s*(?:YY|Y)?)?)(\s*)\d{1,2}(\s*月\s*(?:\/\s*(?:MM|M)?)?)(\s*(?:to|至|-|~|—)\s*)\d{4}(\s*年\s*(?:\/\s*(?:YY|Y)?)?)(\s*)\d{1,2}(\s*月\s*(?:\/\s*(?:MM|M)?)?)$/i
  );
  if (!sampleM) return val;
  const sM = val.match(/(\d{4})[-/.](\d{1,2})/);
  const eM = val.match(/(?:to|至|-|~|—)\s*(\d{4})[-/.](\d{1,2})/i);
  if (!sM || !eM) return val;
  const sY = sM[1];
  const sMo = sM[2].padStart(2, '0');
  const eY = eM[1];
  const eMo = eM[2].padStart(2, '0');
  return `${sY}${sampleM[1]}${sampleM[2] || ' '}${sMo}${sampleM[3]}${sampleM[4]}${eY}${sampleM[5]}${sampleM[6] || ' '}${eMo}${sampleM[7]}`;
}

  for (const slot of slots) {
    if (typeof ov[slot.id] === 'string' && ov[slot.id].trim() !== '') {
      result[slot.id] = ov[slot.id].trim();
      continue;
    }
    if (slot.mappedFieldKey && slot.mappedFieldKey !== 'custom' && slot.mappedFieldKey in directMap) {
      let resolvedVal = (directMap[slot.mappedFieldKey] || '').trim();
      if (resolvedVal && FULL_ISO_DATE_FIELD_KEYS.has(slot.mappedFieldKey)) {
        resolvedVal = formatIsoDateForSlotLabel(resolvedVal, slot);
      } else if (
        resolvedVal &&
        (slot.mappedFieldKey === 'seniorHighDuration' || slot.mappedFieldKey === 'juniorHighDuration')
      ) {
        resolvedVal = formatDurationForSlotSample(resolvedVal, slot);
      }
      if (resolvedVal) {
        result[slot.id] = resolvedVal;
      } else if (slot.mappedFieldKey === 'nativeLanguage') {
        customSlots.push(slot);
      } else {
        result[slot.id] = '';
      }
    } else {
      customSlots.push(slot);
    }
  }

  // Apply deterministic prompt rules first so standard formatting instructions always work offline/without quota
  if (fillPrompt?.trim()) {
    applyDeterministicFillPromptRules(slots, result, directMap, ov, fillPrompt);
  }

  // Run at most ONE consolidated AI call only when custom slots exist OR prompt instructions require nuanced text/overrides
  const needsAiPass =
    process.env.GEMINI_API_KEY &&
    (customSlots.length > 0 || (Boolean(fillPrompt?.trim()) && slots.length > 0));

  if (needsAiPass) {
    try {
      const targetSlots = slots.filter(
        (s) => s.mappedFieldKey !== 'studentPhoto' && s.mappedFieldKey !== 'clearMask'
      );
      if (targetSlots.length > 0) {
        const promptParts: string[] = [];
        if (fillPrompt?.trim()) {
          promptParts.push(
            `You are finalizing a University Offline Application Form using the user's saved filling prompt.`,
            `USER FILLING PROMPT (Apply strictly):`,
            `"""\n${fillPrompt.trim()}\n"""`
          );
        } else {
          promptParts.push(
            `Fill ONLY custom/composite form fields accurately using this student's CRM portfolio.`
          );
        }
        promptParts.push(
          `Rules:`,
          `- Do NOT erase valid auto-filled student values unless the user prompt explicitly says to change, replace, or leave blank.`,
          `- Do NOT modify slots where manualOverride is true.`,
          `- For checkboxes, use "CHECKED" or "".`,
          ``,
          `Student Portfolio JSON:\n${JSON.stringify(directMap, null, 2)}`,
          ``,
          `Slots:\n${JSON.stringify(
            targetSlots
              .filter((s) => fillPrompt?.trim() || customSlots.some((c) => c.id === s.id))
              .map((s) => ({
                id: s.id,
                label: s.detectedLabel,
                mappedFieldKey: s.mappedFieldKey,
                currentValue: result[s.id] ?? '',
                manualOverride: typeof ov[s.id] === 'string' && ov[s.id].trim() !== '',
              })),
            null,
            2
          )}`,
          ``,
          `Return STRICT JSON ONLY:\n{ "values": { "<slotId>": "<final exact string>" } }`
        );

        const respText = await callGeminiJsonWithQuotaFallback(
          [{ text: promptParts.join('\n') }],
          `fill_${slots.length}`
        );
        const parsed = safeParseJson<{ values?: Record<string, string> }>(respText, {});
        for (const s of targetSlots) {
          if (typeof ov[s.id] === 'string' && ov[s.id].trim() !== '') continue;
          const nextVal = parsed.values?.[s.id];
          if (typeof nextVal === 'string') {
            result[s.id] = nextVal.trim();
          }
        }
      }
    } catch (err) {
      if (!isGeminiQuotaError(err) && !(err instanceof Error && err.message === 'QUOTA_COOLDOWN')) {
        console.warn('Prompt-guided fill adjustment skipped:', err instanceof Error ? err.message : String(err));
      }
    }
  }

  return result;
}

function applyDeterministicFillPromptRules(
  slots: OfflineFormSlot[],
  result: Record<string, string>,
  directMap: Record<string, string>,
  ov: Record<string, string>,
  fillPrompt: string
): void {
  const lower = fillPrompt.toLowerCase();
  const wantsUpper = /\b(all\s*caps|uppercase|capital\s*letters?)\b/i.test(fillPrompt);
  const wantsLower = /\b(lowercase|small\s*letters?)\b/i.test(fillPrompt);
  const wantsDmySlash = /\bdd\/mm\/yyyy\b/i.test(fillPrompt);
  const wantsDmyDash = /\bdd-mm-yyyy\b/i.test(fillPrompt);
  const wantsYmdSlash = /\byyyy\/mm\/dd\b/i.test(fillPrompt);
  const motherSponsor = /mother\s+(?:as|is|=)\s+sponsor|use\s+mother\b/i.test(fillPrompt);

  for (const s of slots) {
    if (typeof ov[s.id] === 'string' && ov[s.id].trim() !== '') continue;
    const key = s.mappedFieldKey;
    if (key === 'studentPhoto' || key === 'clearMask' || key.startsWith('checkbox')) continue;

    let val = result[s.id] ?? '';

    if (motherSponsor && (key === 'fatherName' || key === 'sponsorRelation' || /sponsor/i.test(s.detectedLabel))) {
      if (key === 'fatherName' && directMap.motherName) val = directMap.motherName;
      if (key === 'sponsorRelation') val = 'MOTHER';
    }

    if (val && /^\d{4}-\d{2}-\d{2}$/.test(val)) {
      const [y, m, d] = val.split('-');
      if (wantsDmySlash) val = `${d}/${m}/${y}`;
      else if (wantsDmyDash) val = `${d}-${m}-${y}`;
      else if (wantsYmdSlash) val = `${y}/${m}/${d}`;
    }

    if (val && wantsUpper && key !== 'email' && !lower.includes('except email')) {
      val = val.toUpperCase();
    } else if (val && wantsLower && key !== 'passportNumber') {
      val = val.toLowerCase();
    }

    if (
      /\b(leave|keep)\s+(?:signature|remark|remarks|note|notes)\s+(?:blank|empty)\b/i.test(fillPrompt) &&
      /(signature|remark|note)/i.test(s.detectedLabel)
    ) {
      val = '';
    }

    result[s.id] = val;
  }
}

export function createEmptyStudentFillContext(
  targetUniversity = ''
): StudentPortfolioFillContext {
  return {
    fullName: '',
    surname: '',
    givenName: '',
    passportNumber: '',
    passportIssueDate: '',
    passportExpiryDate: '',
    nationality: '',
    placeOfBirth: '',
    dateOfBirth: '',
    phone: '',
    email: '',
    address: '',
    targetUniversity,
    targetMajor: '',
    profileExt: {
      gender: '',
      religion: '',
      maritalStatus: '',
      country: '',
      currentOccupation: '',
      drugHistory: 'NO',
      physicalStatus: 'HEALTHY',
      addressCountry: '',
      addressProvince: '',
      addressCity: '',
      addressZip: '',
      educationHistory: [],
      familyMembers: [],
      referee: { ...(getRuntimeCrmConfig().referee || DEFAULT_REFEREE_PROFILE) },
    },
  };
}

export function applyFieldOverridesToContext(
  base: StudentPortfolioFillContext,
  overrides: Record<string, string>
): StudentPortfolioFillContext {
  const pick = (key: string, fallback: string) =>
    typeof overrides[key] === 'string' && overrides[key].trim() !== ''
      ? overrides[key].trim()
      : fallback;

  const rawSurname = pick('surname', base.surname);
  const rawGiven = pick('givenName', base.givenName);
  let fullName = pick('fullName', base.fullName);
  let surname = rawSurname;
  let givenName = rawGiven;
  if (!fullName && (surname || givenName)) {
    fullName = [surname, givenName].filter(Boolean).join(' ').trim();
  } else if (fullName && (!surname || !givenName)) {
    const parts = fullName.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      if (!surname) surname = parts[0];
      if (!givenName) givenName = parts.slice(1).join(' ');
    } else if (parts.length === 1 && !surname) {
      surname = parts[0];
    }
  }

  const baseSenior = base.profileExt.educationHistory[0] || {
    universityName: '',
    studyDuration: '',
    major: '',
    educationStatus: 'SENIOR HIGH',
  };
  const baseJunior = base.profileExt.educationHistory[1] || {
    universityName: '',
    studyDuration: '',
    major: '',
    educationStatus: 'JUNIOR HIGH',
  };
  const baseFather = base.profileExt.familyMembers[0] || {
    relation: 'FATHER',
    name: '',
    occupation: '',
    organization: '',
    dateOfBirth: '',
    idOrPassportNumber: '',
  };
  const baseMother = base.profileExt.familyMembers[1] || {
    relation: 'MOTHER',
    name: '',
    occupation: '',
    organization: '',
    dateOfBirth: '',
    idOrPassportNumber: '',
  };

  return {
    fullName,
    surname,
    givenName,
    passportNumber: pick('passportNumber', base.passportNumber),
    passportIssueDate: pick('passportIssueDate', base.passportIssueDate),
    passportExpiryDate: pick('passportExpiryDate', base.passportExpiryDate),
    nationality: pick('nationality', base.nationality),
    placeOfBirth: pick('placeOfBirth', base.placeOfBirth),
    dateOfBirth: pick('dateOfBirth', base.dateOfBirth),
    phone: pick('phone', base.phone),
    email: pick('email', base.email),
    address: pick('address', base.address),
    targetUniversity: pick('targetUniversity', base.targetUniversity),
    targetMajor: pick('targetMajor', base.targetMajor),
    profileExt: {
      ...base.profileExt,
      gender: pick('gender', base.profileExt.gender),
      religion: pick('religion', base.profileExt.religion),
      maritalStatus: pick('maritalStatus', base.profileExt.maritalStatus),
      country: pick('country', base.profileExt.country),
      currentOccupation: pick('currentOccupation', base.profileExt.currentOccupation),
      drugHistory: pick('drugHistory', base.profileExt.drugHistory || 'NO'),
      physicalStatus: pick('physicalStatus', base.profileExt.physicalStatus || 'HEALTHY'),
      addressCountry: pick('addressCountry', base.profileExt.addressCountry),
      addressProvince: pick('addressProvince', base.profileExt.addressProvince || ''),
      addressCity: pick('addressCity', base.profileExt.addressCity),
      addressZip: pick('addressZip', base.profileExt.addressZip),
      educationHistory: [
        {
          universityName: pick('seniorHighSchool', baseSenior.universityName),
          studyDuration: pick('seniorHighDuration', baseSenior.studyDuration),
          major: pick('seniorHighMajor', baseSenior.major),
          educationStatus: pick('seniorHighStatus', baseSenior.educationStatus || 'SENIOR HIGH'),
          diplomaReceived: pick('seniorHighDiploma', baseSenior.diplomaReceived || ''),
        },
        {
          universityName: pick('juniorHighSchool', baseJunior.universityName),
          studyDuration: pick('juniorHighDuration', baseJunior.studyDuration),
          major: pick('juniorHighMajor', baseJunior.major),
          educationStatus: pick('juniorHighStatus', baseJunior.educationStatus || 'JUNIOR HIGH'),
          diplomaReceived: baseJunior.diplomaReceived || '',
        },
      ],
      familyMembers: [
        {
          relation: pick('sponsorRelation', baseFather.relation || 'FATHER'),
          name: pick('fatherName', baseFather.name),
          occupation: pick('fatherOccupation', baseFather.occupation),
          organization: pick('fatherOrganization', baseFather.organization),
          dateOfBirth: pick('fatherDob', baseFather.dateOfBirth),
          idOrPassportNumber: pick('fatherIdOrPassport', baseFather.idOrPassportNumber),
          phone: pick('fatherPhone', baseFather.phone || base.phone),
          email: pick('fatherEmail', baseFather.email || base.email),
          address: pick('fatherAddress', baseFather.address || base.address),
        },
        {
          relation: 'MOTHER',
          name: pick('motherName', baseMother.name),
          occupation: pick('motherOccupation', baseMother.occupation),
          organization: pick('motherOrganization', baseMother.organization),
          dateOfBirth: pick('motherDob', baseMother.dateOfBirth),
          idOrPassportNumber: pick('motherIdOrPassport', baseMother.idOrPassportNumber),
          phone: pick('motherPhone', baseMother.phone || base.phone),
          email: pick('motherEmail', baseMother.email || base.email),
          address: pick('motherAddress', baseMother.address || base.address),
        },
        ...base.profileExt.familyMembers.slice(2),
      ],
      workExperience: base.profileExt.workExperience,
      referee: {
        name: pick(
          'refereeName',
          base.profileExt.referee?.name ||
            getRuntimeCrmConfig().referee.name ||
            DEFAULT_REFEREE_PROFILE.name
        ),
        institution: pick(
          'refereeInstitution',
          base.profileExt.referee?.institution ||
            getRuntimeCrmConfig().referee.institution ||
            DEFAULT_REFEREE_PROFILE.institution
        ),
        title: pick(
          'refereeTitle',
          base.profileExt.referee?.title ||
            getRuntimeCrmConfig().referee.title ||
            DEFAULT_REFEREE_PROFILE.title
        ),
        phone: pick(
          'refereePhone',
          base.profileExt.referee?.phone ||
            getRuntimeCrmConfig().referee.phone ||
            DEFAULT_REFEREE_PROFILE.phone
        ),
        email: pick(
          'refereeEmail',
          base.profileExt.referee?.email ||
            getRuntimeCrmConfig().referee.email ||
            DEFAULT_REFEREE_PROFILE.email
        ),
        address: pick(
          'refereeAddress',
          base.profileExt.referee?.address ||
            getRuntimeCrmConfig().referee.address ||
            DEFAULT_REFEREE_PROFILE.address
        ),
      },
      financialSupport: {
        supporterName: pick(
          'financialSupporterName',
          base.profileExt.financialSupport?.supporterName || pick('fatherName', baseFather.name)
        ),
        relation: pick(
          'financialSupporterRelation',
          base.profileExt.financialSupport?.relation || 'FATHER'
        ),
        occupation: pick(
          'financialSupporterOccupation',
          base.profileExt.financialSupport?.occupation ||
            pick('fatherOccupation', baseFather.occupation)
        ),
        workUnit: pick(
          'financialSupporterWorkUnit',
          base.profileExt.financialSupport?.workUnit ||
            pick('fatherOrganization', baseFather.organization)
        ),
        phone: pick(
          'financialSupporterPhone',
          base.profileExt.financialSupport?.phone || pick('fatherPhone', baseFather.phone || base.phone)
        ),
        email: pick(
          'financialSupporterEmail',
          base.profileExt.financialSupport?.email || pick('fatherEmail', baseFather.email || base.email)
        ),
        address: pick(
          'financialSupporterAddress',
          base.profileExt.financialSupport?.address ||
            pick('fatherAddress', baseFather.address || base.address)
        ),
      },
    },
  };
}

const DERIVED_TO_CANONICAL_KEY: Record<string, string> = {
  dobDmy: 'dateOfBirth',
  dobYear: 'dateOfBirth',
  dobMonth: 'dateOfBirth',
  dobDay: 'dateOfBirth',
  studentAge: 'dateOfBirth',
  birthCity: 'placeOfBirth',
  birthCountry: 'placeOfBirth',
  currentInstitution: 'seniorHighSchool',
  passportIssueYear: 'passportIssueDate',
  passportIssueMonth: 'passportIssueDate',
  passportIssueDay: 'passportIssueDate',
  passportExpiryYear: 'passportExpiryDate',
  passportExpiryMonth: 'passportExpiryDate',
  passportExpiryDay: 'passportExpiryDate',
  fatherNationality: 'nationality',
  fatherGender: 'sponsorRelation',
  fatherContactCombined: 'fatherPhone',
  fatherDobYear: 'fatherDob',
  fatherDobMonth: 'fatherDob',
  fatherDobDay: 'fatherDob',
  fatherAge: 'fatherDob',
  fatherEmail: 'email',
  fatherAddress: 'address',
  motherNationality: 'nationality',
  motherContactCombined: 'motherPhone',
  motherAge: 'motherDob',
  motherEmail: 'email',
  motherAddress: 'address',
  refereeContactCombined: 'refereePhone',
  genderTitleCase: 'gender',
  countryTitleCase: 'country',
  genderCheckText: 'gender',
  sponsorGenderCheckText: 'sponsorRelation',
  maritalCheckText: 'maritalStatus',
  checkboxMale: 'gender',
  checkboxFemale: 'gender',
  checkboxSponsorMale: 'sponsorRelation',
  checkboxSponsorFemale: 'sponsorRelation',
  checkboxSingle: 'maritalStatus',
  checkboxMarried: 'maritalStatus',
  checkboxBachelor: 'targetMajor',
  checkboxMaster: 'targetMajor',
  checkboxPhd: 'targetMajor',
};

const AUTO_SKIP_KEYS = new Set([
  'clearMask',
  'todayDate',
  'todayDmy',
  'todayYmdSlash',
  'todayYmdSpacedUnits',
  'todayYear',
  'todayMonth',
  'todayDay',
  'targetUniversity',
  'seniorHighStatus',
  'juniorHighStatus',
  'motherRelation',
  'studyStartYear',
  'studyStartMonth',
  'studyStartDay',
  'studyEndYear',
  'studyEndMonth',
  'studyEndDay',
  'englishCheckText',
  'englishScore',
  'educationAchievement',
  'workExp1Duration',
  'workExp1Company',
  'workExp1Work',
  'workExp1Position',
  'workExp1Achievements',
  'workExp2Duration',
  'workExp2Company',
  'workExp2Work',
  'workExp2Position',
  'workExp2Achievements',
  'chineseStudyCity',
  'chineseStudyCountry',
  'chineseStudyDuration',
  'refereeNationality',
  'spouseName',
  'spouseAge',
  'spouseOrganization',
  'spouseOccupation',
  'spouseContactCombined',
  'sisterName',
  'sisterAge',
  'sisterOrganization',
  'sisterOccupation',
  'sisterContactCombined',
  'brotherName',
  'brotherAge',
  'brotherOrganization',
  'brotherOccupation',
  'brotherContactCombined',
]);

export interface BundleFieldDescriptor {
  key: string;
  label: string;
  group: string;
  value: string;
  missingInPortfolio: boolean;
  requiredByForms: string[];
}

export function inspectRequiredFieldsForBundle(
  formEntries: Array<{ formTitle: string; slots: OfflineFormSlot[] }>,
  baseCtx?: StudentPortfolioFillContext,
  hasStudentPhoto = false
): BundleFieldDescriptor[] {
  const optionByKey = new Map(OFFLINE_FORM_FIELD_OPTIONS.map((o) => [o.key, o]));
  const needed = new Map<string, Set<string>>();

  for (const entry of formEntries) {
    for (const s of entry.slots) {
      const rawKey = s.mappedFieldKey || 'custom';
      if (AUTO_SKIP_KEYS.has(rawKey)) continue;
      if (rawKey === 'custom') continue;
      const canonical = DERIVED_TO_CANONICAL_KEY[rawKey] || rawKey;
      if (!needed.has(canonical)) needed.set(canonical, new Set());
      needed.get(canonical)!.add(entry.formTitle);
    }
  }

  const rawValues: Record<string, string> = {};
  if (baseCtx) {
    const f = baseCtx.profileExt.familyMembers[0];
    const m = baseCtx.profileExt.familyMembers[1];
    const sh = baseCtx.profileExt.educationHistory[0];
    const jh = baseCtx.profileExt.educationHistory[1];
    Object.assign(rawValues, {
      fullName: baseCtx.fullName,
      surname: baseCtx.surname,
      givenName: baseCtx.givenName,
      gender: baseCtx.profileExt.gender,
      religion: baseCtx.profileExt.religion,
      maritalStatus: baseCtx.profileExt.maritalStatus,
      dateOfBirth: baseCtx.dateOfBirth,
      placeOfBirth: baseCtx.placeOfBirth,
      nationality: baseCtx.nationality,
      country: baseCtx.profileExt.country || baseCtx.nationality,
      nativeLanguage: inferNativeLanguage(baseCtx.profileExt.country || baseCtx.nationality),
      currentOccupation: baseCtx.profileExt.currentOccupation || 'STUDENT',
      drugHistory: baseCtx.profileExt.drugHistory || 'NO',
      physicalStatus: baseCtx.profileExt.physicalStatus || 'HEALTHY',
      studentPhoto: hasStudentPhoto ? 'PHOTO_ATTACHED' : '',
      address: baseCtx.address,
      addressCountry: baseCtx.profileExt.addressCountry || baseCtx.profileExt.country,
      addressProvince: baseCtx.profileExt.addressProvince || '',
      addressCity: baseCtx.profileExt.addressCity,
      addressZip: baseCtx.profileExt.addressZip,
      email: baseCtx.email,
      phone: baseCtx.phone,
      passportNumber: baseCtx.passportNumber,
      passportIssueDate: baseCtx.passportIssueDate,
      passportExpiryDate: baseCtx.passportExpiryDate,
      targetMajor: baseCtx.targetMajor,
      seniorHighSchool: sh?.universityName || '',
      seniorHighDuration: sh?.studyDuration || '',
      seniorHighMajor: sh?.major || '',
      seniorHighDiploma: sh?.diplomaReceived || 'HIGH SCHOOL DIPLOMA',
      juniorHighSchool: jh?.universityName || '',
      juniorHighDuration: jh?.studyDuration || '',
      juniorHighMajor: jh?.major || '',
      refereeName:
        baseCtx.profileExt.referee?.name ||
        getRuntimeCrmConfig().referee.name ||
        DEFAULT_REFEREE_PROFILE.name,
      refereeInstitution:
        baseCtx.profileExt.referee?.institution ||
        getRuntimeCrmConfig().referee.institution ||
        DEFAULT_REFEREE_PROFILE.institution,
      refereeTitle:
        baseCtx.profileExt.referee?.title ||
        getRuntimeCrmConfig().referee.title ||
        DEFAULT_REFEREE_PROFILE.title,
      refereePhone:
        baseCtx.profileExt.referee?.phone ||
        getRuntimeCrmConfig().referee.phone ||
        DEFAULT_REFEREE_PROFILE.phone,
      refereeEmail:
        baseCtx.profileExt.referee?.email ||
        getRuntimeCrmConfig().referee.email ||
        DEFAULT_REFEREE_PROFILE.email,
      refereeAddress:
        baseCtx.profileExt.referee?.address ||
        getRuntimeCrmConfig().referee.address ||
        DEFAULT_REFEREE_PROFILE.address,
      financialSupporterName: baseCtx.profileExt.financialSupport?.supporterName || f?.name || '',
      financialSupporterRelation:
        baseCtx.profileExt.financialSupport?.relation || f?.relation || 'FATHER',
      financialSupporterOccupation:
        baseCtx.profileExt.financialSupport?.occupation || f?.occupation || '',
      financialSupporterWorkUnit:
        baseCtx.profileExt.financialSupport?.workUnit || f?.organization || '',
      financialSupporterPhone:
        baseCtx.profileExt.financialSupport?.phone || f?.phone || baseCtx.phone,
      financialSupporterEmail:
        baseCtx.profileExt.financialSupport?.email || f?.email || baseCtx.email,
      financialSupporterAddress:
        baseCtx.profileExt.financialSupport?.address || f?.address || baseCtx.address,
      sponsorRelation: f?.relation || (f?.name ? 'FATHER' : ''),
      fatherName: f?.name || '',
      fatherDob: f?.dateOfBirth || '',
      fatherOccupation: f?.occupation || '',
      fatherOrganization: f?.organization || '',
      fatherIdOrPassport: f?.idOrPassportNumber || '',
      fatherPhone: f?.phone || (f?.name ? baseCtx.phone : ''),
      fatherEmail: f?.email || (f?.name ? baseCtx.email : ''),
      fatherAddress: f?.address || (f?.name ? baseCtx.address : ''),
      motherName: m?.name || '',
      motherDob: m?.dateOfBirth || '',
      motherOccupation: m?.occupation || '',
      motherOrganization: m?.organization || '',
      motherIdOrPassport: m?.idOrPassportNumber || '',
      motherPhone: m?.phone || (m?.name ? baseCtx.phone : ''),
      motherEmail: m?.email || (m?.name ? baseCtx.email : ''),
      motherAddress: m?.address || (m?.name ? baseCtx.address : ''),
    });
  }

  const orderedCatalogKeys = OFFLINE_FORM_FIELD_OPTIONS.map((o) => o.key).filter((k) =>
    needed.has(k)
  );

  return orderedCatalogKeys.map((key) => {
    const opt = optionByKey.get(key);
    const val = (rawValues[key] || '').trim();
    return {
      key,
      label: opt?.label || key,
      group: opt?.group || 'Other',
      value: val,
      missingInPortfolio: Boolean(baseCtx) && val.length === 0,
      requiredByForms: Array.from(needed.get(key) || []),
    };
  });
}

export async function parseQuickTextToOfflineFieldValues(
  rawText: string,
  targetKeys: string[]
): Promise<Record<string, string>> {
  const cleaned = rawText.trim();
  if (!cleaned) return {};

  const out: Record<string, string> = {};

  if (process.env.GEMINI_API_KEY) {
    try {
      const prompt = `Extract student and sponsor details from this pasted text/notes into exact field keys.
Requested keys: ${targetKeys.join(', ')}

Rules:
- Dates (dateOfBirth, fatherDob, motherDob, passportIssueDate, passportExpiryDate) MUST be normalized to YYYY-MM-DD when possible.
- gender MUST be MALE or FEMALE if detectable.
- nationality in UPPERCASE (e.g. BANGLADESHI, IRANIAN, MOROCCAN).
- If fullName is found without surname/givenName, split or include fullName clearly.
- Only include keys that have a clear value found in the text.

Pasted Text:
"""
${cleaned.slice(0, 8000)}
"""

Return STRICT JSON ONLY:
{ "fields": { "<key>": "<value>" } }`;

      const respText = await callGeminiJsonWithQuotaFallback(
        [{ text: prompt }],
        'quick_text_parse'
      );
      const parsed = safeParseJson<{ fields?: Record<string, string> }>(respText, {});
      for (const [k, v] of Object.entries(parsed.fields || {})) {
        if (typeof v === 'string' && v.trim()) {
          out[k] = v.trim();
        }
      }
      if (Object.keys(out).length > 0) return out;
    } catch {
      // Fall through to deterministic parser
    }
  }

  // Deterministic regex fallback for key:value lines or common patterns
  const emailM = cleaned.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  if (emailM) out.email = emailM[0];

  const phoneM = cleaned.match(/(?:\+?\d[\d\s-]{7,16}\d)/);
  if (phoneM) out.phone = phoneM[0].replace(/\s+/g, '');

  const lines = cleaned.split(/\r?\n|;/).map((l) => l.trim()).filter(Boolean);
  for (const line of lines) {
    const kv = line.match(/^([^:：=]{2,42})\s*[:：=]\s*(.+)$/);
    if (!kv) continue;
    const rawKey = kv[1].trim().toLowerCase();
    const val = kv[2].trim();
    if (!val) continue;
    if (/surname|family\s*name|last\s*name/.test(rawKey)) out.surname = val.toUpperCase();
    else if (/given\s*name|first\s*name/.test(rawKey)) out.givenName = val.toUpperCase();
    else if (/father.*occup|sponsor.*occup/.test(rawKey)) out.fatherOccupation = val.toUpperCase();
    else if (/father.*(org|company)|sponsor.*(org|company)/.test(rawKey))
      out.fatherOrganization = val.toUpperCase();
    else if (/father.*(dob|birth)/.test(rawKey)) out.fatherDob = val;
    else if (/father.*phone|sponsor.*phone/.test(rawKey)) out.fatherPhone = val;
    else if (/father|sponsor\s*name/.test(rawKey)) out.fatherName = val.toUpperCase();
    else if (/mother.*name/.test(rawKey)) out.motherName = val.toUpperCase();
    else if (/relation/.test(rawKey)) out.sponsorRelation = val.toUpperCase();
    else if (/passport/.test(rawKey)) out.passportNumber = val.toUpperCase();
    else if (/nationality/.test(rawKey)) out.nationality = val.toUpperCase();
    else if (/place\s*of\s*birth|birth\s*place/.test(rawKey)) out.placeOfBirth = val.toUpperCase();
    else if (/dob|birth|date\s*of\s*birth/.test(rawKey)) out.dateOfBirth = val;
    else if (/gender|sex/.test(rawKey)) out.gender = val.toUpperCase();
    else if (/religion/.test(rawKey)) out.religion = val.toUpperCase();
    else if (/address/.test(rawKey)) out.address = val;
    else if (/major/.test(rawKey)) out.targetMajor = val;
    else if (/high\s*school|school/.test(rawKey)) out.seniorHighSchool = val;
    else if (/name/.test(rawKey)) out.fullName = val.toUpperCase();
  }

  return out;
}

export interface PortalScanPagePayload {
  url?: string;
  title?: string;
  scannedAt?: string;
  fields?: Array<{ label: string; name?: string; value: string }>;
  tables?: string[][][];
}

export async function normalizePortalScanToPortfolio(params: {
  portalUrl?: string;
  pages: PortalScanPagePayload[];
}): Promise<{
  context: StudentPortfolioFillContext;
  flatOverrides: Record<string, string>;
  portalDomain: string;
  scannedPagesCount: number;
}> {
  const portalUrl = params.portalUrl || params.pages[0]?.url || '';
  let portalDomain = '';
  try {
    if (portalUrl) {
      portalDomain = new URL(/^https?:\/\//i.test(portalUrl) ? portalUrl : `http://${portalUrl}`).hostname;
    }
  } catch {
    portalDomain = portalUrl.slice(0, 60);
  }

  const allLines: string[] = [];
  const deterministicOverrides: Record<string, string> = {};

  for (let pIdx = 0; pIdx < params.pages.length; pIdx++) {
    const page = params.pages[pIdx];
    allLines.push(`=== Page ${pIdx + 1}: ${page.title || page.url || ''} ===`);
    for (const f of page.fields || []) {
      const lbl = (f.label || f.name || '').trim();
      const val = (f.value || '').trim();
      if (!lbl || !val) continue;
      allLines.push(`${lbl}: ${val}`);

      const mappedKey = heuristicFieldMap(`${lbl} ${f.name || ''}`);
      if (mappedKey && mappedKey !== 'custom' && !deterministicOverrides[mappedKey]) {
        deterministicOverrides[mappedKey] = val;
      }
    }
    if (Array.isArray(page.tables)) {
      for (const tbl of page.tables) {
        for (const row of tbl) {
          if (row.length >= 2) {
            allLines.push(row.join(' | '));
          }
        }
      }
    }
  }

  const combinedText = allLines.join('\n').slice(0, 12000);
  const allTargetKeys = OFFLINE_FORM_FIELD_OPTIONS.map((o) => o.key).filter(
    (k) =>
      k !== 'custom' &&
      k !== 'clearMask' &&
      !k.startsWith('checkbox') &&
      !k.startsWith('today')
  );

  let aiOverrides: Record<string, string> = {};
  if (combinedText.trim()) {
    aiOverrides = await parseQuickTextToOfflineFieldValues(combinedText, allTargetKeys);
  }

  const mergedOverrides: Record<string, string> = {
    ...deterministicOverrides,
    ...aiOverrides,
  };

  // Preserve university/domain fallback if not explicitly scraped
  if (!mergedOverrides.targetUniversity && portalDomain) {
    mergedOverrides.targetUniversity = portalDomain;
  }

  const base = createEmptyStudentFillContext(mergedOverrides.targetUniversity || '');
  const context = applyFieldOverridesToContext(base, mergedOverrides);

  return {
    context,
    flatOverrides: mergedOverrides,
    portalDomain,
    scannedPagesCount: params.pages.length,
  };
}

function stripBoldFromRPr(rPrXml: string): string {
  return stripRunHighlightMarkers(rPrXml)
    .replace(/<w:b\b[^>]*\/>/gi, '')
    .replace(/<w:bCs\b[^>]*\/>/gi, '')
    .replace(/<w:b\b[^>]*>[\s\S]*?<\/w:b>/gi, '')
    .replace(/<w:bCs\b[^>]*>[\s\S]*?<\/w:bCs>/gi, '');
}

function extractCleanRPrFromXml(xml: string): string {
  const matches = xml.match(/<w:rPr\b[\s\S]*?<\/w:rPr>/g);
  if (!matches || matches.length === 0) return '';
  let best = '';
  let bestScore = -999;

  for (const rPr of matches) {
    const isBold =
      /<w:b(?:\s+w:val=["'](?:true|1)["']|\s*\/>)/i.test(rPr) ||
      /<w:bCs(?:\s+w:val=["'](?:true|1)["']|\s*\/>)/i.test(rPr);
    const szM = rPr.match(/<w:sz\b[^>]*w:val=["'](\d+)["']/i);
    const szVal = szM ? Number(szM[1]) : 21;
    const asciiM = rPr.match(/w:ascii=["']([^"']+)["']/i);
    const hAnsiM = rPr.match(/w:hAnsi=["']([^"']+)["']/i);
    const fontName = (asciiM?.[1] || hAnsiM?.[1] || '').toLowerCase();
    const isCjkOnlyFont = /^(?:simsun|宋体|simhei|黑体|nsimsun|fangsong|kaiti)$/i.test(fontName);
    const isLatinBodyFont = /^(?:times new roman|calibri|arial|cambria|georgia|tahoma)$/i.test(
      fontName
    );

    const cleaned = stripBoldFromRPr(rPr).trim();
    if (!cleaned || cleaned === '<w:rPr></w:rPr>') continue;

    let score = 0;
    if (!isBold) score += 20;
    if (szVal >= 18 && szVal <= 22) score += 30;
    else if (szVal <= 24) score += 10;
    else if (szVal >= 26) score -= 50; // Reject large heading/title sizes like 14pt (28)
    if (isLatinBodyFont) score += 25;
    else if (isCjkOnlyFont) score -= 15;

    if (score > bestScore) {
      bestScore = score;
      best = cleaned;
    }
  }

  if (!best) return '';
  // Guardrail: never propagate >=13pt (sz>=26) heading font sizes into blank data cells
  const bestSzM = best.match(/<w:sz\b[^>]*w:val=["'](\d+)["']/i);
  if (bestSzM && Number(bestSzM[1]) >= 26) {
    best = best
      .replace(/<w:sz\b[^>]*w:val=["']\d+["'][^>]*\/?>/gi, '<w:sz w:val="21"/>')
      .replace(/<w:szCs\b[^>]*w:val=["']\d+["'][^>]*\/?>/gi, '<w:szCs w:val="21"/>');
  }
  return best;
}

function buildConcatTextFromRuns(maskedXml: string): {
  fullText: string;
  segments: Array<{
    runIdx: number;
    tStartPos: number;
    tEndPos: number;
    textStart: number;
    textEnd: number;
    decoded: string;
    openTag: string;
    closeTag: string;
  }>;
  runs: Array<{ start: number; end: number; xml: string }>;
} {
  const runs: Array<{ start: number; end: number; xml: string }> = [];
  const runRegex = /<w:r\b[\s\S]*?<\/w:r>/g;
  let rm: RegExpExecArray | null;
  while ((rm = runRegex.exec(maskedXml)) !== null) {
    runs.push({ start: rm.index, end: rm.index + rm[0].length, xml: rm[0] });
  }

  const segments: Array<{
    runIdx: number;
    tStartPos: number;
    tEndPos: number;
    textStart: number;
    textEnd: number;
    decoded: string;
    openTag: string;
    closeTag: string;
  }> = [];
  let cursor = 0;
  let fullText = '';

  runs.forEach((run, runIdx) => {
    const tRegex = /(<w:t\b[^>]*>)([\s\S]*?)(<\/w:t>)/g;
    let tm: RegExpExecArray | null;
    while ((tm = tRegex.exec(run.xml)) !== null) {
      const decoded = decodeXmlEntities(tm[2]);
      const textStart = cursor;
      const textEnd = cursor + decoded.length;
      cursor = textEnd;
      fullText += decoded;
      segments.push({
        runIdx,
        tStartPos: run.start + tm.index,
        tEndPos: run.start + tm.index + tm[0].length,
        textStart,
        textEnd,
        decoded,
        openTag: tm[1],
        closeTag: tm[3],
      });
    }
  });

  return { fullText, segments, runs };
}

function spliceTextRangeInMaskedDocxXml(
  maskedXml: string,
  charStart: number,
  charEnd: number,
  newValue: string
): string {
  const { segments, runs } = buildConcatTextFromRuns(maskedXml);
  if (segments.length === 0) return maskedXml;

  const isInsertionAtEnd = charStart === charEnd && charStart >= segments[segments.length - 1].textEnd;
  let inserted = false;
  const affectedRunIndices = new Set<number>();
  const replacements: Array<{ start: number; end: number; text: string }> = [];

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const isLast = i === segments.length - 1;
    const overlaps =
      charEnd > charStart
        ? seg.textEnd > charStart && seg.textStart < charEnd
        : isInsertionAtEnd
        ? isLast
        : seg.textStart <= charStart && charStart <= seg.textEnd;

    if (!overlaps) continue;
    affectedRunIndices.add(seg.runIdx);

    if (!inserted) {
      inserted = true;
      const localStart = Math.max(0, Math.min(seg.decoded.length, charStart - seg.textStart));
      const keepPrefix = seg.decoded.slice(0, localStart);
      const keepSuffix =
        charEnd <= seg.textEnd
          ? seg.decoded.slice(Math.max(localStart, charEnd - seg.textStart))
          : '';
      const combined = keepPrefix + newValue + keepSuffix;
      replacements.push({
        start: seg.tStartPos,
        end: seg.tEndPos,
        text: `<w:t xml:space="preserve">${encodeXmlEntities(combined)}</w:t>`,
      });
    } else if (seg.textEnd > charEnd) {
      const keepSuffix = seg.decoded.slice(Math.max(0, charEnd - seg.textStart));
      replacements.push({
        start: seg.tStartPos,
        end: seg.tEndPos,
        text: keepSuffix
          ? `<w:t xml:space="preserve">${encodeXmlEntities(keepSuffix)}</w:t>`
          : '<w:t></w:t>',
      });
    } else {
      replacements.push({
        start: seg.tStartPos,
        end: seg.tEndPos,
        text: '<w:t></w:t>',
      });
    }
  }

  if (replacements.length === 0) return maskedXml;

  // Apply text node splices back-to-front or sequentially, then strip highlights on modified runs
  let out = '';
  let pos = 0;
  for (const rep of replacements) {
    out += maskedXml.slice(pos, rep.start) + rep.text;
    pos = rep.end;
  }
  out += maskedXml.slice(pos);

  if (affectedRunIndices.size > 0) {
    let runCounter = -1;
    out = out.replace(/<w:r\b[\s\S]*?<\/w:r>/g, (runXml) => {
      runCounter++;
      return affectedRunIndices.has(runCounter) ? stripRunHighlightMarkers(runXml) : runXml;
    });
  }
  return out;
}

function toggleCheckboxSymTagsInXml(
  xml: string,
  evaluateOption: (optText: string) => boolean | null
): { xml: string; toggledCount: number } {
  const symMatches: Array<{ start: number; end: number; tag: string }> = [];
  const symRe = /<w:sym\b[^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = symRe.exec(xml)) !== null) {
    if (isCheckboxSymTag(m[0])) {
      symMatches.push({ start: m.index, end: m.index + m[0].length, tag: m[0] });
    }
  }
  if (symMatches.length === 0) return { xml, toggledCount: 0 };

  let out = '';
  let cursor = 0;
  let toggledCount = 0;

  for (let i = 0; i < symMatches.length; i++) {
    const cur = symMatches[i];
    const pClose = xml.indexOf('</w:p>', cur.end);
    const nextSymStart = i + 1 < symMatches.length ? symMatches[i + 1].start : xml.length;
    const afterBound = pClose >= 0 ? Math.min(pClose, nextSymStart) : nextSymStart;
    const afterText = extractTextFromXmlFragment(xml.slice(cur.end, afterBound)).trim();

    let decision = afterText ? evaluateOption(afterText) : null;
    if (decision === null) {
      const prevSymEnd = i > 0 ? symMatches[i - 1].end : 0;
      const pOpen = xml.lastIndexOf('<w:p', cur.start);
      const beforeBound = Math.max(prevSymEnd, pOpen >= 0 ? pOpen : 0);
      const beforeText = extractTextFromXmlFragment(xml.slice(beforeBound, cur.start)).trim();
      if (beforeText) decision = evaluateOption(beforeText);
    }

    out += xml.slice(cursor, cur.start);
    if (decision !== null) {
      const nextChar = getCheckboxSymToggledChar(cur.tag, decision);
      const updatedTag = /\bw:char=["'][^"']*["']/i.test(cur.tag)
        ? cur.tag.replace(/(\bw:char=["'])[^"']*(["'])/i, `$1${nextChar}$2`)
        : cur.tag.replace(/\/?>$/, (endTok) => ` w:char="${nextChar}"${endTok}`);
      out += updatedTag;
      toggledCount++;
    } else {
      out += cur.tag;
    }
    cursor = cur.end;
  }

  out += xml.slice(cursor);
  return { xml: out, toggledCount };
}

function stripAllCheckboxHighlights(xml: string): string {
  return xml.replace(/<w:rPr\b[\s\S]*?<\/w:rPr>/gi, (rPrXml) => stripRunHighlightMarkers(rPrXml));
}

function toggleCheckboxesInDocxFragment(
  fragmentXml: string,
  slot: OfflineFormSlot,
  newValue: string
): string {
  const { maskedXml, placeholders } = maskXmlSubtrees(fragmentXml, ['w:tbl', 'w:txbxContent']);
  const restoreMasks = (xml: string): string => unmaskXmlSubtrees(xml, placeholders);

  let updated = maskedXml;

  if (slot.mappedFieldKey === 'genderCheckText' || slot.mappedFieldKey === 'sponsorGenderCheckText') {
    const trimmedGender = (newValue || '').trim();
    const femaleChecked =
      /\[X\]\s*(?:Female|女)/i.test(trimmedGender) ||
      (/^(?:female|f|女)$/i.test(trimmedGender) && !/\[X\]\s*Male/i.test(trimmedGender));
    const maleChecked =
      /\[X\]\s*(?:Male|男)/i.test(trimmedGender) ||
      (!femaleChecked && /^(?:male|m|男)$/i.test(trimmedGender));

    if (maleChecked || femaleChecked) {
      const symRes = toggleCheckboxSymTagsInXml(updated, (optText) => {
        if (/女|female/i.test(optText)) return femaleChecked;
        if (/男|\bmale\b/i.test(optText)) return maleChecked;
        return null;
      });
      updated = symRes.xml;
    }

    const { fullText } = buildConcatTextFromRuns(updated);
    const maleM = fullText.match(/([☐□☑☒✔✓■]|\[\s*[xX✓✔ ]?\s*\])\s*(?:男(?:\s*\/\s*Male)?|Male)/i);
    if (maleM && maleM.index !== undefined) {
      const sym = maleM[1];
      const repSym = sym.startsWith('[') ? (maleChecked ? '[X]' : '[ ]') : maleChecked ? '☑' : '☐';
      updated = spliceTextRangeInMaskedDocxXml(
        updated,
        maleM.index,
        maleM.index + sym.length,
        repSym
      );
    }
    const afterMale = buildConcatTextFromRuns(updated).fullText;
    const femaleM = afterMale.match(/([☐□☑☒✔✓■]|\[\s*[xX✓✔ ]?\s*\])\s*(?:女(?:\s*\/\s*Female)?|Female)/i);
    if (femaleM && femaleM.index !== undefined) {
      const sym = femaleM[1];
      const repSym = sym.startsWith('[')
        ? femaleChecked
          ? '[X]'
          : '[ ]'
        : femaleChecked
        ? '☑'
        : '☐';
      updated = spliceTextRangeInMaskedDocxXml(
        updated,
        femaleM.index,
        femaleM.index + sym.length,
        repSym
      );
    } else if (femaleChecked && !/<w:sym\b/i.test(updated)) {
      const bareFemale = afterMale.match(/(?:Female|女)/i);
      if (bareFemale && bareFemale.index !== undefined) {
        updated = spliceTextRangeInMaskedDocxXml(
          updated,
          bareFemale.index,
          bareFemale.index + bareFemale[0].length,
          `☑ ${bareFemale[0]}`
        );
      }
    }
    updated = stripAllCheckboxHighlights(updated);
    return restoreMasks(updated);
  }

  if (slot.mappedFieldKey === 'maritalCheckText') {
    const trimmed = (newValue || '').trim();
    const marriedChecked =
      /\[X\]\s*(?:Married|已婚)/i.test(trimmed) ||
      (/^(?:married|已婚)$/i.test(trimmed) && !/\[X\]\s*(?:Single|单身|未婚)/i.test(trimmed));
    const singleChecked = !marriedChecked;

    const symRes = toggleCheckboxSymTagsInXml(updated, (optText) => {
      if (/已婚|married/i.test(optText)) return marriedChecked;
      if (/单身|未婚|single/i.test(optText)) return singleChecked;
      return null;
    });
    updated = symRes.xml;

    const { fullText } = buildConcatTextFromRuns(updated);
    const singleM = fullText.match(
      /([☐□☑☒✔✓■]|\[\s*[xX✓✔ ]?\s*\])\s*(?:(?:单身|未婚)(?:\s*\/\s*Single)?|Single)/i
    );
    if (singleM && singleM.index !== undefined) {
      const sym = singleM[1];
      const repSym = sym.startsWith('[') ? (singleChecked ? '[X]' : '[ ]') : singleChecked ? '☑' : '☐';
      updated = spliceTextRangeInMaskedDocxXml(
        updated,
        singleM.index,
        singleM.index + sym.length,
        repSym
      );
    }
    const afterSingle = buildConcatTextFromRuns(updated).fullText;
    const marriedM = afterSingle.match(
      /([☐□☑☒✔✓■]|\[\s*[xX✓✔ ]?\s*\])\s*(?:已婚(?:\s*\/\s*Married)?|Married)/i
    );
    if (marriedM && marriedM.index !== undefined) {
      const sym = marriedM[1];
      const repSym = sym.startsWith('[') ? (marriedChecked ? '[X]' : '[ ]') : marriedChecked ? '☑' : '☐';
      updated = spliceTextRangeInMaskedDocxXml(
        updated,
        marriedM.index,
        marriedM.index + sym.length,
        repSym
      );
    }
    updated = stripAllCheckboxHighlights(updated);
    return restoreMasks(updated);
  }

  if (slot.mappedFieldKey === 'englishCheckText') {
    const val = (newValue || '').trim();
    if (!val) {
      updated = stripAllCheckboxHighlights(updated);
      return restoreMasks(updated);
    }
    const isToefl = /^TOEFL$/i.test(val);
    const isIelts = /^IELTS$/i.test(val);
    const isNone = /^NONE$/i.test(val);
    const otherM = val.match(/^OTHER:(.*)$/i);
    const otherLabel = (otherM?.[1] || '').trim();

    const symRes = toggleCheckboxSymTagsInXml(updated, (optText) => {
      if (/\bTOEFL\b/i.test(optText)) return isToefl;
      if (/\bIELTS\b/i.test(optText)) return isIelts;
      if (/other/i.test(optText)) return Boolean(otherM);
      if (/none|无/i.test(optText)) return isNone;
      return null;
    });
    updated = symRes.xml;

    const applyOpt = (re: RegExp, isChecked: boolean, suffixOverride?: string) => {
      const curText = buildConcatTextFromRuns(updated).fullText;
      const m = curText.match(re);
      if (!m || m.index === undefined) return;
      const sym = m[1];
      const repSym = sym.startsWith('[') ? (isChecked ? '[X]' : '[ ]') : isChecked ? '☑' : '☐';
      updated = spliceTextRangeInMaskedDocxXml(updated, m.index, m.index + sym.length, repSym);
      if (suffixOverride && m[2]) {
        const curText2 = buildConcatTextFromRuns(updated).fullText;
        const blankM = curText2.match(/Other\s*[:：]\s*(_{2,})/i);
        if (blankM && blankM.index !== undefined) {
          const uIdx = blankM.index + blankM[0].indexOf(blankM[1]);
          updated = spliceTextRangeInMaskedDocxXml(
            updated,
            uIdx,
            uIdx + blankM[1].length,
            suffixOverride
          );
        }
      }
    };

    applyOpt(/([☐□☑☒✔✓■]|\[\s*[xX✓✔ ]?\s*\])\s*(TOEFL)/i, isToefl);
    applyOpt(/([☐□☑☒✔✓■]|\[\s*[xX✓✔ ]?\s*\])\s*(IELTS)/i, isIelts);
    applyOpt(/([☐□☑☒✔✓■]|\[\s*[xX✓✔ ]?\s*\])\s*(Other)/i, Boolean(otherM), otherLabel);
    applyOpt(/([☐□☑☒✔✓■]|\[\s*[xX✓✔ ]?\s*\])\s*(None|无)/i, isNone);
    updated = stripAllCheckboxHighlights(updated);
    return restoreMasks(updated);
  }

  const shouldCheck = /^(checked|yes|true|1|✓|✔|☑|x)$/i.test((newValue || '').trim());

  // 0. Toggle <w:sym> Wingdings/Wingdings 2 checkbox symbols if present
  {
    const key = slot.mappedFieldKey;
    const optionPattern =
      key === 'checkboxMale' || key === 'checkboxSponsorMale'
        ? /(?:male|\b男\b|男male)/i
        : key === 'checkboxFemale' || key === 'checkboxSponsorFemale'
        ? /(?:female|\b女\b|女female)/i
        : key === 'checkboxSingle'
        ? /(?:single|单身|未婚)/i
        : key === 'checkboxMarried'
        ? /(?:married|已婚)/i
        : key === 'checkboxBachelor'
        ? /(?:bachelor|undergraduate|本科)/i
        : key === 'checkboxMaster'
        ? /(?:master|硕士)/i
        : key === 'checkboxPhd'
        ? /(?:phd|doctor|博士)/i
        : null;
    const symRes = toggleCheckboxSymTagsInXml(updated, (optText) => {
      if (!optionPattern) return shouldCheck;
      return optionPattern.test(optText) ? shouldCheck : null;
    });
    if (symRes.toggledCount > 0) {
      updated = stripAllCheckboxHighlights(symRes.xml);
      return restoreMasks(updated);
    }
  }

  // 1. Toggle Word XML <w14:checkbox> / <w:checkBox> content controls if present
  if (/<w14:checkbox\b|<w:checkBox\b/i.test(updated)) {
    updated = updated
      .replace(
        /(<w14:checked\b[^>]*w14:val=["'])[01](["'])/gi,
        `$1${shouldCheck ? '1' : '0'}$2`
      )
      .replace(/(<w:default\b[^>]*w:val=["'])[01](["'])/gi, `$1${shouldCheck ? '1' : '0'}$2`);
    if (/<w:checked\b/i.test(updated)) {
      updated = updated.replace(
        /<w:checked\b[^>]*\/?>/gi,
        `<w:checked w:val="${shouldCheck ? '1' : '0'}"/>`
      );
    }
  }

  // 2. Toggle Unicode checkbox glyphs (☐ / □ / ☑ / ☒) or [ ] / [X]
  const { fullText } = buildConcatTextFromRuns(updated);
  const cbRegex = /([☐□☑☒✔✓■]|\[\s*[xX✓✔ ]?\s*\])/g;
  const matches = Array.from(fullText.matchAll(cbRegex));
  if (matches.length === 0) {
    return restoreMasks(updated);
  }

  let targetMatch = matches[0];
  if (matches.length > 1) {
    const key = slot.mappedFieldKey;
    const optionPattern =
      key === 'checkboxMale' || key === 'checkboxSponsorMale'
        ? /(?:male|\b男\b)/i
        : key === 'checkboxFemale' || key === 'checkboxSponsorFemale'
        ? /(?:female|\b女\b)/i
        : key === 'checkboxSingle'
        ? /(?:single|单身|未婚)/i
        : key === 'checkboxMarried'
        ? /(?:married|已婚)/i
        : key === 'checkboxBachelor'
        ? /(?:bachelor|undergraduate|本科)/i
        : key === 'checkboxMaster'
        ? /(?:master|硕士)/i
        : key === 'checkboxPhd'
        ? /(?:phd|doctor|博士)/i
        : null;

    if (optionPattern) {
      const found = matches.find((m) => {
        const start = (m.index || 0) + m[0].length;
        const lookAhead = fullText.slice(start, start + 35);
        return optionPattern.test(lookAhead);
      });
      if (found) targetMatch = found;
    }
  }

  if (targetMatch && targetMatch.index !== undefined) {
    const sym = targetMatch[0];
    const replacementSym = sym.startsWith('[')
      ? shouldCheck
        ? '[X]'
        : '[ ]'
      : shouldCheck
      ? '☑'
      : '☐';
    updated = spliceTextRangeInMaskedDocxXml(
      updated,
      targetMatch.index,
      targetMatch.index + sym.length,
      replacementSym
    );
  }

  updated = stripAllCheckboxHighlights(updated);
  return restoreMasks(updated);
}

function ensureRunUnderlineInRunXml(runXml: string): string {
  if (hasRunUnderline(runXml)) return runXml;
  if (/<w:rPr\b[\s\S]*?<\/w:rPr>/i.test(runXml)) {
    return runXml.replace(/<\/w:rPr>/i, '<w:u w:val="single"/></w:rPr>');
  }
  return runXml.replace(/<w:r\b([^>]*)>/i, '<w:r$1><w:rPr><w:u w:val="single"/></w:rPr>');
}

function centerPadForBlank(val: string, blankWidth: number): string {
  const clean = (val || '').trim();
  if (!clean) return clean;
  if (clean.length >= 18) return `\u00A0${clean}\u00A0`;
  const padTotal = Math.max(2, Math.min(8, blankWidth - clean.length));
  const padL = Math.max(1, Math.floor(padTotal / 2));
  const padR = Math.max(1, padTotal - padL);
  return `${'\u00A0'.repeat(padL)}${clean}${'\u00A0'.repeat(padR)}`;
}

function isValidDateUnitOccurrence(fullText: string, idx: number, unit: string): boolean {
  if (idx < 0 || idx >= fullText.length) return false;
  // Single/ASCII date units (Y/M/D) must sit on standalone word boundaries, not inside words like DOB/Male/Year
  if (/^[A-Za-z]+$/.test(unit)) {
    if (/[A-Za-z]/.test(fullText[idx - 1] || '') || /[A-Za-z]/.test(fullText[idx + unit.length] || '')) {
      return false;
    }
  }
  // Never match '日' inside '日期' or unit inside a Chinese word prefix (like '生' before '日')
  if (unit === '日' && fullText[idx + 1] === '期') return false;
  if (idx > 0 && /[\u4e00-\u9fa5]/.test(fullText[idx - 1]) && !/[自至从年月]/.test(fullText[idx - 1])) {
    return false;
  }
  // Never match format headers separated by slashes like '年/月/日'
  if (fullText[idx - 1] === '/' || fullText[idx + unit.length] === '/') return false;
  // Never match a unit inside a printed label right before ':' / '：'
  const lookAhead3 = fullText.slice(idx + unit.length, idx + unit.length + 3);
  if (/^[\s\u00A0]*[:：]/.test(lookAhead3)) return false;
  return true;
}

function replaceCharRangeWithStyledRunInMaskedXml(
  maskedXml: string,
  charStart: number,
  charEnd: number,
  replacementText: string,
  options: { underline?: boolean } = {}
): string {
  const { segments, runs } = buildConcatTextFromRuns(maskedXml);
  if (segments.length === 0) return maskedXml;

  const overlappingSegs = segments.filter((seg) =>
    charEnd > charStart
      ? seg.textEnd > charStart && seg.textStart < charEnd
      : seg.textStart <= charStart && charStart <= seg.textEnd
  );
  if (overlappingSegs.length === 0) return maskedXml;

  const firstSeg = overlappingSegs[0];
  const lastSeg = overlappingSegs[overlappingSegs.length - 1];
  const templateSeg =
    overlappingSegs.find((seg) => seg.decoded.replace(/[\s\u00A0_]/g, '').length > 0) || firstSeg;

  const prefixText = firstSeg.decoded.slice(0, Math.max(0, charStart - firstSeg.textStart));
  const suffixText = lastSeg.decoded.slice(Math.max(0, charEnd - lastSeg.textStart));

  const rPrFirstRaw = runs[firstSeg.runIdx].xml.match(/<w:rPr\b[\s\S]*?<\/w:rPr>/i)?.[0] || '';
  const templateRun = runs[templateSeg.runIdx].xml;
  const rPrRaw = templateRun.match(/<w:rPr\b[\s\S]*?<\/w:rPr>/i)?.[0] || rPrFirstRaw;
  const cleanRPr = stripRunHighlightMarkers(rPrRaw).replace(/<w:rStyle\b[^>]*\/>/gi, '');
  const baseRPrNoUnderline = cleanRPr
    .replace(/<w:u\b[^>]*\/>/gi, '')
    .replace(/<w:u\b[^>]*>[\s\S]*?<\/w:u>/gi, '');

  const valueRPr = options.underline
    ? hasRunUnderline(`<w:r>${cleanRPr}</w:r>`)
      ? cleanRPr
      : baseRPrNoUnderline
      ? baseRPrNoUnderline.replace(/<\/w:rPr>/i, '<w:u w:val="single"/></w:rPr>')
      : '<w:rPr><w:u w:val="single"/></w:rPr>'
    : baseRPrNoUnderline;

  const valueRunXml = replacementText
    ? `<w:r>${valueRPr}<w:t xml:space="preserve">${encodeXmlEntities(replacementText)}</w:t></w:r>`
    : '';

  const affectedRunIndices = new Set(overlappingSegs.map((s) => s.runIdx));
  const replacements: Array<{ start: number; end: number; text: string }> = [];

  for (let i = 0; i < overlappingSegs.length; i++) {
    const seg = overlappingSegs[i];
    if (i === 0 && i === overlappingSegs.length - 1) {
      const prePart = prefixText
        ? `<w:r>${rPrFirstRaw}<w:t xml:space="preserve">${encodeXmlEntities(prefixText)}</w:t></w:r>`
        : '';
      const sufRPr = lastSeg.runIdx === firstSeg.runIdx
        ? rPrFirstRaw
        : runs[lastSeg.runIdx].xml.match(/<w:rPr\b[\s\S]*?<\/w:rPr>/i)?.[0] || rPrFirstRaw;
      const sufPart = suffixText
        ? `<w:r>${sufRPr}<w:t xml:space="preserve">${encodeXmlEntities(suffixText)}</w:t></w:r>`
        : '';
      replacements.push({
        start: runs[seg.runIdx].start,
        end: runs[seg.runIdx].end,
        text: `${prePart}${valueRunXml}${sufPart}`,
      });
    } else if (i === 0) {
      const prePart = prefixText
        ? `<w:r>${rPrFirstRaw}<w:t xml:space="preserve">${encodeXmlEntities(prefixText)}</w:t></w:r>`
        : '';
      replacements.push({
        start: runs[seg.runIdx].start,
        end: runs[seg.runIdx].end,
        text: `${prePart}${valueRunXml}`,
      });
    } else if (i === overlappingSegs.length - 1) {
      const sufRPr = runs[lastSeg.runIdx].xml.match(/<w:rPr\b[\s\S]*?<\/w:rPr>/i)?.[0] || '';
      const sufPart = suffixText
        ? `<w:r>${sufRPr}<w:t xml:space="preserve">${encodeXmlEntities(suffixText)}</w:t></w:r>`
        : '';
      replacements.push({
        start: runs[seg.runIdx].start,
        end: runs[seg.runIdx].end,
        text: sufPart,
      });
    } else {
      replacements.push({
        start: runs[seg.runIdx].start,
        end: runs[seg.runIdx].end,
        text: '',
      });
    }
  }

  // Deduplicate if multiple <w:t> inside same run
  const dedupedByRun = new Map<number, { start: number; end: number; text: string }>();
  for (const r of replacements) {
    if (!dedupedByRun.has(r.start)) {
      dedupedByRun.set(r.start, r);
    }
  }

  let out = '';
  let pos = 0;
  for (const rep of Array.from(dedupedByRun.values()).sort((a, b) => a.start - b.start)) {
    out += maskedXml.slice(pos, rep.start) + rep.text;
    pos = rep.end;
  }
  out += maskedXml.slice(pos);

  if (affectedRunIndices.size === 0) return maskedXml;
  return out;
}

function centerStandaloneTableCellXml(tcXml: string): string {
  let out = tcXml;
  if (/<w:tcPr\b[\s\S]*?<\/w:tcPr>/i.test(out)) {
    if (!/<w:vAlign\b/i.test(out)) {
      out = out.replace(/<\/w:tcPr>/i, '<w:vAlign w:val="center"/></w:tcPr>');
    }
  } else {
    out = out.replace(/<w:tc\b([^>]*)>/i, '<w:tc$1><w:tcPr><w:vAlign w:val="center"/></w:tcPr>');
  }
  out = out.replace(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g, (pXml) => {
    if (/<w:pPr\b[\s\S]*?<\/w:pPr>/i.test(pXml)) {
      if (/<w:jc\b[^>]*w:val=["'](?:center|right|both)["']/i.test(pXml)) return pXml;
      if (/<w:jc\b/i.test(pXml)) {
        return pXml.replace(/<w:jc\b[^>]*\/?>/i, '<w:jc w:val="center"/>');
      }
      return pXml.replace(/<\/w:pPr>/i, '<w:jc w:val="center"/></w:pPr>');
    }
    return pXml.replace(/<w:p\b([^>]*)>/i, '<w:p$1><w:pPr><w:jc w:val="center"/></w:pPr>');
  });
  return out;
}

function replaceTextInsideDocxFragment(
  fragmentXml: string,
  newValue: string,
  slot?: OfflineFormSlot,
  fallbackRPr = ''
): string {
  if (
    slot &&
    (slot.mappedFieldKey.startsWith('checkbox') ||
      slot.mappedFieldKey === 'genderCheckText' ||
      slot.mappedFieldKey === 'sponsorGenderCheckText' ||
      slot.mappedFieldKey === 'maritalCheckText' ||
      slot.mappedFieldKey === 'englishCheckText' ||
      slot.docxReplaceMode === 'checkbox')
  ) {
    return toggleCheckboxesInDocxFragment(fragmentXml, slot, newValue);
  }

  const isOptionalClearableSample =
    !newValue?.trim() &&
    Boolean(
      slot &&
        (slot.highlightSource === 'word_highlight' ||
          slot.mappedFieldKey.startsWith('workExp') ||
          /^(?:spouse|sister|brother)/.test(slot.mappedFieldKey) ||
          (slot.docxTargetText &&
            !slot.docxTargetText.startsWith('__') &&
            !/^[_\s\u00A0]+$/.test(slot.docxTargetText)))
    );

  const isClear =
    slot?.mappedFieldKey === 'clearMask' ||
    slot?.docxReplaceMode === 'clear' ||
    isOptionalClearableSample;

  if (!isClear && (!newValue || newValue.trim() === '')) {
    return fragmentXml;
  }

  const isChineseInlineBlank = Boolean(slot?.mappedFieldKey.startsWith('chineseStudy'));
  const outText = isClear
    ? isChineseInlineBlank
      ? '\u00A0\u00A0\u00A0\u00A0\u00A0\u00A0'
      : ''
    : newValue;
  const safeVal = encodeXmlEntities(outText);
  const { maskedXml, placeholders } = maskXmlSubtrees(fragmentXml, ['w:tbl', 'w:txbxContent']);
  const stripWsRunHighlights = (xml: string): string =>
    xml.replace(/<w:r\b[\s\S]*?<\/w:r>/g, (rXml) =>
      hasWordHighlightMarker(rXml) && extractTextFromXmlFragment(rXml).trim() === ''
        ? stripRunHighlightMarkers(rXml)
        : rXml
    );
  const restoreMasks = (xml: string): string => unmaskXmlSubtrees(xml, placeholders);

  // 0A. Split-date token (__BEFORE_UNIT__:<unit>#<occ>) -> replace only the blank/sample immediately before the nth valid date unit!
  const beforeUnitMatch = slot?.docxTargetText?.match(/^__BEFORE_UNIT__:(.+?)(?:#(\d+))?$/);
  if (beforeUnitMatch) {
    const unit = beforeUnitMatch[1];
    const occ = Math.max(1, Number(beforeUnitMatch[2] || 1));
    const { fullText, segments, runs } = buildConcatTextFromRuns(maskedXml);
    let searchIdx = 0;
    let foundUnitIdx = -1;
    let matchedCount = 0;
    while (searchIdx < fullText.length) {
      const idx = fullText.indexOf(unit, searchIdx);
      if (idx < 0) break;
      searchIdx = idx + unit.length;
      if (!isValidDateUnitOccurrence(fullText, idx, unit)) continue;
      matchedCount++;
      if (matchedCount === occ) {
        foundUnitIdx = idx;
        break;
      }
    }
    if (foundUnitIdx >= 0) {
      let gapStart = foundUnitIdx;
      while (gapStart > 0) {
        const ch = fullText[gapStart - 1];
        if (/[:：年月日自至mMyYdD()（）\[\]]/.test(ch)) break;
        gapStart--;
      }
      const rawGap = fullText.slice(gapStart, foundUnitIdx);
      const trimM = rawGap.match(/([_\s\u00A0\d]*)$/);
      const realGapLen = trimM ? trimM[1].length : 0;
      let spliceFrom = foundUnitIdx - realGapLen;
      let spliceTo = foundUnitIdx;

      const overlappingGapSegs = segments.filter(
        (sg) => sg.textEnd > spliceFrom && sg.textStart < spliceTo
      );
      const underlinedGapSegs = overlappingGapSegs.filter((sg) =>
        hasRunUnderline(runs[sg.runIdx].xml)
      );
      const hadUnderscores = /_{2,}/.test(fullText.slice(spliceFrom, spliceTo));
      const hadUnderline = hadUnderscores || underlinedGapSegs.length > 0;

      // Preserve short un-underlined spacer right after ':' / '至' when template explicitly underlined the blank run
      if (underlinedGapSegs.length > 0) {
        const firstUSeg = underlinedGapSegs[0];
        const lastUSeg = underlinedGapSegs[underlinedGapSegs.length - 1];
        if (
          firstUSeg.textStart > spliceFrom &&
          /^[\s\u00A0]+$/.test(fullText.slice(spliceFrom, firstUSeg.textStart))
        ) {
          const leadingNonU = firstUSeg.textStart - spliceFrom;
          const keepGap = Math.min(leadingNonU, 2);
          spliceFrom = firstUSeg.textStart - Math.max(0, leadingNonU - keepGap);
        }
        if (
          lastUSeg.textEnd < spliceTo &&
          /^[\s\u00A0]+$/.test(fullText.slice(lastUSeg.textEnd, spliceTo))
        ) {
          spliceTo = lastUSeg.textEnd;
        }
      }

      const paddedVal = outText
        ? hadUnderline
          ? `\u00A0${outText.trim()}\u00A0`
          : centerPadForBlank(outText, Math.max(outText.length + 2, Math.min(8, realGapLen)))
        : '';

      // Collapse any redundant leading non-underlined whitespace beyond keepGap before underlined run
      if (underlinedGapSegs.length > 0 && spliceFrom < underlinedGapSegs[0].textStart) {
        const trimmedXml = replaceCharRangeWithStyledRunInMaskedXml(
          maskedXml,
          spliceFrom,
          underlinedGapSegs[0].textStart,
          '',
          { underline: false }
        );
        const shift = underlinedGapSegs[0].textStart - spliceFrom;
        return restoreMasks(
          stripWsRunHighlights(
            replaceCharRangeWithStyledRunInMaskedXml(
              trimmedXml,
              spliceFrom,
              spliceTo - shift,
              paddedVal,
              { underline: hadUnderline }
            )
          )
        );
      }

      return restoreMasks(
        stripWsRunHighlights(
          replaceCharRangeWithStyledRunInMaskedXml(maskedXml, spliceFrom, spliceTo, paddedVal, {
            underline: hadUnderline,
          })
        )
      );
    }
    return fragmentXml;
  }

  // 0B. Underlined <w:tab/> or underlined-space blank (__UNDERLINE_BLANK__#N) -> center value inside underlined run & keep <w:tab/> aligned!
  if (slot?.docxTargetText?.startsWith('__UNDERLINE_BLANK__')) {
    const { fullText, segments, runs } = buildConcatTextFromRuns(maskedXml);
    let searchFrom = 0;
    if (slot.docxLabelPrefix) {
      const pIdx = findNthLabelIndex(fullText, slot.docxLabelPrefix, slot.docxLabelOccurrence || 1);
      if (pIdx < 0) return fragmentXml;
      searchFrom = pIdx + slot.docxLabelPrefix.length;
    }

    const startSeg =
      segments.find((sg) => sg.textEnd > searchFrom) ||
      segments.find((sg) => sg.textEnd >= searchFrom);
    let rStartIdx = startSeg ? startSeg.runIdx : 0;
    if (startSeg && searchFrom === startSeg.textEnd) {
      rStartIdx = startSeg.runIdx + 1;
    } else if (
      startSeg &&
      searchFrom > startSeg.textStart &&
      searchFrom < startSeg.textEnd &&
      !hasRunUnderline(runs[rStartIdx]?.xml || '') &&
      /^[:：\s\u00A0]*$/.test(fullText.slice(searchFrom, startSeg.textEnd))
    ) {
      rStartIdx = startSeg.runIdx + 1;
    }

    while (rStartIdx < runs.length) {
      const r = runs[rStartIdx].xml;
      const rTxt = extractTextFromXmlFragment(r);
      if (hasRunUnderline(r) && (!/^[:：]+$/.test(rTxt.trim()) || /<w:tab\b/i.test(r))) break;
      if (/<w:fldChar\b[^>]*begin/i.test(r)) break;
      if (rTxt.trim() && !/^[:：\s\u00A0]+$/.test(rTxt)) break;
      rStartIdx++;
    }

    if (rStartIdx < runs.length) {
      let rEndIdx = rStartIdx;
      let sawTab = false;
      let insideHyperlink = false;
      while (rEndIdx < runs.length) {
        const r = runs[rEndIdx].xml;
        if (/<w:fldChar\b[^>]*begin/i.test(r)) insideHyperlink = true;
        if (/<w:tab\b/i.test(r)) {
          if (hasRunUnderline(r)) {
            sawTab = true;
            rEndIdx++;
            break;
          } else {
            break;
          }
        }
        const isFld = /<w:(?:fldChar|instrText)\b/i.test(r);
        const isHlRun = /<w:rStyle\b/i.test(r);
        if (!hasRunUnderline(r) && !insideHyperlink && !isFld && !isHlRun) {
          const tOnly = extractTextFromXmlFragment(r);
          if (tOnly.trim() !== '') break;
        }
        if (/<w:fldChar\b[^>]*end/i.test(r)) insideHyperlink = false;
        rEndIdx++;
      }

      if (rEndIdx > rStartIdx) {
        const templateRun = runs[rStartIdx].xml;
        const rPrMatch = templateRun.match(/<w:rPr\b[\s\S]*?<\/w:rPr>/i);
        let rPr = rPrMatch ? stripRunHighlightMarkers(rPrMatch[0]) : fallbackRPr;
        rPr = rPr.replace(/<w:rStyle\b[^>]*\/>/gi, '');
        if (!hasRunUnderline(`<w:r>${rPr}</w:r>`)) {
          rPr = rPr
            ? rPr.replace(/<\/w:rPr>/i, '<w:u w:val="single"/></w:rPr>')
            : '<w:rPr><w:u w:val="single"/></w:rPr>';
        }
        const centeredText = centerPadForBlank(outText, Math.max(outText.length + 4, 14));
        const newBlankXml = `<w:r>${rPr}<w:t xml:space="preserve">${encodeXmlEntities(centeredText)}</w:t></w:r>${
          sawTab ? `<w:r>${rPr}<w:tab/></w:r>` : ''
        }`;

        const replaceStart = runs[rStartIdx].start;
        const replaceEnd = runs[rEndIdx - 1].end;
        return restoreMasks(
          `${maskedXml.slice(0, replaceStart)}${newBlankXml}${maskedXml.slice(replaceEnd)}`
        );
      }
    }
    return fragmentXml;
  }

  // 0C. Literal underscore blank (__UNDERSCORE_BLANK__#N) -> absorb any sandwiched inline sample + trailing underscores, center value & apply <w:u w:val="single"/>!
  if (slot?.docxTargetText?.startsWith('__UNDERSCORE_BLANK__')) {
    const { fullText } = buildConcatTextFromRuns(maskedXml);
    let searchFrom = 0;
    if (slot.docxLabelPrefix) {
      const pIdx = findNthLabelIndex(fullText, slot.docxLabelPrefix, slot.docxLabelOccurrence || 1);
      if (pIdx < 0) return fragmentXml;
      searchFrom = pIdx + slot.docxLabelPrefix.length;
    }
    const tailText = fullText.slice(searchFrom);
    const uM = tailText.match(/_{2,}/);
    if (uM && uM.index !== undefined) {
      const absStart = searchFrom + uM.index;
      let absEnd = absStart + uM[0].length;
      const afterU = fullText.slice(absEnd);
      const sandwichedSampleM = afterU.match(/^\s*([^\n\r_:：\[\]☐□☑☒]{1,60}?)\s*(_{2,})/);
      const sampleTxt = sandwichedSampleM?.[1]?.trim() || '';
      if (
        sandwichedSampleM &&
        sampleTxt &&
        !/(?:^|\s)(?:from|to|年|月|日|given\s*name|surname|nationality|email|phone|tel|address|occupation)\b/i.test(
          sampleTxt
        )
      ) {
        absEnd += sandwichedSampleM[0].length;
      }
      const centered = isClear ? '' : centerPadForBlank(outText, Math.min(absEnd - absStart, 16));
      return restoreMasks(
        replaceCharRangeWithStyledRunInMaskedXml(maskedXml, absStart, absEnd, centered, {
          underline: !isClear,
        })
      );
    }
    return fragmentXml;
  }

  // 0D. Exact target text / Label-Prefix precision replacement (removing any surrounding underscores & applying Word underline when underscores existed)
  if (slot?.docxTargetText || slot?.docxLabelPrefix || slot?.docxReplaceMode === 'replace_after_label') {
    const { fullText } = buildConcatTextFromRuns(maskedXml);
    let searchFrom = 0;

    if (slot.docxLabelPrefix) {
      const pIdx = findNthLabelIndex(
        fullText,
        slot.docxLabelPrefix,
        slot.docxLabelOccurrence || 1
      );
      if (pIdx >= 0) {
        searchFrom = pIdx + slot.docxLabelPrefix.length;
      }
    }

    if (slot.docxTargetText && !slot.docxTargetText.startsWith('__')) {
      const { segments: hlCheckSegs, runs: hlCheckRuns } = buildConcatTextFromRuns(maskedXml);
      const isSingleHlSlot =
        slot.highlightSource === 'word_highlight' &&
        !slot.docxLabelPrefix &&
        hlCheckRuns.some((r) => hasWordHighlightMarker(r.xml));
      let tIdx = -1;
      const matchLen = slot.docxTargetText.length;

      if (isSingleHlSlot) {
        const hlSegs = hlCheckSegs.filter((sg) =>
          hasWordHighlightMarker(hlCheckRuns[sg.runIdx]?.xml || '')
        );
        if (hlSegs.length > 0) {
          const hlText = hlSegs.map((sg) => sg.decoded).join('');
          const localIdx = hlText.toLowerCase().indexOf(slot.docxTargetText.toLowerCase());
          if (localIdx >= 0) {
            tIdx = hlSegs[0].textStart + localIdx;
          }
        }
      }

      if (tIdx < 0 && !isSingleHlSlot) {
        tIdx = fullText.indexOf(slot.docxTargetText, searchFrom);
        if (tIdx < 0) {
          tIdx = fullText.toLowerCase().indexOf(slot.docxTargetText.toLowerCase(), searchFrom);
        }
        if (tIdx < 0 && searchFrom > 0) {
          tIdx = fullText.toLowerCase().indexOf(slot.docxTargetText.toLowerCase());
        }
      }
      if (tIdx >= 0) {
        let eStart = tIdx;
        let eEnd = tIdx + matchLen;
        while (eStart > 0 && fullText[eStart - 1] === '_') eStart--;
        while (eEnd < fullText.length && fullText[eEnd] === '_') eEnd++;
        const overlappingTargetSegs = hlCheckSegs.filter(
          (sg) => sg.textEnd > eStart && sg.textStart < eEnd
        );
        const hasUnderlineProp = overlappingTargetSegs.some((sg) =>
          hasRunUnderline(hlCheckRuns[sg.runIdx]?.xml || '')
        );
        const hadUnderscores = eStart < tIdx || eEnd > tIdx + matchLen || hasUnderlineProp;
        const formatted =
          !isClear && hadUnderscores
            ? centerPadForBlank(outText, Math.min(eEnd - eStart, 16))
            : outText;
        return restoreMasks(
          stripWsRunHighlights(
            replaceCharRangeWithStyledRunInMaskedXml(maskedXml, eStart, eEnd, formatted, {
              underline: !isClear && hadUnderscores,
            })
          )
        );
      }
    }

    if (slot.docxLabelPrefix && searchFrom > 0) {
      const afterPref = fullText.slice(searchFrom);
      // Detect when afterPref starts with whitespace gap directly before NextLabel: (e.g. "Passport No.:         Valid Until:")
      const startsWithGapBeforeNextLabel = afterPref.match(
        /^([\s\u00A0]+)([^\s:：][^:：]{1,36}[:：])/
      );
      if (startsWithGapBeforeNextLabel) {
        const gapLen = startsWithGapBeforeNextLabel[1].length;
        const keepTrailSpaces = gapLen >= 10 ? Math.max(3, gapLen - outText.length - 1) : 1;
        const valWithAlignment = isClear
          ? ''
          : ` ${outText}${' '.repeat(keepTrailSpaces)}`;
        return restoreMasks(
          replaceCharRangeWithStyledRunInMaskedXml(
            maskedXml,
            searchFrom,
            searchFrom + gapLen,
            valWithAlignment,
            { underline: false }
          )
        );
      }

      const nextLabelM = afterPref.match(/\s+[^\s:：][^:：]{1,36}[:：]/);
      const replaceEnd =
        nextLabelM && nextLabelM.index !== undefined
          ? searchFrom + nextLabelM.index
          : fullText.length;
      const hadUnderscores = /_{2,}/.test(fullText.slice(searchFrom, replaceEnd));
      const leadingSpace = /^\s+/.test(afterPref) ? afterPref.match(/^\s+/)![0].slice(0, 1) : '';
      const replaceStart = hadUnderscores ? searchFrom : searchFrom + leadingSpace.length;
      const formatted = isClear
        ? ''
        : hadUnderscores
        ? centerPadForBlank(outText, Math.min(replaceEnd - replaceStart, 16))
        : leadingSpace
        ? outText
        : ` ${outText}`;
      return restoreMasks(
        replaceCharRangeWithStyledRunInMaskedXml(
          maskedXml,
          replaceStart,
          Math.max(replaceStart, replaceEnd),
          formatted,
          { underline: !isClear && hadUnderscores }
        )
      );
    }

    if (slot.docxReplaceMode === 'replace_after_label') {
      const kvM = fullText.match(/^(.{1,90}?[:：][ \t]*)(.*)$/);
      if (kvM && kvM[1]) {
        const replaceStart = kvM[1].length;
        const hadUnderscores = /_{2,}/.test(kvM[2]);
        const needSpace = !/[ \t]$/.test(kvM[1]) && !isClear && kvM[2].length === 0;
        const formatted = isClear
          ? ''
          : hadUnderscores
          ? centerPadForBlank(outText, Math.min(kvM[2].length, 16))
          : needSpace
          ? ` ${outText}`
          : outText;
        return restoreMasks(
          replaceCharRangeWithStyledRunInMaskedXml(
            maskedXml,
            replaceStart,
            fullText.length,
            formatted,
            { underline: !isClear && hadUnderscores }
          )
        );
      }
    }
  }

  // 1. Check yellow highlight (<w:highlight> or yellow <w:shd>) per individual <w:r> run (also removing surrounding '_' & adding Word underline!)
  const runMatches = Array.from(maskedXml.matchAll(/<w:r\b[\s\S]*?<\/w:r>/g));
  const highlightedRunIndices: number[] = [];
  runMatches.forEach((m, idx) => {
    if (hasWordHighlightMarker(m[0])) {
      highlightedRunIndices.push(idx);
    }
  });

  if (highlightedRunIndices.length > 0) {
    const spans: number[][] = [];
    let currentSpan: number[] = [];
    for (let i = 0; i < highlightedRunIndices.length; i++) {
      const idx = highlightedRunIndices[i];
      if (currentSpan.length === 0) {
        currentSpan = [idx];
      } else {
        const prevIdx = currentSpan[currentSpan.length - 1];
        const between = maskedXml.slice(
          runMatches[prevIdx].index! + runMatches[prevIdx][0].length,
          runMatches[idx].index!
        );
        if (idx === prevIdx + 1 && !/<\/w:p>/.test(between)) {
          currentSpan.push(idx);
        } else {
          spans.push(currentSpan);
          currentSpan = [idx];
        }
      }
    }
    if (currentSpan.length > 0) spans.push(currentSpan);

    const targetSpan =
      spans.find((sp) => {
        const spText = sp.map((rIdx) => extractTextFromXmlFragment(runMatches[rIdx][0])).join('');
        return !/[:：]\s*$/.test(spText);
      }) || null;

    if (targetSpan && targetSpan.length > 0) {
      const { fullText, segments } = buildConcatTextFromRuns(maskedXml);
      const targetSet = new Set(targetSpan);
      const spanSegs = segments.filter((sg) => targetSet.has(sg.runIdx));
      if (spanSegs.length > 0) {
        const rawStart = spanSegs[0].textStart;
        const rawEnd = spanSegs[spanSegs.length - 1].textEnd;
        let expStart = rawStart;
        let expEnd = rawEnd;
        while (expStart > 0 && fullText[expStart - 1] === '_') expStart--;
        while (expEnd < fullText.length && fullText[expEnd] === '_') expEnd++;
        const spanHasUnderline = targetSpan.some((rIdx) => hasRunUnderline(runMatches[rIdx][0]));
        const hadUnderscores =
          expStart < rawStart ||
          expEnd > rawEnd ||
          /_/.test(fullText.slice(rawStart, rawEnd)) ||
          spanHasUnderline;
        const formatted = isClear
          ? ''
          : hadUnderscores
          ? centerPadForBlank(outText, Math.min(expEnd - expStart, 16))
          : outText;
        return restoreMasks(
          stripWsRunHighlights(
            replaceCharRangeWithStyledRunInMaskedXml(maskedXml, expStart, expEnd, formatted, {
              underline: !isClear && hadUnderscores,
            })
          )
        );
      }
    }
  }

  const currentText = extractTextFromXmlFragment(maskedXml);

  // 2. Explicit underscores (e.g. "Name: _________"): strip ALL underscores cleanly & apply <w:u w:val="single"/>!
  if (/_{3,}/.test(currentText)) {
    const { fullText } = buildConcatTextFromRuns(maskedXml);
    const uMatch = fullText.match(/_{3,}/);
    if (uMatch && uMatch.index !== undefined) {
      const uStart = uMatch.index;
      const uEnd = uStart + uMatch[0].length;
      const centered = isClear ? '' : centerPadForBlank(outText, Math.min(uMatch[0].length, 16));
      return restoreMasks(
        replaceCharRangeWithStyledRunInMaskedXml(maskedXml, uStart, uEnd, centered, {
          underline: !isClear,
        })
      );
    }
  }

  // 3. Label ending with ":" or "：" -> insert appended run before </w:p> without rebuilding <w:p>
  if (!isClear && /[:：]\s*$/.test(currentText) && currentText.length <= 92) {
    const rPrMatches = maskedXml.match(/<w:rPr\b[\s\S]*?<\/w:rPr>/g);
    const lastRPr = rPrMatches
      ? stripRunHighlightMarkers(rPrMatches[rPrMatches.length - 1])
      : fallbackRPr;
    const newRun = `<w:r>${lastRPr}<w:t xml:space="preserve"> ${safeVal}</w:t></w:r>`;
    const firstPClose = maskedXml.indexOf('</w:p>');
    if (firstPClose >= 0) {
      return restoreMasks(
        `${maskedXml.slice(0, firstPClose)}${newRun}${maskedXml.slice(firstPClose)}`
      );
    }
  }

  // 4. Multi-paragraph cell where <w:p>[0] is a printed label ending in ":" and <w:p>[1] holds value
  const pNodes = extractDirectNodesByTags(maskedXml, ['w:p']);
  if (pNodes.length >= 2) {
    const p0Text = extractTextFromXmlFragment(pNodes[0].xml);
    const p1Text = extractTextFromXmlFragment(pNodes[1].xml);
    if (/[:：]\s*$/.test(p0Text) && p0Text.length <= 80 && !/[:：]\s*$/.test(p1Text)) {
      const updatedP1 = replaceTextInsideDocxFragment(pNodes[1].xml, newValue, slot, fallbackRPr);
      let out = maskedXml.slice(0, pNodes[1].start) + updatedP1;
      let cursor = pNodes[1].end;
      for (let k = 2; k < pNodes.length; k++) {
        const pkText = extractTextFromXmlFragment(pNodes[k].xml);
        if (pkText && !/[:：]\s*$/.test(pkText)) {
          out += maskedXml.slice(cursor, pNodes[k].start);
          out += pNodes[k].xml.replace(/<w:t\b[^>]*>[\s\S]*?<\/w:t>/g, '<w:t></w:t>');
          cursor = pNodes[k].end;
        }
      }
      out += maskedXml.slice(cursor);
      return restoreMasks(out);
    }
  }

  // 5. Blank cell or standalone unhighlighted value cell: edit existing <w:t> / <w:p> in place (preserving <w:rPr>)
  const firstPOpenMatch = maskedXml.match(/<w:p\b[^>]*\/?>/);
  if (firstPOpenMatch && firstPOpenMatch.index !== undefined) {
    const pOpenTag = firstPOpenMatch[0];
    const pStart = firstPOpenMatch.index;

    if (pOpenTag.endsWith('/>')) {
      if (isClear) return fragmentXml;
      const openWithAttrs = `${pOpenTag.slice(0, -2)}>`;
      const rPrXml = fallbackRPr || '';
      const expanded = `${openWithAttrs}<w:r>${rPrXml}<w:t xml:space="preserve">${safeVal}</w:t></w:r></w:p>`;
      return restoreMasks(
        `${maskedXml.slice(0, pStart)}${expanded}${maskedXml.slice(pStart + pOpenTag.length)}`
      );
    }

    const pEnd = findMatchingTagEnd(maskedXml, 'w:p', pStart);
    const pXml = maskedXml.slice(pStart, pEnd);
    const pInnerStart = pOpenTag.length;
    const pCloseIdx = pXml.lastIndexOf('</w:p>');

    if (pCloseIdx >= pInnerStart) {
      let updatedPXml: string;
      if (/<w:t\b[^>]*>[\s\S]*?<\/w:t>/.test(pXml)) {
        let replacedFirstT = false;
        updatedPXml = stripRunHighlightMarkers(pXml).replace(/<w:t\b[^>]*>[\s\S]*?<\/w:t>/g, () => {
          if (!replacedFirstT) {
            replacedFirstT = true;
            return isClear ? '<w:t></w:t>' : `<w:t xml:space="preserve">${safeVal}</w:t>`;
          }
          return '<w:t></w:t>';
        });
      } else if (!isClear) {
        const plainRunMatch = Array.from(pXml.matchAll(/<w:r\b[\s\S]*?<\/w:r>/g)).find(
          (rm) => !/<w:(?:drawing|pict|object)\b|\uE000DOCXMASK/.test(rm[0])
        );
        if (plainRunMatch && plainRunMatch.index !== undefined) {
          const rStart = plainRunMatch.index;
          const rEnd = rStart + plainRunMatch[0].length;
          const updatedRun = stripRunHighlightMarkers(plainRunMatch[0]).replace(
            /<\/w:r>/,
            `<w:t xml:space="preserve">${safeVal}</w:t></w:r>`
          );
          updatedPXml = `${pXml.slice(0, rStart)}${updatedRun}${pXml.slice(rEnd)}`;
        } else {
          const pPrMatch = pXml.match(/<w:pPr\b[\s\S]*?<\/w:pPr>/);
          const rPrInPPrMatch = pPrMatch ? pPrMatch[0].match(/<w:rPr\b[\s\S]*?<\/w:rPr>/) : null;
          const candidatePPrRPr = rPrInPPrMatch ? stripBoldFromRPr(rPrInPPrMatch[0]).trim() : '';
          const pPrSzM = candidatePPrRPr.match(/<w:sz\b[^>]*w:val=["'](\d+)["']/i);
          const pPrOversized = Boolean(pPrSzM && Number(pPrSzM[1]) >= 26);
          const rPr =
            candidatePPrRPr && !pPrOversized
              ? candidatePPrRPr
              : fallbackRPr || candidatePPrRPr;
          const newRun = `<w:r>${rPr}<w:t xml:space="preserve">${safeVal}</w:t></w:r>`;
          updatedPXml = `${pXml.slice(0, pCloseIdx)}${newRun}${pXml.slice(pCloseIdx)}`;
        }
      } else {
        updatedPXml = stripRunHighlightMarkers(pXml);
      }

      let tailReplaced = '';
      let tailCursor = pEnd;
      if (pNodes.length > 1) {
        for (let k = 1; k < pNodes.length; k++) {
          tailReplaced += maskedXml.slice(tailCursor, pNodes[k].start);
          const pkTxt = extractTextFromXmlFragment(pNodes[k].xml);
          if (pkTxt && !/[:：]\s*$/.test(pkTxt)) {
            tailReplaced += stripRunHighlightMarkers(pNodes[k].xml).replace(
              /<w:t\b[^>]*>[\s\S]*?<\/w:t>/g,
              '<w:t></w:t>'
            );
          } else {
            tailReplaced += pNodes[k].xml;
          }
          tailCursor = pNodes[k].end;
        }
        tailReplaced += maskedXml.slice(tailCursor);
      } else {
        tailReplaced = maskedXml.slice(pEnd);
      }

      return restoreMasks(
        `${maskedXml.slice(0, pStart)}${updatedPXml}${tailReplaced}`
      );
    }
  }

  return fragmentXml;
}

function replaceHighlightIndexInDocxFragment(
  fragmentXml: string,
  replacementsByHlIdx: Map<number, string>
): string {
  const { maskedXml, placeholders } = maskXmlSubtrees(fragmentXml, ['w:tbl', 'w:txbxContent']);
  let working = maskedXml;

  // Identify highlight group run indices cleanly first
  const runMatches = Array.from(working.matchAll(/<w:r\b[\s\S]*?<\/w:r>/g));
  const groups: number[][] = [];
  let inGroup = false;
  let lastGroupEnd = 0;

  runMatches.forEach((m, rIdx) => {
    const gap = working.slice(lastGroupEnd, m.index!);
    if (inGroup && /<\/w:p>/.test(gap)) inGroup = false;
    lastGroupEnd = m.index! + m[0].length;
    if (hasWordHighlightMarker(m[0])) {
      if (!inGroup) {
        inGroup = true;
        groups.push([rIdx]);
      } else {
        groups[groups.length - 1].push(rIdx);
      }
    } else {
      inGroup = false;
    }
  });

  // Apply replacements from RIGHT TO LEFT (highest group index first) so earlier char offsets remain exact
  for (let gIdx = groups.length - 1; gIdx >= 0; gIdx--) {
    const targetVal = replacementsByHlIdx.get(gIdx);
    if (targetVal === undefined) continue;

    const { fullText, segments, runs } = buildConcatTextFromRuns(working);
    const groupRunSet = new Set(groups[gIdx]);
    const groupSegs = segments.filter((sg) => groupRunSet.has(sg.runIdx));
    if (groupSegs.length === 0) {
      // Pure whitespace / empty highlighted run (e.g., stray yellow space before a date): strip yellow marker cleanly
      working = working.replace(/<w:r\b[\s\S]*?<\/w:r>/g, (rXml) =>
        hasWordHighlightMarker(rXml) && extractTextFromXmlFragment(rXml).trim() === ''
          ? stripRunHighlightMarkers(rXml)
          : rXml
      );
      continue;
    }

    const rawStart = groupSegs[0].textStart;
    const rawEnd = groupSegs[groupSegs.length - 1].textEnd;
    let expStart = rawStart;
    let expEnd = rawEnd;
    while (expStart > 0 && fullText[expStart - 1] === '_') expStart--;
    while (expEnd < fullText.length && fullText[expEnd] === '_') expEnd++;

    const hadUnderscores =
      expStart < rawStart ||
      expEnd > rawEnd ||
      /_/.test(fullText.slice(rawStart, rawEnd)) ||
      groups[gIdx].some((ri) => hasRunUnderline(runs[ri]?.xml || ''));

    const cleanVal = targetVal.trim();
    if (!cleanVal) {
      working = replaceCharRangeWithStyledRunInMaskedXml(working, expStart, expEnd, '', {
        underline: hadUnderscores,
      });
      continue;
    }

    const rawSlice = fullText.slice(rawStart, rawEnd);
    const leadingWs = !hadUnderscores ? rawSlice.match(/^[ \u00A0]+/)?.[0]?.slice(0, 1) || '' : '';
    const trailingWs = !hadUnderscores ? rawSlice.match(/[ \u00A0]+$/)?.[0]?.slice(0, 1) || '' : '';

    const formatted = hadUnderscores
      ? centerPadForBlank(cleanVal, Math.min(expEnd - expStart, 16))
      : `${leadingWs}${cleanVal}${trailingWs}`;

    working = replaceCharRangeWithStyledRunInMaskedXml(working, expStart, expEnd, formatted, {
      underline: hadUnderscores,
    });
  }

  // Strip any leftover empty/whitespace highlight runs in the modified fragment (e.g. stray yellow block before 2030 年/Y)
  working = working.replace(/<w:r\b[\s\S]*?<\/w:r>/g, (rXml) =>
    hasWordHighlightMarker(rXml) && extractTextFromXmlFragment(rXml).trim() === ''
      ? stripRunHighlightMarkers(rXml)
      : rXml
  );

  return unmaskXmlSubtrees(working, placeholders);
}

export async function renderFilledOfflineFormBuffer(params: {
  fileFormat: OfflineFormFormat;
  fileBuffer: Buffer;
  mimeType: string;
  slots: OfflineFormSlot[];
  valuesBySlotId: Record<string, string>;
  studentPhotoBuffer?: Buffer | null;
}): Promise<{ buffer: Buffer; downloadExt: 'docx' | 'pdf'; mimeType: string }> {
  if (params.fileFormat === 'docx') {
    const zip = await JSZip.loadAsync(params.fileBuffer);
    const docFile = zip.file('word/document.xml');
    if (!docFile) {
      throw new Error('Invalid DOCX template: missing word/document.xml');
    }
    const docXml = await docFile.async('string');
    const bodySlice = extractXmlContainerSlice(docXml, /<w:body\b[^>]*>([\s\S]*?)<\/w:body>/);
    if (!bodySlice) {
      throw new Error('Invalid DOCX template body structure.');
    }

    const slotsByLocator = new Map<string, Array<{ slot: OfflineFormSlot; value: string }>>();
    const hlSlotsByBaseLocator = new Map<string, Map<number, string>>();
    const photoLocators = new Set<string>();

    for (const s of params.slots) {
      if (!s.docxLocator) continue;
      if (s.mappedFieldKey === 'studentPhoto' || s.docxReplaceMode === 'photo') {
        const baseLoc = s.docxLocator.replace(/:hl:\d+$/, '');
        photoLocators.add(baseLoc);
        continue;
      }
      const rawVal = params.valuesBySlotId[s.id];
      const isCheckbox =
        s.mappedFieldKey.startsWith('checkbox') ||
        s.mappedFieldKey === 'genderCheckText' ||
        s.mappedFieldKey === 'sponsorGenderCheckText' ||
        s.mappedFieldKey === 'maritalCheckText' ||
        s.mappedFieldKey === 'englishCheckText' ||
        s.docxReplaceMode === 'checkbox';
      const isClear = s.mappedFieldKey === 'clearMask' || s.docxReplaceMode === 'clear';
      const hasSampleOrHighlightToClear =
        s.highlightSource === 'word_highlight' ||
        s.mappedFieldKey.startsWith('workExp') ||
        /^(?:spouse|sister|brother)/.test(s.mappedFieldKey) ||
        (Boolean(s.docxTargetText) &&
          !s.docxTargetText!.startsWith('__') &&
          !/^[_\s\u00A0]+$/.test(s.docxTargetText!));
      if (!isCheckbox && !isClear && (rawVal === undefined || rawVal.trim() === '')) {
        if (!hasSampleOrHighlightToClear || rawVal === undefined) {
          continue;
        }
      }
      const val = rawVal ?? '';
      const hlMatch = s.docxLocator.match(/^(.*):hl:(\d+)$/);
      if (hlMatch) {
        const base = hlMatch[1];
        const hlIdx = Number(hlMatch[2]);
        if (!hlSlotsByBaseLocator.has(base)) hlSlotsByBaseLocator.set(base, new Map());
        hlSlotsByBaseLocator.get(base)!.set(hlIdx, val);
      } else {
        const list = slotsByLocator.get(s.docxLocator) || [];
        list.push({ slot: s, value: val });
        slotsByLocator.set(s.docxLocator, list);
      }
    }

    const normalizedPhotoBuffer =
      params.studentPhotoBuffer && params.studentPhotoBuffer.length > 0
        ? getRuntimeCrmConfig().aiEngine.autoPhotoWhiteBg
          ? ensureWhiteBackgroundPhotoBuffer(params.studentPhotoBuffer)
          : params.studentPhotoBuffer
        : null;

    let photoRelId = '';
    let photoNextDocPrId = 9001;
    if (photoLocators.size > 0 && normalizedPhotoBuffer && normalizedPhotoBuffer.length > 0) {
      const isPng = normalizedPhotoBuffer
        .subarray(0, 4)
        .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
      const ext = isPng ? 'png' : 'jpg';
      const contentType = isPng ? 'image/png' : 'image/jpeg';
      const mediaRelTarget = `media/crm_student_photo.${ext}`;
      zip.file(`word/${mediaRelTarget}`, normalizedPhotoBuffer);

      // Ensure Content_Types has the image extension
      const ctFile = zip.file('[Content_Types].xml');
      if (ctFile) {
        let ctXml = await ctFile.async('string');
        if (!new RegExp(`Extension=["']${ext}["']`, 'i').test(ctXml)) {
          ctXml = ctXml.replace(
            '</Types>',
            `<Default Extension="${ext}" ContentType="${contentType}"/></Types>`
          );
          zip.file('[Content_Types].xml', ctXml);
        }
      }

      // Register relationship in word/_rels/document.xml.rels
      const relsPath = 'word/_rels/document.xml.rels';
      const relsFile = zip.file(relsPath);
      let relsXml = relsFile
        ? await relsFile.async('string')
        : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
      const existingRids = Array.from(relsXml.matchAll(/Id=["']rId(\d+)["']/g)).map((m) =>
        Number(m[1])
      );
      const nextRidNum = (existingRids.length > 0 ? Math.max(...existingRids) : 0) + 1;
      photoRelId = `rId${nextRidNum}`;
      const imgRelTag = `<Relationship Id="${photoRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${mediaRelTarget}"/>`;
      relsXml = relsXml.replace('</Relationships>', `${imgRelTag}</Relationships>`);
      zip.file(relsPath, relsXml);
      photoNextDocPrId = 9000 + nextRidNum;
    }

    const photoImgDims = normalizedPhotoBuffer
      ? getImagePixelDimensions(normalizedPhotoBuffer)
      : null;

    // Rule #4: Render photos with Word "In Front of Text" (<wp:anchor behindDoc="0" layoutInCell="1" allowOverlap="1"><wp:wrapNone/>)
    // proportionally fitted to the exact photo box so text and surrounding table rows never shift!
    const buildFloatingPhotoRunXml = (
      fitW: number,
      fitH: number,
      posHXml = '<wp:positionH relativeFrom="column"><wp:align>center</wp:align></wp:positionH>',
      posVXml = '<wp:positionV relativeFrom="paragraph"><wp:posOffset>25400</wp:posOffset></wp:positionV>'
    ): string => {
      if (!photoRelId) return '';
      const docPrId = photoNextDocPrId++;
      return `<w:r><w:drawing><wp:anchor xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="251660288" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/>${posHXml}${posVXml}<wp:extent cx="${fitW}" cy="${fitH}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/><wp:docPr id="${docPrId}" name="StudentPhoto"/><wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${docPrId}" name="StudentPhoto"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="${photoRelId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${fitW}" cy="${fitH}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r>`;
    };

    const stripOldPhotoImagesInsideTxbx = (xml: string): string => {
      return xml.replace(/<w:txbxContent\b[\s\S]*?<\/w:txbxContent>/gi, (txbx) => {
        let cleaned = txbx
          .replace(/<mc:AlternateContent\b[\s\S]*?<\/mc:AlternateContent>/gi, (ac) =>
            /<a:blip\b|<pic:pic\b|<v:imagedata\b/i.test(ac) &&
            !/<wps:txbx\b|<v:textbox\b/i.test(ac)
              ? ''
              : ac
          )
          .replace(/<w:drawing\b[\s\S]*?<\/w:drawing>/gi, (dr) =>
            /<a:blip\b|<pic:pic\b/i.test(dr) && !/<wps:txbx\b/i.test(dr) ? '' : dr
          )
          .replace(/<w:pict\b[\s\S]*?<\/w:pict>/gi, (pt) =>
            /<v:imagedata\b|<v:fill\b[^>]*(?:r:id|src)=/i.test(pt) && !/<v:textbox\b/i.test(pt)
              ? ''
              : pt
          )
          .replace(/<a:blipFill\b[\s\S]*?<\/a:blipFill>/gi, '<a:noFill/>');
        const txtOnly = extractTextFromXmlFragment(cleaned).trim();
        if (
          txtOnly &&
          /^(?:applicant\s*)?(?:photo|picture|portrait|照片|贴照片处|照片粘贴处|\d+\.\s*photo)(?:\s*\(.*\))?$/i.test(
            txtOnly
          )
        ) {
          cleaned = cleaned.replace(/<w:t\b[^>]*>[\s\S]*?<\/w:t>/g, '<w:t></w:t>');
        }
        return cleaned;
      });
    };

    const stripRasterPhotoRunsOutsideTxbx = (xml: string): string => {
      const rNodes = extractDirectNodesByTags(xml, ['w:r']);
      if (rNodes.length === 0) return xml;
      let out = '';
      let pos = 0;
      for (const rNode of rNodes) {
        out += xml.slice(pos, rNode.start);
        pos = rNode.end;
        let rXml = rNode.xml;
        if (/<wps:txbx\b|<v:textbox\b/i.test(rXml)) {
          // Keep the bordered text-box frame intact, clearing only any image fill on the box shape itself
          rXml = rXml
            .replace(/<a:blipFill\b[\s\S]*?<\/a:blipFill>/gi, '<a:noFill/>')
            .replace(/<v:fill\b[^>]*(?:r:id|src)=[^>]*\/?>/gi, '');
          out += rXml;
          continue;
        }
        const hasPhotoImg =
          /<a:blip\b|<pic:pic\b|<v:imagedata\b|<v:fill\b[^>]*(?:r:id|src)=/i.test(rXml);
        if (!hasPhotoImg) {
          out += rXml;
          continue;
        }
        const rText = extractTextFromXmlFragment(rXml).trim();
        const isBorderedVectorFrame = /<wps:wsp\b/i.test(rXml) && /<a:ln\b/i.test(rXml);
        if (isBorderedVectorFrame) {
          rXml = rXml
            .replace(/<a:blipFill\b[\s\S]*?<\/a:blipFill>/gi, '<a:noFill/>')
            .replace(/<v:fill\b[^>]*(?:r:id|src)=[^>]*\/?>/gi, '');
          out += rXml;
          continue;
        }
        if (!rText) {
          continue;
        }
        rXml = rXml
          .replace(/<mc:AlternateContent\b[\s\S]*?<\/mc:AlternateContent>/gi, (ac) =>
            /<a:blip\b|<pic:pic\b|<v:imagedata\b/i.test(ac) ? '' : ac
          )
          .replace(/<w:drawing\b[\s\S]*?<\/w:drawing>/gi, (dr) =>
            /<a:blip\b|<pic:pic\b/i.test(dr) ? '' : dr
          )
          .replace(/<w:pict\b[\s\S]*?<\/w:pict>/gi, (pt) =>
            /<v:imagedata\b|<v:fill\b[^>]*(?:r:id|src)=/i.test(pt) ? '' : pt
          );
        out += rXml;
      }
      out += xml.slice(pos);
      return out;
    };

    const embedPhotoInsideDocxFragment = (fragmentXml: string): string => {
      const { maskedXml, placeholders } = maskXmlSubtrees(fragmentXml, ['w:tbl', 'w:txbxContent']);
      const cleanedPlaceholders = placeholders.map((ph) =>
        /^<w:txbxContent\b/i.test(ph) ? stripOldPhotoImagesInsideTxbx(ph) : ph
      );

      // Always remove any previous student's photo from the slot even if the new student has no photo yet
      let drawingXml = '';
      if (photoRelId) {
        // Measure target photo box dimensions (existing extent -> VML style -> table cell width)
        let boxCx = 1120000; // ~3.1cm
        let boxCy = 1420000; // ~3.95cm
        const extTag =
          maskedXml.match(/<wp:extent\b[^>]*>/i)?.[0] ||
          fragmentXml.match(/<wp:extent\b[^>]*>/i)?.[0] ||
          '';
        const extCxM = extTag.match(/\bcx=["'](\d+)["']/i);
        const extCyM = extTag.match(/\bcy=["'](\d+)["']/i);
        const isBorderedShapeBox = /<wps:wsp\b/i.test(maskedXml) && /<a:ln\b/i.test(maskedXml);
        if (extCxM && extCyM) {
          const oldCx = Number(extCxM[1]);
          const oldCy = Number(extCyM[1]);
          if (oldCx >= 450000 && oldCx <= 3000000 && oldCy >= 550000 && oldCy <= 3800000) {
            boxCx = oldCx;
            boxCy = oldCy;
          }
        } else {
          const parsedBox = parseDocxExtentSize(fragmentXml);
          if (
            parsedBox &&
            parsedBox.cx >= 450000 &&
            parsedBox.cx <= 3000000 &&
            parsedBox.cy >= 550000 &&
            parsedBox.cy <= 3800000
          ) {
            boxCx = parsedBox.cx;
            boxCy = parsedBox.cy;
          } else {
            const tcWMatch = maskedXml.match(/<w:tcW\b[^>]*w:w=["'](\d+)["']/i);
            if (tcWMatch) {
              const cellEmu = Number(tcWMatch[1]) * 635;
              if (cellEmu >= 600000 && cellEmu <= 2600000) {
                boxCx = Math.round(cellEmu * 0.9);
                boxCy = Math.round(boxCx * 1.28);
              }
            }
          }
        }

        const targetW = isBorderedShapeBox ? Math.round(boxCx * 0.94) : boxCx;
        const targetH = isBorderedShapeBox ? Math.round(boxCy * 0.94) : boxCy;
        const { fitW, fitH } = fitAspectBox(
          targetW,
          targetH,
          photoImgDims?.width,
          photoImgDims?.height
        );

        // Extract original anchor positioning if template already used a floating box (<wp:anchor> or VML <v:shape>)
        const origAnchor = maskedXml.match(/<wp:anchor\b[\s\S]*?<\/wp:anchor>/i)?.[0] || '';
        let posHXml = '<wp:positionH relativeFrom="column"><wp:align>center</wp:align></wp:positionH>';
        let posVXml = '<wp:positionV relativeFrom="paragraph"><wp:posOffset>25400</wp:posOffset></wp:positionV>';
        if (origAnchor) {
          const ph = origAnchor.match(/<wp:positionH\b[\s\S]*?<\/wp:positionH>/i)?.[0];
          const pv = origAnchor.match(/<wp:positionV\b[\s\S]*?<\/wp:positionV>/i)?.[0];
          if (ph) {
            const dx = Math.round((boxCx - fitW) / 2);
            posHXml = dx > 0
              ? ph.replace(/(<wp:posOffset>)(-?\d+)(<\/wp:posOffset>)/i, (_, a, n, b) => `${a}${Number(n) + dx}${b}`)
              : ph;
          }
          if (pv) {
            const dy = Math.round((boxCy - fitH) / 2);
            posVXml = dy > 0
              ? pv.replace(/(<wp:posOffset>)(-?\d+)(<\/wp:posOffset>)/i, (_, a, n, b) => `${a}${Number(n) + dy}${b}`)
              : pv;
          }
        } else {
          const mlM = maskedXml.match(/margin-left\s*:\s*(-?\d+(?:\.\d+)?)\s*(pt|cm|mm|in)/i);
          const mtM = maskedXml.match(/margin-top\s*:\s*(-?\d+(?:\.\d+)?)\s*(pt|cm|mm|in)/i);
          const cssToEmu = (numStr: string, u: string) => {
            const n = Number(numStr);
            const ul = u.toLowerCase();
            if (ul === 'cm') return Math.round(n * 360000);
            if (ul === 'mm') return Math.round(n * 36000);
            if (ul === 'in') return Math.round(n * 914400);
            return Math.round(n * 12700);
          };
          if (mlM) {
            const mlEmu = cssToEmu(mlM[1], mlM[2]) + Math.round((boxCx - fitW) / 2);
            posHXml = `<wp:positionH relativeFrom="column"><wp:posOffset>${mlEmu}</wp:posOffset></wp:positionH>`;
          }
          if (mtM) {
            const mtEmu = cssToEmu(mtM[1], mtM[2]) + Math.round((boxCy - fitH) / 2);
            posVXml = `<wp:positionV relativeFrom="paragraph"><wp:posOffset>${mtEmu}</wp:posOffset></wp:positionV>`;
          }
        }

        drawingXml = buildFloatingPhotoRunXml(fitW, fitH, posHXml, posVXml);
      }

      // Strip old sample photo drawings cleanly while keeping any vector rectangle frame (<wps:wsp>) & surrounding text intact!
      const pNodes = extractDirectNodesByTags(maskedXml, ['w:p']);
      if (pNodes.length === 0) return unmaskXmlSubtrees(maskedXml, cleanedPlaceholders);

      const p0 = pNodes[0].xml;
      const p0Text = extractTextFromXmlFragment(p0).trim();
      const hasMixedText =
        p0Text.length > 0 &&
        !/^(?:applicant\s*)?(?:photo|picture|portrait|照片|贴照片处|照片粘贴处)(?:\s*\(.*\))?$/i.test(
          p0Text
        );

      let out = maskedXml.slice(0, pNodes[0].start);

      if (hasMixedText || /<mc:AlternateContent\b/i.test(p0) || /<wps:txbx\b|<v:textbox\b/i.test(p0)) {
        let p0Updated = stripRasterPhotoRunsOutsideTxbx(p0);
        if (drawingXml) {
          p0Updated = p0Updated.replace(/<\/w:p>/i, `${drawingXml}</w:p>`);
        }
        out += p0Updated;
        let cursor = pNodes[0].end;
        for (let i = 1; i < pNodes.length; i++) {
          out += maskedXml.slice(cursor, pNodes[i].start);
          cursor = pNodes[i].end;
          out += stripRasterPhotoRunsOutsideTxbx(pNodes[i].xml);
        }
        out += maskedXml.slice(cursor);
        return unmaskXmlSubtrees(out, cleanedPlaceholders);
      }

      const p0Open = p0.match(/<w:p\b[^>]*\/?>/)?.[0] || '<w:p>';
      if (p0Open.endsWith('/>')) {
        out += drawingXml
          ? `${p0Open.slice(0, -2)}><w:pPr><w:jc w:val="center"/></w:pPr>${drawingXml}</w:p>`
          : p0Open;
      } else {
        const pPrMatch = p0.match(/<w:pPr\b[\s\S]*?<\/w:pPr>/);
        const pPr = pPrMatch ? pPrMatch[0] : '<w:pPr><w:jc w:val="center"/></w:pPr>';
        out += `${p0Open}${pPr}${drawingXml}</w:p>`;
      }

      let cursor = pNodes[0].end;
      for (let i = 1; i < pNodes.length; i++) {
        out += maskedXml.slice(cursor, pNodes[i].start);
        cursor = pNodes[i].end;
        const cleanedPara = stripRasterPhotoRunsOutsideTxbx(pNodes[i].xml).replace(
          /<w:t\b[^>]*>[\s\S]*?<\/w:t>/g,
          '<w:t></w:t>'
        );
        out += cleanedPara;
      }
      out += maskedXml.slice(cursor);
      return unmaskXmlSubtrees(out, cleanedPlaceholders);
    };

    const applyFragment = (locator: string, fragmentXml: string, fallbackRPr = ''): string => {
      let current = fragmentXml;
      if (photoLocators.has(locator)) {
        current = embedPhotoInsideDocxFragment(current);
      }
      const hlMap = hlSlotsByBaseLocator.get(locator);
      if (hlMap && hlMap.size > 0) {
        current = replaceHighlightIndexInDocxFragment(current, hlMap);
      }
      const entries = slotsByLocator.get(locator);
      if (entries && entries.length > 0) {
        for (const { slot, value } of entries) {
          current = replaceTextInsideDocxFragment(current, value, slot, fallbackRPr);
        }
        // Center standalone empty/boxed table cells (<w:tc> without Label: prefix and without checkboxes)
        const isCellRoot = /:r:\d+:c:\d+$/.test(locator);
        if (isCellRoot && /^<w:tc\b/i.test(current.trim())) {
          const allStandaloneBoxValues = entries.every(
            ({ slot }) =>
              slot.docxReplaceMode !== 'replace_after_label' &&
              slot.docxReplaceMode !== 'checkbox' &&
              !slot.mappedFieldKey.startsWith('checkbox') &&
              slot.mappedFieldKey !== 'genderCheckText' &&
              slot.mappedFieldKey !== 'sponsorGenderCheckText' &&
              slot.mappedFieldKey !== 'maritalCheckText' &&
              slot.mappedFieldKey !== 'englishCheckText' &&
              !slot.docxTargetText?.startsWith('__BEFORE_UNIT__:') &&
              !slot.docxTargetText?.startsWith('__UNDERLINE_BLANK__') &&
              !slot.docxTargetText?.startsWith('__UNDERSCORE_BLANK__') &&
              !/[:：]/.test(extractTextFromXmlFragment(fragmentXml))
          );
          if (allStandaloneBoxValues) {
            current = centerStandaloneTableCellXml(current);
          }
        }
      }
      return current;
    };

    const hasSubParagraphTargetsForCell = (cellLocator: string): boolean => {
      const pPrefix = `${cellLocator}:p:`;
      for (const k of slotsByLocator.keys()) {
        if (k.startsWith(pPrefix)) return true;
      }
      for (const k of hlSlotsByBaseLocator.keys()) {
        if (k.startsWith(pPrefix)) return true;
      }
      for (const k of photoLocators) {
        if (k.startsWith(pPrefix)) return true;
      }
      return false;
    };

    const transformCellParagraphs = (
      tcXml: string,
      cellLocator: string,
      fallbackRPr: string
    ): string => {
      const { maskedXml, placeholders } = maskXmlSubtrees(tcXml, ['w:tbl', 'w:txbxContent']);
      const pNodes = extractDirectNodesByTags(maskedXml, ['w:p']);
      if (pNodes.length === 0) return tcXml;

      let out = '';
      let pos = 0;
      pNodes.forEach((pNode, pIdx) => {
        out += maskedXml.slice(pos, pNode.start);
        pos = pNode.end;
        const subLoc = `${cellLocator}:p:${pIdx}`;
        const hasParaTargets =
          photoLocators.has(subLoc) ||
          hlSlotsByBaseLocator.has(subLoc) ||
          slotsByLocator.has(subLoc);
        out += hasParaTargets
          ? applyFragment(subLoc, unmaskXmlSubtrees(pNode.xml, placeholders), fallbackRPr)
          : pNode.xml;
      });
      out += maskedXml.slice(pos);
      return unmaskXmlSubtrees(out, placeholders);
    };

    const transformNestedInFragment = (
      fragmentXml: string,
      parentLocator: string,
      startOffset: number
    ): string => {
      const nestedNodes = extractDirectNodesByTags(
        fragmentXml,
        ['w:tbl', 'w:txbxContent'],
        startOffset
      );
      if (nestedNodes.length === 0) return fragmentXml;

      let ntIdx = 0;
      let tbIdx = 0;
      let out = '';
      let pos = 0;
      for (const nested of nestedNodes) {
        out += fragmentXml.slice(pos, nested.start);
        pos = nested.end;
        if (nested.tag === 'w:tbl') {
          out += transformTable(nested.xml, `${parentLocator}:nt:${ntIdx++}`);
        } else {
          const tbGt = findOpenTagEnd(nested.xml, 0);
          const tbEnd = nested.xml.lastIndexOf('</w:txbxContent>');
          if (tbGt >= 0 && tbEnd > tbGt) {
            const inner = nested.xml.slice(tbGt + 1, tbEnd);
            const transformedInner = transformContainer(
              inner,
              `${parentLocator}:tb:${tbIdx++}`,
              { p: 0, t: 0 }
            );
            out += `${nested.xml.slice(0, tbGt + 1)}${transformedInner}${nested.xml.slice(tbEnd)}`;
          } else {
            tbIdx++;
            out += nested.xml;
          }
        }
      }
      out += fragmentXml.slice(pos);
      return out;
    };

    const transformTable = (tblXml: string, tblPrefix: string): string => {
      const tblGt = findOpenTagEnd(tblXml, 0);
      const tblStartOffset = tblGt >= 0 ? tblGt + 1 : 0;
      const tblFallbackRPr = extractCleanRPrFromXml(tblXml);
      const rowCounter = { r: 0 };

      const transformCellXml = (
        tcXml: string,
        cellLocator: string,
        rowFallbackRPr: string
      ): string => {
        const tcGt = findOpenTagEnd(tcXml, 0);
        const tcOffset = tcGt >= 0 ? tcGt + 1 : 0;
        let updated = transformNestedInFragment(tcXml, cellLocator, tcOffset);
        if (hasSubParagraphTargetsForCell(cellLocator)) {
          updated = transformCellParagraphs(updated, cellLocator, rowFallbackRPr);
        }
        return applyFragment(cellLocator, updated, rowFallbackRPr);
      };

      const transformCellsInXml = (
        xml: string,
        offset: number,
        rIdx: number,
        cellCounter: { c: number },
        rowFallbackRPr: string
      ): string => {
        const items = extractDirectNodesByTags(xml, ['w:tc', 'w:sdt'], offset);
        let out = '';
        let pos = 0;
        for (const item of items) {
          out += xml.slice(pos, item.start);
          pos = item.end;
          if (item.tag === 'w:tc') {
            const cIdx = cellCounter.c++;
            out += transformCellXml(item.xml, `${tblPrefix}:r:${rIdx}:c:${cIdx}`, rowFallbackRPr);
          } else {
            out += transformSdt(item.xml, (scInner) =>
              transformCellsInXml(scInner, 0, rIdx, cellCounter, rowFallbackRPr)
            );
          }
        }
        out += xml.slice(pos);
        return out;
      };

      const transformRowsInXml = (xml: string, offset: number): string => {
        const items = extractDirectNodesByTags(xml, ['w:tr', 'w:sdt'], offset);
        let out = '';
        let pos = 0;
        for (const item of items) {
          out += xml.slice(pos, item.start);
          pos = item.end;
          if (item.tag === 'w:tr') {
            const rIdx = rowCounter.r++;
            const trGt = findOpenTagEnd(item.xml, 0);
            const rowRPrCandidate = extractCleanRPrFromXml(item.xml);
            const rowHasLatinBody = /(?:times new roman|calibri|arial|cambria|georgia|tahoma)/i.test(
              rowRPrCandidate
            );
            const tblHasLatinBody = /(?:times new roman|calibri|arial|cambria|georgia|tahoma)/i.test(
              tblFallbackRPr
            );
            const rowFallbackRPr =
              rowRPrCandidate && (rowHasLatinBody || !tblHasLatinBody)
                ? rowRPrCandidate
                : tblFallbackRPr || rowRPrCandidate;
            out += transformCellsInXml(
              item.xml,
              trGt >= 0 ? trGt + 1 : 0,
              rIdx,
              { c: 0 },
              rowFallbackRPr
            );
          } else {
            out += transformSdt(item.xml, (scInner) => transformRowsInXml(scInner, 0));
          }
        }
        out += xml.slice(pos);
        return out;
      };

      return transformRowsInXml(tblXml, tblStartOffset);
    };

    const transformSdt = (sdtXml: string, transformInner: (inner: string) => string): string => {
      const sdtGt = findOpenTagEnd(sdtXml, 0);
      const sdtContents = extractDirectNodesByTags(
        sdtXml,
        ['w:sdtContent'],
        sdtGt >= 0 ? sdtGt + 1 : 0
      );
      if (sdtContents.length === 0) return sdtXml;
      let out = '';
      let pos = 0;
      for (const sc of sdtContents) {
        out += sdtXml.slice(pos, sc.start);
        pos = sc.end;
        const scGt = findOpenTagEnd(sc.xml, 0);
        const scEnd = sc.xml.lastIndexOf('</w:sdtContent>');
        if (scGt >= 0 && scEnd > scGt) {
          const inner = sc.xml.slice(scGt + 1, scEnd);
          out += `${sc.xml.slice(0, scGt + 1)}${transformInner(inner)}${sc.xml.slice(scEnd)}`;
        } else {
          out += sc.xml;
        }
      }
      out += sdtXml.slice(pos);
      return out;
    };

    const transformContainer = (
      containerXml: string,
      locPrefix: string,
      counters: { p: number; t: number }
    ): string => {
      const nodes = extractDirectNodesByTags(containerXml, ['w:p', 'w:tbl', 'w:sdt']);
      let out = '';
      let lastPos = 0;

      for (const node of nodes) {
        out += containerXml.slice(lastPos, node.start);
        lastPos = node.end;

        if (node.tag === 'w:sdt') {
          out += transformSdt(node.xml, (scInner) => transformContainer(scInner, locPrefix, counters));
        } else if (node.tag === 'w:p') {
          const pIdx = counters.p++;
          const locator = locPrefix ? `${locPrefix}:p:${pIdx}` : `p:${pIdx}`;
          const pGt = findOpenTagEnd(node.xml, 0);
          const withNestedTb = transformNestedInFragment(
            node.xml,
            locator,
            pGt >= 0 ? pGt + 1 : 0
          );
          out += applyFragment(locator, withNestedTb);
        } else {
          const tIdx = counters.t++;
          const tblPrefix = locPrefix ? `${locPrefix}:t:${tIdx}` : `t:${tIdx}`;
          out += transformTable(node.xml, tblPrefix);
        }
      }
      out += containerXml.slice(lastPos);
      return out;
    };

    const outBody = transformContainer(bodySlice.inner, '', { p: 0, t: 0 });
    const updatedDocXml =
      docXml.slice(0, bodySlice.start) +
      outBody +
      docXml.slice(bodySlice.start + bodySlice.inner.length);

    zip.file('word/document.xml', updatedDocXml);

    // Also update header/footer XML parts if any slot targets them
    const headerFooterPaths = getHeaderFooterPathsFromZip(zip);
    for (const partPath of headerFooterPaths) {
      const baseName = path.posix.basename(partPath);
      const prefix = `${baseName}:`;
      const hasPartSlots =
        Array.from(slotsByLocator.keys()).some((loc) => loc.startsWith(prefix)) ||
        Array.from(hlSlotsByBaseLocator.keys()).some((loc) => loc.startsWith(prefix)) ||
        Array.from(photoLocators).some((loc) => loc.startsWith(prefix));
      if (!hasPartSlots) continue;

      const partFile = zip.file(partPath);
      if (!partFile) continue;
      const partXml = await partFile.async('string');
      const slice = extractXmlContainerSlice(
        partXml,
        /<w:(?:hdr|ftr)\b[^>]*>([\s\S]*?)<\/w:(?:hdr|ftr)>/
      );
      if (slice) {
        const updatedInner = transformContainer(slice.inner, baseName, { p: 0, t: 0 });
        const updatedPartXml =
          partXml.slice(0, slice.start) +
          updatedInner +
          partXml.slice(slice.start + slice.inner.length);
        zip.file(partPath, updatedPartXml);
      } else {
        zip.file(partPath, transformContainer(partXml, baseName, { p: 0, t: 0 }));
      }
    }

    const outBuf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    return {
      buffer: outBuf,
      downloadExt: 'docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    };
  }

  // PDF or Image -> preserve original layout & underlines cleanly, analyze per-slot font/size/baseline, then fill
  let pdfDoc: PDFDocument;
  if (params.fileFormat === 'pdf') {
    pdfDoc = await PDFDocument.load(params.fileBuffer, { ignoreEncryption: true });
  } else {
    pdfDoc = await PDFDocument.create();
    const isPng =
      params.mimeType === 'image/png' ||
      params.fileBuffer.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const embedded = isPng
      ? await pdfDoc.embedPng(params.fileBuffer)
      : await pdfDoc.embedJpg(params.fileBuffer);
    const page = pdfDoc.addPage([embedded.width, embedded.height]);
    page.drawImage(embedded, {
      x: 0,
      y: 0,
      width: embedded.width,
      height: embedded.height,
    });
  }

  // Strip yellow highlight rectangles directly in PDF page streams so underlines/borders underneath are NEVER erased!
  const horizontalRulesByPage =
    params.fileFormat === 'pdf'
      ? stripYellowHighlightsAndCollectRules(pdfDoc)
      : new Map<number, PdfHorizontalRule[]>();

  // Inspect existing text items (fontFamily, fontSize, baselineY, alignment) per page using pdfjs-dist
  const analyzedTextByPage =
    params.fileFormat === 'pdf'
      ? await extractPdfPageTextMetrics(params.fileBuffer)
      : new Map<number, PdfTextMetric[]>();

  const fonts: Record<'serif' | 'sans-serif' | 'monospace', PDFFont> = {
    serif: await pdfDoc.embedFont(StandardFonts.TimesRoman),
    'sans-serif': await pdfDoc.embedFont(StandardFonts.Helvetica),
    monospace: await pdfDoc.embedFont(StandardFonts.Courier),
  };

  const pages = pdfDoc.getPages();

  let embeddedPhoto: Awaited<ReturnType<PDFDocument['embedJpg']>> | null = null;
  if (params.studentPhotoBuffer && params.studentPhotoBuffer.length > 0) {
    try {
      const normalizedPhoto = getRuntimeCrmConfig().aiEngine.autoPhotoWhiteBg
        ? ensureWhiteBackgroundPhotoBuffer(params.studentPhotoBuffer)
        : params.studentPhotoBuffer;
      const isPng = normalizedPhoto
        .subarray(0, 4)
        .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
      embeddedPhoto = isPng
        ? await pdfDoc.embedPng(normalizedPhoto)
        : await pdfDoc.embedJpg(normalizedPhoto);
    } catch {
      embeddedPhoto = null;
    }
  }

  for (const slot of params.slots) {
    const rawVal = (params.valuesBySlotId[slot.id] || '').trim();
    const pageNum = Math.max(1, Math.min(pages.length, slot.page || 1));
    const page = pages[pageNum - 1];
    const { width: pageW, height: pageH } = page.getSize();

    const boxX = (slot.xPct / 100) * pageW;
    const boxW = Math.max(10, (slot.wPct / 100) * pageW);
    const boxH = Math.max(9, (slot.hPct / 100) * pageH);
    const boxTopY = pageH - (slot.yPct / 100) * pageH;
    const boxBottomY = boxTopY - boxH;

    // 1. Photo box embedding (aspect-ratio-fitted & centered inside the exact photo box)
    if (slot.mappedFieldKey === 'studentPhoto') {
      if (embeddedPhoto) {
        const availW = Math.max(8, boxW - 2);
        const availH = Math.max(8, boxH - 2);
        const { fitW, fitH } = fitAspectBox(availW, availH, embeddedPhoto.width, embeddedPhoto.height);
        const drawX = boxX + 1 + (availW - fitW) / 2;
        const drawY = boxBottomY + 1 + (availH - fitH) / 2;
        page.drawRectangle({
          x: boxX,
          y: boxBottomY,
          width: boxW,
          height: boxH,
          color: rgb(1, 1, 1),
        });
        page.drawImage(embeddedPhoto, {
          x: drawX,
          y: drawY,
          width: fitW,
          height: fitH,
        });
      }
      continue;
    }

    // Analyze surrounding / underlying PDF font, size, baseline, and underlines for this exact slot
    const pageMetrics = analyzedTextByPage.get(pageNum) || [];
    const pageRules = horizontalRulesByPage.get(pageNum) || [];
    const slotStyle = analyzeSlotTypography({
      boxX,
      boxW,
      boxH,
      boxBottomY,
      boxTopY,
      pageMetrics,
      pageRules,
    });

    // 2. Checkbox vector checkmark drawing
    if (slot.mappedFieldKey.startsWith('checkbox')) {
      if (slotStyle.hasSampleText) {
        page.drawRectangle({
          x: boxX + 0.5,
          y: boxBottomY + 0.5,
          width: Math.max(4, boxW - 1),
          height: Math.max(4, boxH - 1),
          color: rgb(1, 1, 1),
        });
      }
      if (/^(checked|yes|true|1|✓|✔|x)$/i.test(rawVal)) {
        const cx = boxX + boxW * 0.5;
        const cy = boxBottomY + boxH * 0.5;
        const s = Math.min(boxW, boxH) * 0.34;
        page.drawLine({
          start: { x: cx - s * 0.9, y: cy + s * 0.05 },
          end: { x: cx - s * 0.15, y: cy - s * 0.75 },
          thickness: 1.4,
          color: rgb(0, 0, 0),
        });
        page.drawLine({
          start: { x: cx - s * 0.15, y: cy - s * 0.75 },
          end: { x: cx + s * 0.95, y: cy + s * 0.8 },
          thickness: 1.4,
          color: rgb(0, 0, 0),
        });
      }
      continue;
    }

    // Mask old sample glyphs strictly ABOVE any black underline so underlines remain 100% intact.
    // Preserve custom/unmatched slots when empty (e.g. checked static options like Self-Supporting).
    const shouldMaskSample =
      slotStyle.hasSampleText &&
      (slot.mappedFieldKey === 'clearMask' || Boolean(rawVal) || slot.mappedFieldKey !== 'custom');
    if (shouldMaskSample) {
      const maskX = Math.max(0, slotStyle.maskLeftX);
      const maskRight = Math.min(pageW, slotStyle.maskRightX);
      const maskW = Math.max(2, maskRight - maskX);
      const maskH = Math.max(2, slotStyle.maskTopY - slotStyle.maskBottomY);
      page.drawRectangle({
        x: maskX,
        y: slotStyle.maskBottomY,
        width: maskW,
        height: maskH,
        color: rgb(1, 1, 1),
      });
    }

    if (!rawVal || slot.mappedFieldKey === 'clearMask') {
      continue;
    }

    // Sanitize non-WinAnsi characters safely so pdf-lib StandardFonts never throw
    const safeText = rawVal.replace(/[^\x20-\x7E]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!safeText) continue;

    const chosenFont = fonts[slotStyle.fontFamily];
    let fontSize = slotStyle.fontSize;
    const fitWidth = slotStyle.maxFitWidth;
    while (fontSize > 6.0 && chosenFont.widthOfTextAtSize(safeText, fontSize) > fitWidth) {
      fontSize -= 0.25;
    }

    const textW = chosenFont.widthOfTextAtSize(safeText, fontSize);
    let drawX = slotStyle.drawX;
    if (slotStyle.centered || (boxW < 30 && textW <= boxW + 2)) {
      drawX = Math.max(boxX, boxX + (boxW - textW) / 2);
    }

    // Keep baseline Y aligned with original form typography
    const drawY = slotStyle.baselineY;

    page.drawText(safeText, {
      x: drawX,
      y: drawY,
      size: fontSize,
      font: chosenFont,
      color: rgb(0, 0, 0),
      maxWidth: Math.max(12, fitWidth),
      lineHeight: fontSize * 1.15,
    });
  }

  const pdfBytes = await pdfDoc.save();
  return {
    buffer: Buffer.from(pdfBytes),
    downloadExt: 'pdf',
    mimeType: 'application/pdf',
  };
}

interface PdfHorizontalRule {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface PdfTextMetric {
  str: string;
  x: number;
  y: number;
  w: number;
  h: number;
  fontFamily: 'serif' | 'sans-serif' | 'monospace';
}

interface SlotTypographyInfo {
  fontFamily: 'serif' | 'sans-serif' | 'monospace';
  fontSize: number;
  baselineY: number;
  drawX: number;
  maxFitWidth: number;
  centered: boolean;
  hasSampleText: boolean;
  maskLeftX: number;
  maskRightX: number;
  maskBottomY: number;
  maskTopY: number;
}

/**
 * Parses PDF page content streams with a real graphic-state token scanner (handling glued
 * operators like `rg282.84` / `ref*320.52`), suppresses pure-yellow highlight fills cleanly (`f*` -> `n`)
 * without disturbing black underlines or table borders, removes Highlight annotations, and records thin horizontal rules.
 */
function stripYellowHighlightsAndCollectRules(
  pdfDoc: PDFDocument
): Map<number, PdfHorizontalRule[]> {
  const rulesByPage = new Map<number, PdfHorizontalRule[]>();
  const pages = pdfDoc.getPages();

  for (let pIdx = 0; pIdx < pages.length; pIdx++) {
    const pageNum = pIdx + 1;
    const page = pages[pIdx];
    const pageRules: PdfHorizontalRule[] = [];
    rulesByPage.set(pageNum, pageRules);

    // Drop /Subtype /Highlight widget/markup annots so yellow overlays don't stay
    const annots = page.node.Annots();
    if (annots) {
      for (let i = annots.size() - 1; i >= 0; i--) {
        const looked = annots.lookup(i);
        if (looked instanceof PDFDict) {
          const subtype = looked.get(PDFName.of('Subtype'));
          if (subtype && subtype.toString() === '/Highlight') {
            annots.remove(i);
          }
        }
      }
    }

    const contents = page.node.Contents();
    if (!contents) continue;
    const refs =
      contents instanceof PDFArray
        ? Array.from({ length: contents.size() }, (_, idx) => contents.get(idx))
        : [contents];

    for (const ref of refs) {
      const stream = pdfDoc.context.lookup(ref);
      if (!(stream instanceof PDFRawStream)) continue;

      const filter = stream.dict.get(PDFName.of('Filter'));
      const isFlate = filter && filter.toString().includes('FlateDecode');
      let rawStr = '';
      try {
        const rawBytes = isFlate
          ? zlib.inflateSync(Buffer.from(stream.contents))
          : Buffer.from(stream.contents);
        rawStr = rawBytes.toString('latin1');
      } catch {
        continue;
      }

      const stateStack: Array<{ isYellow: boolean; isDark: boolean; ctm: PdfCtm }> = [
        { isYellow: false, isDark: true, ctm: [1, 0, 0, 1, 0, 0] },
      ];
      let operands: string[] = [];
      let lastRect: { x: number; y: number; w: number; h: number } | null = null;
      let lastMove: { x: number; y: number } | null = null;
      let lastLine: { x: number; y: number } | null = null;
      const replacements: Array<{ start: number; end: number; text: string }> = [];

      const tokenRegex = new RegExp(PDF_CONTENT_TOKEN_REGEX.source, 'g');
      let m: RegExpExecArray | null;
      while ((m = tokenRegex.exec(rawStr)) !== null) {
        const tok = m[0];
        if (isPdfOperandToken(tok)) {
          operands.push(tok);
          continue;
        }

        const state = stateStack[stateStack.length - 1];

        if (tok === 'q') {
          stateStack.push({
            isYellow: state.isYellow,
            isDark: state.isDark,
            ctm: [...state.ctm] as PdfCtm,
          });
        } else if (tok === 'Q') {
          if (stateStack.length > 1) stateStack.pop();
        } else if (tok === 'cm' && operands.length >= 6) {
          const mat = operands.slice(-6).map(Number) as PdfCtm;
          if (mat.every((v) => Number.isFinite(v))) {
            state.ctm = multiplyPdfCtm(mat, state.ctm);
          }
        } else if (tok === 'rg' && operands.length >= 3) {
          const r = Number(operands[operands.length - 3]);
          const g = Number(operands[operands.length - 2]);
          const b = Number(operands[operands.length - 1]);
          state.isYellow = isYellowRgb(r, g, b);
          state.isDark = r <= 0.25 && g <= 0.25 && b <= 0.25;
        } else if (tok === 'g' && operands.length >= 1) {
          const gray = Number(operands[operands.length - 1]);
          state.isYellow = false;
          state.isDark = gray <= 0.25;
        } else if (tok === 'k' && operands.length >= 4) {
          const c = Number(operands[operands.length - 4]);
          const mg = Number(operands[operands.length - 3]);
          const y = Number(operands[operands.length - 2]);
          const k = Number(operands[operands.length - 1]);
          state.isYellow = c <= 0.15 && mg <= 0.15 && y >= 0.78 && k <= 0.15;
          state.isDark = k >= 0.75;
        } else if (tok === 're' && operands.length >= 4) {
          lastRect = {
            x: Number(operands[operands.length - 4]),
            y: Number(operands[operands.length - 3]),
            w: Number(operands[operands.length - 2]),
            h: Number(operands[operands.length - 1]),
          };
          lastMove = null;
          lastLine = null;
        } else if (tok === 'm' && operands.length >= 2) {
          lastMove = {
            x: Number(operands[operands.length - 2]),
            y: Number(operands[operands.length - 1]),
          };
        } else if (tok === 'l' && operands.length >= 2) {
          lastLine = {
            x: Number(operands[operands.length - 2]),
            y: Number(operands[operands.length - 1]),
          };
        } else if (tok === 'f' || tok === 'f*' || tok === 'F') {
          if (state.isYellow && lastRect) {
            replacements.push({ start: m.index, end: m.index + tok.length, text: ' n ' });
          } else if (state.isDark && lastRect) {
            const [xA, yA] = applyPdfCtm(lastRect.x, lastRect.y, state.ctm);
            const [xB, yB] = applyPdfCtm(lastRect.x + lastRect.w, lastRect.y + lastRect.h, state.ctm);
            const w = Math.abs(xB - xA);
            const h = Math.abs(yB - yA);
            if (h > 0 && h <= 2.8 && w >= 8) {
              pageRules.push({ x: Math.min(xA, xB), y: Math.min(yA, yB), w, h });
            }
          }
          lastRect = null;
        } else if (tok === 'S' || tok === 's' || tok === 'B' || tok === 'B*') {
          if (lastMove && lastLine) {
            const [xA, yA] = applyPdfCtm(lastMove.x, lastMove.y, state.ctm);
            const [xB, yB] = applyPdfCtm(lastLine.x, lastLine.y, state.ctm);
            if (Math.abs(yA - yB) <= 1.2 && Math.abs(xB - xA) >= 8) {
              pageRules.push({
                x: Math.min(xA, xB),
                y: Math.min(yA, yB) - 0.4,
                w: Math.abs(xB - xA),
                h: 0.9,
              });
            }
          } else if (lastRect) {
            const [xA, yA] = applyPdfCtm(lastRect.x, lastRect.y, state.ctm);
            const [xB, yB] = applyPdfCtm(lastRect.x + lastRect.w, lastRect.y + lastRect.h, state.ctm);
            const w = Math.abs(xB - xA);
            const h = Math.abs(yB - yA);
            if (h > 0 && h <= 2.8 && w >= 8) {
              pageRules.push({ x: Math.min(xA, xB), y: Math.min(yA, yB), w, h });
            }
          }
          lastRect = null;
          lastMove = null;
          lastLine = null;
        } else if (tok === 'n') {
          lastRect = null;
          lastMove = null;
          lastLine = null;
        }

        operands = [];
      }

      if (replacements.length > 0) {
        let updated = '';
        let cursor = 0;
        for (const rep of replacements) {
          updated += rawStr.slice(cursor, rep.start) + rep.text;
          cursor = rep.end;
        }
        updated += rawStr.slice(cursor);

        const outBuf = isFlate
          ? zlib.deflateSync(Buffer.from(updated, 'latin1'))
          : Buffer.from(updated, 'latin1');
        // Mutate stream contents directly (pdf-lib updates Length on save)
        (stream as unknown as { contents: Uint8Array }).contents = new Uint8Array(outBuf);
        stream.dict.set(PDFName.of('Length'), PDFNumber.of(outBuf.length));
      }
    }
  }

  return rulesByPage;
}

async function extractPdfPageTextMetrics(
  pdfBuffer: Buffer
): Promise<Map<number, PdfTextMetric[]>> {
  const byPage = new Map<number, PdfTextMetric[]>();
  try {
    const doc = await pdfjsLib.getDocument({
      data: new Uint8Array(pdfBuffer),
      verbosity: 0,
    }).promise;

    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      const styles = (tc.styles || {}) as Record<string, { fontFamily?: string }>;
      const metrics: PdfTextMetric[] = [];

      for (const rawItem of tc.items as Array<{
        str?: string;
        fontName?: string;
        transform?: number[];
        width?: number;
        height?: number;
      }>) {
        const str = rawItem.str || '';
        if (!str.trim() || !rawItem.transform) continue;
        const famRaw = styles[rawItem.fontName || '']?.fontFamily || 'serif';
        const fontFamily: PdfTextMetric['fontFamily'] =
          famRaw === 'sans-serif' ? 'sans-serif' : famRaw === 'monospace' ? 'monospace' : 'serif';
        const h = Math.abs(rawItem.height || rawItem.transform[3] || 10.5);
        metrics.push({
          str,
          x: rawItem.transform[4],
          y: rawItem.transform[5],
          w: rawItem.width || 0,
          h: h > 4 ? h : 10.5,
          fontFamily,
        });
      }
      byPage.set(p, metrics);
    }
  } catch {
    // Non-fatal fallback to standard metrics
  }
  return byPage;
}

function analyzeSlotTypography(params: {
  boxX: number;
  boxW: number;
  boxH: number;
  boxBottomY: number;
  boxTopY: number;
  pageMetrics: PdfTextMetric[];
  pageRules: PdfHorizontalRule[];
}): SlotTypographyInfo {
  const { boxX, boxW, boxH, boxBottomY, boxTopY, pageMetrics, pageRules } = params;

  // Text items actually inside this slot box (ignore caption lines sitting below boxBottomY)
  const insideItems = pageMetrics.filter((m) => {
    const vertOk = m.y >= boxBottomY - 1.2 && m.y <= boxTopY + 0.5;
    if (!vertOk) return false;
    const itemLeft = m.x;
    const itemRight = m.x + Math.max(2, m.w);
    const overlap = Math.min(boxX + boxW + 1, itemRight) - Math.max(boxX - 1, itemLeft);
    return (
      (itemLeft >= boxX - 2 && itemLeft <= boxX + boxW - 1) ||
      overlap > Math.min(m.w * 0.5, 6)
    );
  });

  // Dominant font family on the page (ignore Chinese-only monospace glyphs)
  const asciiItems = pageMetrics.filter((m) => /[A-Za-z0-9]/.test(m.str));
  let serifCount = 0;
  let sansCount = 0;
  for (const a of asciiItems) {
    if (a.fontFamily === 'sans-serif') sansCount++;
    else if (a.fontFamily === 'serif') serifCount++;
  }
  const pageDominantFont: 'serif' | 'sans-serif' | 'monospace' =
    sansCount > serifCount * 1.3 ? 'sans-serif' : 'serif';

  let fontFamily: 'serif' | 'sans-serif' | 'monospace' = pageDominantFont;
  let fontSize = Math.min(13, Math.max(8.5, boxH * 0.68));
  let baselineY = boxBottomY + Math.max(2.0, (boxH - fontSize) * 0.42);
  let drawX = boxX + 1.5;
  let centered = false;
  let hasSampleText = false;
  let maskLeftX = boxX;
  let maskRightX = boxX + boxW;

  if (insideItems.length > 0) {
    hasSampleText = true;
    // Prefer ASCII/numeric sample items positioned near or inside boxX
    const insideStarted = insideItems.filter((i) => i.x >= boxX - 2.5);
    const primaryPool = insideStarted.length > 0 ? insideStarted : insideItems;
    const primary =
      primaryPool.find((i) => /[A-Za-z0-9]/.test(i.str)) || primaryPool[0];
    fontFamily = primary.fontFamily === 'monospace' ? pageDominantFont : primary.fontFamily;
    fontSize = Math.min(18, Math.max(7.5, primary.h));
    baselineY = primary.y;
    const spansStaticLeft = primary.x < boxX - 2.5;
    drawX = spansStaticLeft
      ? boxX + 0.5
      : Math.max(boxX + 0.5, Math.min(boxX + boxW - 4, primary.x));

    // Preserve centered alignment only when sample item starts cleanly inside the box
    const clippedRight = Math.min(boxX + boxW, primary.x + primary.w);
    const renderedW = Math.max(0, clippedRight - primary.x);
    if (!spansStaticLeft && insideItems.length === 1 && boxW > renderedW + 18) {
      const leftGap = primary.x - boxX;
      const rightGap = boxX + boxW - clippedRight;
      if (leftGap > 8 && Math.abs(leftGap - rightGap) <= 8) {
        centered = true;
      }
    }

    // Clamp horizontal mask tightly to the highlighted box so preceding labels ('Email/Wechat:', 'r:') never get clipped
    const minSampleX = Math.min(...insideItems.map((i) => i.x));
    const maxSampleX = Math.max(...insideItems.map((i) => i.x + i.w));
    maskLeftX = spansStaticLeft ? boxX : Math.max(boxX - 0.5, minSampleX - 0.8);
    maskRightX = Math.min(boxX + boxW + 0.5, maxSampleX + 0.8);
    if (maskRightX <= maskLeftX + 2) {
      maskRightX = boxX + boxW;
    }
  } else {
    // Blank slot: inherit exact baseline & font from nearest label text on the same row
    const boxMidY = boxBottomY + boxH * 0.3;
    const rowNeighbors = asciiItems
      .filter((m) => Math.abs(m.y - boxMidY) <= Math.max(6, boxH * 0.85))
      .sort((a, b) => {
        const distA = a.x + a.w <= boxX ? boxX - (a.x + a.w) : Math.abs(a.x - (boxX + boxW));
        const distB = b.x + b.w <= boxX ? boxX - (b.x + b.w) : Math.abs(b.x - (boxX + boxW));
        return distA - distB;
      });
    if (rowNeighbors[0]) {
      const nb = rowNeighbors[0];
      fontFamily = nb.fontFamily === 'monospace' ? pageDominantFont : nb.fontFamily;
      fontSize = Math.min(17, Math.max(8, nb.h));
      baselineY = nb.y;
    }
  }

  // Detect any horizontal black underline rule directly beneath this slot so masking NEVER touches it!
  const matchingRules = pageRules.filter((r) => {
    const horizOverlap = Math.min(boxX + boxW + 6, r.x + r.w) - Math.max(boxX - 6, r.x);
    if (horizOverlap < 6) return false;
    const ruleTop = r.y + r.h;
    return ruleTop >= boxBottomY - 3 && ruleTop <= baselineY + 0.6;
  });

  const highestRuleTop =
    matchingRules.length > 0 ? Math.max(...matchingRules.map((r) => r.y + r.h)) : -1;

  let maskBottomY = baselineY - fontSize * 0.14;
  if (highestRuleTop > 0) {
    maskBottomY = Math.max(maskBottomY, highestRuleTop + 0.25);
    // Keep text baseline cleanly above the underline rule
    baselineY = Math.max(baselineY, highestRuleTop + 1.1);
  }
  const maskTopY = Math.max(
    maskBottomY + 2,
    Math.min(boxTopY + 0.5, baselineY + fontSize * 0.92)
  );

  let maxFitWidth = boxW < 30 ? boxW + 1.5 : Math.max(8, boxW - 2);
  if (matchingRules.length > 0 && boxW >= 30) {
    const ruleRight = Math.max(...matchingRules.map((r) => r.x + r.w));
    if (ruleRight > boxX + boxW + 4) {
      const blockingRight = pageMetrics.some(
        (m) =>
          Math.abs(m.y - baselineY) <= fontSize * 0.65 &&
          m.x >= boxX + boxW - 1 &&
          m.x < ruleRight
      );
      if (!blockingRight) {
        maxFitWidth = Math.max(maxFitWidth, ruleRight - drawX - 1);
      }
    }
  }

  if (matchingRules.length > 0 && !hasSampleText && boxW >= 24) {
    centered = true;
  }

  return {
    fontFamily,
    fontSize,
    baselineY,
    drawX,
    maxFitWidth,
    centered,
    hasSampleText,
    maskLeftX,
    maskRightX,
    maskBottomY,
    maskTopY,
  };
}
