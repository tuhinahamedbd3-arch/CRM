import crypto from 'node:crypto';
import jpeg from 'jpeg-js';
import JSZip from 'jszip';
import { PNG } from 'pngjs';
import { OFFLINE_FORM_FIELD_OPTIONS } from '../../types/crm.ts';

export function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

export function encodeXmlEntities(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function extractTextFromXmlFragment(xml: string): string {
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

export function hasRunUnderline(runXml: string): boolean {
  const uMatch = runXml.match(/<w:u\b([^>]*)(?:\/>|>)/i);
  if (!uMatch) return false;
  return !/w:val=["']none["']/i.test(uMatch[1] || '');
}

export function extractTextWithBlankMarkersFromXmlFragment(xml: string): string {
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


export function parseDocxExtentSize(xml: string): { cx: number; cy: number } | null {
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

export function isPortraitOrPhotoFrameXml(xml: string): boolean {
  if (!/<mc:AlternateContent\b|<w:drawing\b|<w:pict\b|<v:imagedata\b/i.test(xml)) return false;
  const metaText = Array.from(
    xml.matchAll(/(?:name|descr|alt|title)=["']([^"']+)["']/gi),
    (m) => decodeXmlEntities(m[1])
  ).join(' ');
  if (
    metaText &&
    /校徽|university\s*logo|\blogo\b|emblem|crest|seal|badge|watermark/i.test(metaText) &&
    !/photo|portrait|照片|applicant/i.test(metaText)
  ) {
    return false;
  }
  const sz = parseDocxExtentSize(xml);
  if (!sz) return /<v:imagedata\b|<a:blip\b/i.test(xml);
  const inBounds = sz.cx >= 450000 && sz.cx <= 3000000 && sz.cy >= 550000 && sz.cy <= 3800000;
  if (!inBounds) return false;
  const hasExplicitPhotoFrame = /<w:txbxContent|<wps:wsp|photo|portrait|照片/i.test(xml);
  return hasExplicitPhotoFrame || sz.cy >= sz.cx * 1.12;
}

export function getImagePixelDimensions(buf: Buffer): { width: number; height: number } | null {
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

export function fitAspectBox(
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

export const whiteBgPhotoCache = new Map<string, Buffer>();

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

export function isYellowHighlightColor(val: string): boolean {
  return /^(?:yellow|darkyellow)$/i.test((val || '').trim());
}

export function isYellowShadingFill(hex: string): boolean {
  const clean = (hex || '').trim().toUpperCase();
  if (!/^[0-9A-F]{6}$/.test(clean)) return false;
  if (clean === 'FFFFFF' || clean === '000000' || clean === 'F2F2F2' || clean === 'D9D9D9') {
    return false;
  }
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  // Matches yellow & soft-yellow fills (e.g. FFFF00, FFF2CC, FFE599, FFEB9C, FFD966, FFFF99)
  // while strictly rejecting red (FF0000), blue, green, grey, white, and black fills.
  return r >= 210 && g >= 190 && r - b >= 40 && g - b >= 30;
}

export function hasWordHighlightMarker(xml: string): boolean {
  const hlRegex = /<w:highlight\b[^>]*w:val=["']([^"']+)["']/gi;
  let hm: RegExpExecArray | null;
  while ((hm = hlRegex.exec(xml)) !== null) {
    if (isYellowHighlightColor(hm[1])) return true;
  }
  const shdRegex = /<w:shd\b[^>]*w:fill=["']([0-9A-Fa-f]{6})["']/gi;
  let m: RegExpExecArray | null;
  while ((m = shdRegex.exec(xml)) !== null) {
    if (isYellowShadingFill(m[1])) {
      return true;
    }
  }
  return false;
}

export function stripRunHighlightMarkers(runXml: string): string {
  return runXml
    .replace(/<w:highlight\b([^>]*)(?:\/>|>[\s\S]*?<\/w:highlight>)/gi, (full, attrs) => {
      const valMatch = String(attrs).match(/w:val=["']([^"']+)["']/i);
      if (valMatch && !isYellowHighlightColor(valMatch[1])) return full;
      return '';
    })
    .replace(/<w:shd\b([^>]*)(?:\/>|>[\s\S]*?<\/w:shd>)/gi, (full, attrs) => {
      const fillMatch = String(attrs).match(/w:fill=["']([0-9A-Fa-f]{6})["']/i);
      if (!fillMatch || !isYellowShadingFill(fillMatch[1])) {
        return full;
      }
      return '';
    });
}

export function hasHighlightedRunInXml(xml: string): boolean {
  const runMatches = xml.match(/<w:r\b[\s\S]*?<\/w:r>/g);
  if (!runMatches) return false;
  return runMatches.some((runXml) => hasWordHighlightMarker(runXml));
}

export function isCheckboxSymTag(symTag: string): boolean {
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

export function getCheckboxSymToggledChar(symTag: string, shouldCheck: boolean): string {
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

export function hasDocxCheckboxMarkup(xml: string): boolean {
  if (/<w:checkBox\b|<w14:checkbox\b|[☐□☑☒✔✓■]/i.test(xml)) return true;
  const syms = xml.match(/<w:sym\b[^>]*>/gi);
  return Boolean(syms && syms.some(isCheckboxSymTag));
}

export function hasBlankUnderscoreOrBracket(text: string): boolean {
  return /_{3,}|\[\s*\]|\(\s{2,}\)|：\s*$|:\s*$/.test(text);
}

export function findNextTagStart(xml: string, tag: string, fromIndex: number): number {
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

export function findOpenTagEnd(xml: string, openStart: number): number {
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

export function findMatchingTagEnd(xml: string, tag: string, openStart: number): number {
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

export function extractDirectNodesByTags<T extends string>(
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

export function maskXmlSubtrees(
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

export function unmaskXmlSubtrees(xml: string, placeholders: string[]): string {
  if (placeholders.length === 0) return xml;
  return xml.replace(/\uE000DOCXMASK(\d+)\uE001/g, (full, idxStr) => {
    const idx = Number(idxStr);
    return idx >= 0 && idx < placeholders.length ? placeholders[idx] : full;
  });
}

export function getHeaderFooterPathsFromZip(zip: JSZip): string[] {
  return Object.keys(zip.files)
    .filter((name) => !zip.files[name].dir && /^word\/(?:header|footer)\d*\.xml$/i.test(name))
    .sort();
}

export function extractXmlContainerSlice(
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


export function stripBoldFromRPr(rPrXml: string): string {
  return stripRunHighlightMarkers(rPrXml)
    .replace(/<w:b\b[^>]*\/>/gi, '')
    .replace(/<w:bCs\b[^>]*\/>/gi, '')
    .replace(/<w:b\b[^>]*>[\s\S]*?<\/w:b>/gi, '')
    .replace(/<w:bCs\b[^>]*>[\s\S]*?<\/w:bCs>/gi, '');
}

export function extractCleanRPrFromXml(xml: string): string {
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

export function buildConcatTextFromRuns(maskedXml: string): {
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

export function spliceTextRangeInMaskedDocxXml(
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


export function ensureRunUnderlineInRunXml(runXml: string): string {
  if (hasRunUnderline(runXml)) return runXml;
  if (/<w:rPr\b[\s\S]*?<\/w:rPr>/i.test(runXml)) {
    return runXml.replace(/<\/w:rPr>/i, '<w:u w:val="single"/></w:rPr>');
  }
  return runXml.replace(/<w:r\b([^>]*)>/i, '<w:r$1><w:rPr><w:u w:val="single"/></w:rPr>');
}

export function centerPadForBlank(val: string, blankWidth: number): string {
  const clean = (val || '').trim();
  if (!clean) return clean;
  if (clean.length >= 18) return `\u00A0${clean}\u00A0`;
  const padTotal = Math.max(2, Math.min(8, blankWidth - clean.length));
  const padL = Math.max(1, Math.floor(padTotal / 2));
  const padR = Math.max(1, padTotal - padL);
  return `${'\u00A0'.repeat(padL)}${clean}${'\u00A0'.repeat(padR)}`;
}

export function isValidDateUnitOccurrence(fullText: string, idx: number, unit: string): boolean {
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

export function replaceCharRangeWithStyledRunInMaskedXml(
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

export function centerStandaloneTableCellXml(tcXml: string): string {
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

const DATE_UNIT_BAD_FOLLOW_RE = /^[龄份期级度限内以满均终初]/;
const DATE_UNIT_RUN_RE =
  /[\s\u00A0]*(?:年(?:\s*\/\s*(?:YYYY|YY|Year|Y))?|月(?:\s*\/\s*(?:MM|Month|M))?|日(?:\s*\/\s*(?:DD|Day|D))?)[\s\u00A0]*/gi;

function setRunNoUnderlineRPr(rPrXml: string): string {
  const stripped = rPrXml
    .replace(/<w:u\b[^>]*\/>/gi, '')
    .replace(/<w:u\b[^>]*>[\s\S]*?<\/w:u>/gi, '');
  if (!stripped) return '<w:rPr><w:u w:val="none"/></w:rPr>';
  return stripped.replace(/<\/w:rPr>/i, '<w:u w:val="none"/></w:rPr>');
}

/**
 * Global Word post-pass for ALL forms:
 * When a date paragraph like "2007年/Y 01 月/M 30 日/D" has underline under unit words
 * (年/Y, 年/YY, 年/Year, 月/M, 月/MM, 月/Month, 日/D, 日/DD, 日/Day), strip the underline
 * from the unit words and adjacent spaces while keeping ONLY the numeric digits underlined.
 * Paragraphs where unit words are already un-underlined (e.g. "___2030___ 年/Y") are untouched.
 */
export function enforceNumericOnlyDateUnderlinesInXml(xml: string): string {
  if (!xml || !/<w:u\b/i.test(xml) || !/[年月日]/.test(xml)) return xml;

  return xml.replace(/<w:p\b[^>]*>(?:(?!<w:p\b)[\s\S])*?<\/w:p>/g, (pXml) => {
    if (!/<w:u\b/i.test(pXml) || !/[年月日]/.test(pXml)) return pXml;

    const { fullText, segments, runs } = buildConcatTextFromRuns(pXml);
    if (!fullText || segments.length === 0) return pXml;

    // Require either a split date sequence (at least 2 of 年/月/日) OR an explicit bilingual unit like 年/Y, 月/M, 日/D
    const hasMultiUnit =
      /年[\s\S]{0,30}月/.test(fullText) ||
      /月[\s\S]{0,30}日/.test(fullText) ||
      /年[\s\S]{0,45}日/.test(fullText);
    const hasBilingualUnit = /[年月日]\s*\/\s*(?:YYYY|YY|Year|Y|MM|Month|M|DD|Day|D)\b/i.test(
      fullText
    );
    if (!hasMultiUnit && !hasBilingualUnit) return pXml;

    const isCharUnderlined = new Array<boolean>(fullText.length).fill(false);
    for (const seg of segments) {
      if (!hasRunUnderline(runs[seg.runIdx].xml)) continue;
      for (let i = seg.textStart; i < seg.textEnd && i < fullText.length; i++) {
        isCharUnderlined[i] = true;
      }
    }

    const removeUnderline = new Array<boolean>(fullText.length).fill(false);
    let anyUnitWasUnderlined = false;
    let firstUnitMatchStart = -1;

    DATE_UNIT_RUN_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = DATE_UNIT_RUN_RE.exec(fullText)) !== null) {
      const matchStr = m[0];
      const mStart = m.index;
      const mEnd = mStart + matchStr.length;

      // Locate the core unit character (年/月/日) inside this match
      const coreOffset = matchStr.search(/[年月日]/);
      if (coreOffset < 0) continue;
      const coreIdx = mStart + coreOffset;
      const coreChar = fullText[coreIdx];

      // Skip ordinary Chinese words like 年龄, 月份, 日期
      const afterCore = fullText.slice(coreIdx + 1, coreIdx + 3);
      if (DATE_UNIT_BAD_FOLLOW_RE.test(afterCore)) continue;

      // Require unit to follow a date value/blank/space/boundary (not mid-sentence Chinese noun)
      const prevNonSpace = fullText.slice(0, mStart).replace(/[\s\u00A0]+$/, '');
      const prevChar = prevNonSpace ? prevNonSpace[prevNonSpace.length - 1] : '';
      if (
        prevChar &&
        !/[\d_:：\-/至自(（\[年月日yYmMdD]/.test(prevChar) &&
        !/^\/(?:YYYY|YY|Year|Y|MM|Month|M|DD|Day|D)/i.test(afterCore.trim())
      ) {
        continue;
      }

      // Measure only the non-whitespace unit token span (e.g. "年/Y")
      const unitBodyMatch = matchStr.match(/[年月日](?:\s*\/\s*(?:YYYY|YY|Year|Y|MM|Month|M|DD|Day|D))?/i);
      const unitBodyStart = mStart + (unitBodyMatch?.index ?? coreOffset);
      const unitBodyEnd = unitBodyStart + (unitBodyMatch?.[0]?.length ?? 1);

      // Only act if at least one character of the unit word itself is currently underlined!
      // This preserves already-clean templates like "___2030___ 年/Y __09__ 月/M" untouched.
      let unitHasUnderline = false;
      for (let i = unitBodyStart; i < unitBodyEnd; i++) {
        if (isCharUnderlined[i]) {
          unitHasUnderline = true;
          break;
        }
      }
      if (!unitHasUnderline) continue;

      // Avoid matching standalone "月" or "日" without a date sequence or bilingual slash
      if (coreChar !== '年' && !hasMultiUnit && !hasBilingualUnit) continue;

      anyUnitWasUnderlined = true;
      if (firstUnitMatchStart < 0) firstUnitMatchStart = mStart;

      // Strip underline across the unit word AND its adjacent whitespace so only numeric digits stay underlined
      for (let i = mStart; i < mEnd; i++) {
        removeUnderline[i] = true;
      }
    }

    if (!anyUnitWasUnderlined) return pXml;

    // Also strip leading whitespace immediately before the first number of this underlined date line (e.g. " 2007 年/Y")
    if (firstUnitMatchStart > 0) {
      let leadIdx = firstUnitMatchStart;
      while (leadIdx > 0 && /[\d]/.test(fullText[leadIdx - 1])) {
        leadIdx--;
      }
      let wsEnd = leadIdx;
      while (leadIdx > 0 && /[\s\u00A0]/.test(fullText[leadIdx - 1])) {
        leadIdx--;
      }
      const beforeWs = leadIdx > 0 ? fullText[leadIdx - 1] : '';
      if (leadIdx === 0 || /[:：至自(（\[]/.test(beforeWs)) {
        for (let i = leadIdx; i < wsEnd; i++) {
          removeUnderline[i] = true;
        }
      }
    }

    // Rewrite only underlined runs that contain at least one character marked removeUnderline
    const replacements: Array<{ start: number; end: number; text: string }> = [];
    for (const seg of segments) {
      const run = runs[seg.runIdx];
      if (!hasRunUnderline(run.xml)) continue;

      // Do not split complex runs that hold drawings, breaks, tabs, fields, or multiple <w:t> tags
      if (
        /<w:(?:drawing|pict|fldChar|instrText|tab|br)\b/i.test(run.xml) ||
        (run.xml.match(/<w:t\b/gi)?.length || 0) !== 1
      ) {
        continue;
      }

      let hasToggle = false;
      for (let i = seg.textStart; i < seg.textEnd && i < fullText.length; i++) {
        if (removeUnderline[i]) {
          hasToggle = true;
          break;
        }
      }
      if (!hasToggle) continue;

      const origRPr = run.xml.match(/<w:rPr\b[\s\S]*?<\/w:rPr>/i)?.[0] || '';
      const noURPr = setRunNoUnderlineRPr(origRPr);
      const rOpenMatch = run.xml.match(/^<w:r\b[^>]*>/i);
      const rOpen = rOpenMatch ? rOpenMatch[0] : '<w:r>';

      const chunks: Array<{ text: string; noUnderline: boolean }> = [];
      for (let i = 0; i < seg.decoded.length; i++) {
        const noU = Boolean(removeUnderline[seg.textStart + i]);
        const ch = seg.decoded[i];
        const last = chunks[chunks.length - 1];
        if (last && last.noUnderline === noU) {
          last.text += ch;
        } else {
          chunks.push({ text: ch, noUnderline: noU });
        }
      }

      const rebuilt = chunks
        .map(
          (c) =>
            `${rOpen}${c.noUnderline ? noURPr : origRPr}<w:t xml:space="preserve">${encodeXmlEntities(c.text)}</w:t></w:r>`
        )
        .join('');

      replacements.push({ start: run.start, end: run.end, text: rebuilt });
    }

    if (replacements.length === 0) return pXml;

    // Deduplicate & apply in order
    const deduped = new Map<number, { start: number; end: number; text: string }>();
    for (const rep of replacements) {
      if (!deduped.has(rep.start)) deduped.set(rep.start, rep);
    }

    let out = '';
    let pos = 0;
    for (const rep of Array.from(deduped.values()).sort((a, b) => a.start - b.start)) {
      out += pXml.slice(pos, rep.start) + rep.text;
      pos = rep.end;
    }
    out += pXml.slice(pos);
    return out;
  });
}

