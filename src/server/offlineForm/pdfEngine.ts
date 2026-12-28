import path from 'node:path';
import zlib from 'node:zlib';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, StandardFonts, type PDFFont } from 'pdf-lib';
import type { OfflineFormFormat, OfflineFormSlot } from '../../types/crm.ts';
import { callGeminiJsonWithQuotaFallback, isGeminiQuotaError, isGeminiSkippableError, safeParseJson } from './aiClient.ts';
import { parseDocxFormStructure } from './docxParser.ts';
import { extractTextFromXmlFragment } from './docxXmlUtils.ts';
import {
  applyPermanentOfflineFormRulesToSlots,
  analyzeOfflineFormSlotsWithAI,
  CATALOG_PROMPT_LIST,
  heuristicFieldMap,
  isUniversityStaticContactText,
  VALID_FIELD_KEYS,
} from './fieldMapping.ts';

export interface PdfHorizontalRule {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PdfTextMetric {
  str: string;
  x: number;
  y: number;
  w: number;
  h: number;
  fontFamily: 'serif' | 'sans-serif' | 'monospace';
}

export interface SlotTypographyInfo {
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


export type PdfCtm = [number, number, number, number, number, number];

export const PDF_CONTENT_TOKEN_REGEX =
  /\((?:\\.|[^\\)])*\)|<<|>>|<[0-9A-Fa-f\s]*>|\/[^\s()<>[\]{}/%]+|\[|\]|[-+]?(?:\d*\.\d+|\d+\.?)|[A-Za-z*'"]+/g;

export function multiplyPdfCtm(m: PdfCtm, cur: PdfCtm): PdfCtm {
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

export function applyPdfCtm(x: number, y: number, ctm: PdfCtm): [number, number] {
  return [ctm[0] * x + ctm[2] * y + ctm[4], ctm[1] * x + ctm[3] * y + ctm[5]];
}

export function isPdfOperandToken(tok: string): boolean {
  return (
    /^[-+]?(?:\d*\.\d+|\d+\.?)$/.test(tok) ||
    tok.startsWith('/') ||
    tok.startsWith('(') ||
    tok.startsWith('<') ||
    tok === '[' ||
    tok === ']'
  );
}

export function isYellowRgb(r: number, g: number, b: number): boolean {
  return r >= 0.85 && g >= 0.72 && b <= 0.5;
}

export function decodePdfStreamBytes(stream: PDFRawStream): string {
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

export interface PdfTextRun {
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
      if (isGeminiSkippableError(err)) {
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

    return applyPermanentOfflineFormRulesToSlots(merged, params.fillPrompt);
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
    if (isGeminiSkippableError(err)) {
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


/**
 * Parses PDF page content streams with a real graphic-state token scanner (handling glued
 * operators like `rg282.84` / `ref*320.52`), suppresses pure-yellow highlight fills cleanly (`f*` -> `n`)
 * without disturbing black underlines or table borders, removes Highlight annotations, and records thin horizontal rules.
 */
export function stripYellowHighlightsAndCollectRules(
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

export async function extractPdfPageTextMetrics(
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

export function analyzeSlotTypography(params: {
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

