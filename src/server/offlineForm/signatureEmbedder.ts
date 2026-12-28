import type JSZip from 'jszip';
import { extractTextFromXmlFragment, getImagePixelDimensions } from './docxXmlUtils.ts';

const MAX_SIGNATURE_BYTES = 5 * 1024 * 1024;
const SIGNATURE_MAX_WIDTH_EMU = 1224000; // ~3.4 cm
const SIGNATURE_MAX_HEIGHT_EMU = 360000; // ~1.0 cm

const DISCLAIMER_RE =
  /invalid\s+without|not\s+valid\s+without|无此签名|若无签字|视为无效|申请无效/i;

const SPONSOR_SIGNATURE_RE =
  /(?:担保人签[字名]|保证人签[字名]|监护人签[字名]|sponsor[\u2019']?s?\s*signature|guarantor[\u2019']?s?\s*signature|guardian[\u2019']?s?\s*signature|signature\s*of\s*(?:the\s*)?(?:sponsor|guarantor|guardian)|监护人签字\s*[（(]\s*signature\s*[)）])/i;

const APPLICANT_SIGNATURE_RE =
  /(?:申请人签[字名]|applicant[\u2019']?s?\s*signature|signature\s*of\s*(?:the\s*)?applicant)/i;

const SIGNATURE_LABEL_END_RE = {
  sponsor:
    /(?:经济担保人签名|担保人签[字名]|保证人签[字名]|监护人签[字名]|signature\s*of\s*(?:the\s*)?(?:sponsor|guarantor|guardian)|(?:financial\s*)?(?:sponsor|guarantor|guardian)[\u2019']?s?\s*signature)(?:\s*[（(]\s*(?:signature|guarantor[\u2019']?s?\s*signature|sponsor[\u2019']?s?\s*signature)\s*[)）])?(?:\s*(?:\/|\s)?\s*(?:经济担保人签名|担保人签[字名]|保证人签[字名]|监护人签[字名]|signature\s*of\s*(?:the\s*)?(?:sponsor|guarantor|guardian)|(?:financial\s*)?(?:sponsor|guarantor|guardian)[\u2019']?s?\s*signature))?\s*[:：]?/gi,
  applicant:
    /(?:申请人签[字名]|signature\s*of\s*(?:the\s*)?applicant|applicant[\u2019']?s?\s*signature)(?:\s*[（(]\s*(?:signature\s*of\s*(?:the\s*)?applicant|applicant[\u2019']?s?\s*signature)\s*[)）])?(?:\s*(?:\/|\s)?\s*(?:申请人签[字名]|signature\s*of\s*(?:the\s*)?applicant|applicant[\u2019']?s?\s*signature))?\s*[:：]?/gi,
};

export function decodeSignatureBase64(input: unknown): Buffer | null {
  if (typeof input !== 'string' || !input.trim()) return null;
  const raw = input.trim().replace(/^data:image\/(?:png|jpeg|jpg);base64,/i, '');
  if (!raw || raw.length > MAX_SIGNATURE_BYTES * 1.5) return null;
  try {
    const buf = Buffer.from(raw, 'base64');
    if (buf.length === 0 || buf.length > MAX_SIGNATURE_BYTES) return null;
    const isPng = buf.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const isJpeg = buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    if (!isPng && !isJpeg) return null;
    return buf;
  } catch {
    return null;
  }
}

function getSignatureFormatInfo(buf: Buffer): { ext: 'png' | 'jpg'; contentType: string } | null {
  if (buf.length === 0 || buf.length > MAX_SIGNATURE_BYTES) return null;
  if (buf.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) {
    return { ext: 'png', contentType: 'image/png' };
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: 'jpg', contentType: 'image/jpeg' };
  }
  return null;
}

function computeSignatureExtentEmu(buf: Buffer): { cx: number; cy: number } {
  const dims = getImagePixelDimensions(buf);
  if (!dims || dims.width <= 0 || dims.height <= 0) {
    return { cx: 1080000, cy: 320000 };
  }
  const scale = Math.min(
    SIGNATURE_MAX_WIDTH_EMU / dims.width,
    SIGNATURE_MAX_HEIGHT_EMU / dims.height
  );
  const cx = Math.max(360000, Math.round(dims.width * scale));
  const cy = Math.max(140000, Math.round(dims.height * scale));
  return { cx, cy };
}

function buildInlineSignatureRunXml(
  relId: string,
  docPrId: number,
  cx: number,
  cy: number,
  label: string
): string {
  return `<w:r><w:rPr><w:noProof/></w:rPr><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="${docPrId}" name="${label}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${docPrId}" name="${label}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="${relId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
}

function registerSignatureAssetInZip(
  zip: JSZip,
  relsXml: string,
  ctXml: string,
  mediaBaseName: string,
  buf: Buffer
): { relId: string; relsXml: string; ctXml: string; cx: number; cy: number } | null {
  const fmt = getSignatureFormatInfo(buf);
  if (!fmt) return null;

  const target = `media/${mediaBaseName}.${fmt.ext}`;
  zip.file(`word/${target}`, buf);

  let nextCtXml = ctXml;
  if (!new RegExp(`Extension=["']${fmt.ext}["']`, 'i').test(nextCtXml)) {
    nextCtXml = nextCtXml.replace(
      /<\/Types>/i,
      `<Default Extension="${fmt.ext}" ContentType="${fmt.contentType}"/></Types>`
    );
  }

  let maxIdNum = 100;
  for (const m of relsXml.matchAll(/Id=["']rId(\d+)["']/gi)) {
    const n = Number(m[1]);
    if (Number.isFinite(n) && n > maxIdNum) maxIdNum = n;
  }
  const relId = `rId${maxIdNum + 1}`;
  const relTag = `<Relationship Id="${relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${target}"/>`;
  const nextRelsXml = relsXml.replace(/<\/Relationships>/i, `${relTag}</Relationships>`);

  const { cx, cy } = computeSignatureExtentEmu(buf);
  return { relId, relsXml: nextRelsXml, ctXml: nextCtXml, cx, cy };
}

function extractRawRunText(runXml: string): string {
  let out = '';
  for (const m of runXml.matchAll(/<w:t(?:\s+[^>]*)?>([\s\S]*?)<\/w:t>/g)) {
    out += m[1]
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&amp;/g, '&');
  }
  return out;
}

function insertInlineSignatureAfterLabelInParagraph(
  pXml: string,
  kind: 'applicant' | 'sponsor',
  sigRunXml: string
): string | null {
  // Map plain-text offsets to individual <w:r> elements using the exact same un-trimmed text
  const runs = Array.from(pXml.matchAll(/<w:r\b[\s\S]*?<\/w:r>/g));
  if (runs.length === 0) return null;

  const runTexts = runs.map((r) => extractRawRunText(r[0]));
  const plainText = runTexts.join('');
  if (!plainText || DISCLAIMER_RE.test(plainText)) return null;

  const re = new RegExp(SIGNATURE_LABEL_END_RE[kind].source, 'gi');
  let lastMatch: RegExpExecArray | null = null;
  let m: RegExpExecArray | null;
  while ((m = re.exec(plainText)) !== null) {
    lastMatch = m;
  }
  if (!lastMatch || lastMatch.index === undefined) return null;

  const targetEndChar = lastMatch.index + lastMatch[0].length;

  let cursor = 0;
  let insertRunIdx = -1;
  let endInRun = -1;

  for (let i = 0; i < runs.length; i++) {
    const rt = runTexts[i];
    const runStart = cursor;
    const runEnd = cursor + rt.length;
    if (insertRunIdx === -1 && targetEndChar > runStart && targetEndChar <= runEnd) {
      insertRunIdx = i;
      endInRun = targetEndChar - runStart;
    }
    cursor = runEnd;
  }

  if (insertRunIdx === -1) return null;

  const targetRun = runs[insertRunIdx];
  const targetRunStart = targetRun.index!;
  const targetRunEnd = targetRunStart + targetRun[0].length;

  // If the remainder of the run is trailing underscores/spaces (e.g. "Applicant’s Signature: _______"), trim them cleanly so the inline signature sits right on the line without shifting Date off-page.
  const trailingText = runTexts[insertRunIdx].slice(endInRun);
  const nextIsOnlyUnderscoreRun =
    insertRunIdx + 1 < runs.length &&
    /^[_\s\u00A0]{4,}$/.test(runTexts[insertRunIdx + 1]);

  const spacerRun = '<w:r><w:t xml:space="preserve"> </w:t></w:r>';

  if (nextIsOnlyUnderscoreRun) {
    const nextRun = runs[insertRunIdx + 1];
    const nextStart = nextRun.index!;
    const nextEnd = nextStart + nextRun[0].length;
    return pXml.slice(0, nextStart) + spacerRun + sigRunXml + spacerRun + pXml.slice(nextEnd);
  }

  if (/^[_\s\u00A0]{4,}$/.test(trailingText)) {
    const keptText = runTexts[insertRunIdx].slice(0, endInRun);
    const updatedRun = targetRun[0].replace(
      /<w:t(?:\s+[^>]*)?>[\s\S]*?<\/w:t>/,
      `<w:t xml:space="preserve">${keptText
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')}</w:t>`
    );
    return (
      pXml.slice(0, targetRunStart) +
      updatedRun +
      spacerRun +
      sigRunXml +
      spacerRun +
      pXml.slice(targetRunEnd)
    );
  }

  // Otherwise insert right after the matched label run (leaving Date & all other text untouched!)
  return pXml.slice(0, targetRunEnd) + spacerRun + sigRunXml + spacerRun + pXml.slice(targetRunEnd);
}

export async function embedSignaturesIntoDocxZip(
  zip: JSZip,
  opts: {
    applicantSignatureBuffer?: Buffer | null;
    sponsorSignatureBuffer?: Buffer | null;
  }
): Promise<{ applicantInsertedCount: number; sponsorInsertedCount: number }> {
  const appBuf = opts.applicantSignatureBuffer;
  const sponsorBuf = opts.sponsorSignatureBuffer;
  if ((!appBuf || appBuf.length === 0) && (!sponsorBuf || sponsorBuf.length === 0)) {
    return { applicantInsertedCount: 0, sponsorInsertedCount: 0 };
  }

  const docFile = zip.file('word/document.xml');
  const relsFile = zip.file('word/_rels/document.xml.rels');
  const ctFile = zip.file('[Content_Types].xml');
  if (!docFile || !relsFile || !ctFile) {
    return { applicantInsertedCount: 0, sponsorInsertedCount: 0 };
  }

  const docXml = await docFile.async('string');
  let relsXml = await relsFile.async('string');
  let ctXml = await ctFile.async('string');

  const appAsset =
    appBuf && appBuf.length > 0
      ? registerSignatureAssetInZip(zip, relsXml, ctXml, 'crm_applicant_sig', appBuf)
      : null;
  if (appAsset) {
    relsXml = appAsset.relsXml;
    ctXml = appAsset.ctXml;
  }

  const sponsorAsset =
    sponsorBuf && sponsorBuf.length > 0
      ? registerSignatureAssetInZip(zip, relsXml, ctXml, 'crm_sponsor_sig', sponsorBuf)
      : null;
  if (sponsorAsset) {
    relsXml = sponsorAsset.relsXml;
    ctXml = sponsorAsset.ctXml;
  }

  if (!appAsset && !sponsorAsset) {
    return { applicantInsertedCount: 0, sponsorInsertedCount: 0 };
  }

  let nextDocPrId = 9500;
  let applicantInsertedCount = 0;
  let sponsorInsertedCount = 0;

  const updatedDocXml = docXml.replace(/<w:p\b[\s\S]*?<\/w:p>/g, (pXml) => {
    const plain = extractTextFromXmlFragment(pXml);
    if (!plain || DISCLAIMER_RE.test(plain)) return pXml;

    let current = pXml;

    if (sponsorAsset && SPONSOR_SIGNATURE_RE.test(plain)) {
      const sigRun = buildInlineSignatureRunXml(
        sponsorAsset.relId,
        nextDocPrId++,
        sponsorAsset.cx,
        sponsorAsset.cy,
        'SponsorSignature'
      );
      const replaced = insertInlineSignatureAfterLabelInParagraph(current, 'sponsor', sigRun);
      if (replaced) {
        current = replaced;
        sponsorInsertedCount++;
      }
    }

    if (appAsset && APPLICANT_SIGNATURE_RE.test(plain)) {
      const sigRun = buildInlineSignatureRunXml(
        appAsset.relId,
        nextDocPrId++,
        appAsset.cx,
        appAsset.cy,
        'ApplicantSignature'
      );
      const replaced = insertInlineSignatureAfterLabelInParagraph(current, 'applicant', sigRun);
      if (replaced) {
        current = replaced;
        applicantInsertedCount++;
      }
    }

    return current;
  });

  if (applicantInsertedCount > 0 || sponsorInsertedCount > 0) {
    zip.file('word/document.xml', updatedDocXml);
    zip.file('word/_rels/document.xml.rels', relsXml);
    zip.file('[Content_Types].xml', ctXml);
  }

  return { applicantInsertedCount, sponsorInsertedCount };
}
