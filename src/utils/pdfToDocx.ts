import { Document, ImageRun, Packer, Paragraph } from 'docx';
import JSZip from 'jszip';
import * as pdfjsLib from 'pdfjs-dist';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url
).toString();

function isPdfMagicBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  );
}

function isDocxZipMagicBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04
  );
}

export async function convertPdfBytesToDocxBlob(pdfData: ArrayBuffer | Uint8Array): Promise<Blob> {
  const bytes = pdfData instanceof Uint8Array ? pdfData : new Uint8Array(pdfData);
  if (!isPdfMagicBytes(bytes)) {
    throw new Error('Only PDF files can be converted via convertPdfBytesToDocxBlob; .docx files must stay untouched.');
  }
  const doc = await pdfjsLib.getDocument({ data: bytes }).promise;

  const sections: Array<{
    properties: {
      page: {
        size: { width: number; height: number };
        margin: { top: number; right: number; bottom: number; left: number; header: number; footer: number };
      };
    };
    children: Paragraph[];
  }> = [];

  for (let pageNum = 1; pageNum <= doc.numPages; pageNum++) {
    const page = await doc.getPage(pageNum);
    const vp1 = page.getViewport({ scale: 1 });
    const renderScale = 2.4;
    const vpRender = page.getViewport({ scale: renderScale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(vpRender.width);
    canvas.height = Math.round(vpRender.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Unable to initialize canvas context for Word conversion.');
    }

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vpRender, canvas }).promise;

    const pngBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((b) => {
        if (b) resolve(b);
        else reject(new Error('Failed to encode PDF page image.'));
      }, 'image/png');
    });
    const pngBytes = new Uint8Array(await pngBlob.arrayBuffer());

    // Exact page size in twips (1 pt = 20 twips) & ImageRun pixels (96 DPI = pt * 96 / 72)
    const widthTwips = Math.round(vp1.width * 20);
    const heightTwips = Math.round(vp1.height * 20);
    const imgWidthPx = Math.round((vp1.width * 96) / 72);
    const imgHeightPx = Math.max(100, Math.round((vp1.height * 96) / 72) - 2);

    sections.push({
      properties: {
        page: {
          size: { width: widthTwips, height: heightTwips },
          margin: { top: 0, right: 0, bottom: 0, left: 0, header: 0, footer: 0 },
        },
      },
      children: [
        new Paragraph({
          spacing: { before: 0, after: 0 },
          children: [
            new ImageRun({
              type: 'png',
              data: pngBytes,
              transformation: {
                width: imgWidthPx,
                height: imgHeightPx,
              },
            }),
          ],
        }),
      ],
    });
  }

  const wordDoc = new Document({ sections });
  return Packer.toBlob(wordDoc);
}

export async function convertFilledBundleBlobToWord(
  blob: Blob,
  suggestedFileName: string
): Promise<{ blob: Blob; fileName: string }> {
  const lowerName = suggestedFileName.toLowerCase();
  if (lowerName.endsWith('.docx') || blob.type.includes('wordprocessingml')) {
    return { blob, fileName: suggestedFileName };
  }

  const isZip =
    lowerName.endsWith('.zip') ||
    blob.type === 'application/zip' ||
    blob.type === 'application/x-zip-compressed';

  if (isZip) {
    const srcZip = await JSZip.loadAsync(await blob.arrayBuffer());
    const outZip = new JSZip();
    const entries = Object.entries(srcZip.files);
    for (const [entryName, entryObj] of entries) {
      if (entryObj.dir) continue;
      const buf = await entryObj.async('uint8array');
      if (entryName.toLowerCase().endsWith('.pdf') && isPdfMagicBytes(buf)) {
        const docxBlob = await convertPdfBytesToDocxBlob(buf);
        const docxBytes = new Uint8Array(await docxBlob.arrayBuffer());
        outZip.file(entryName.replace(/\.pdf$/i, '.docx'), docxBytes);
      } else {
        outZip.file(entryName, buf);
      }
    }
    const zipOutBlob = await outZip.generateAsync({ type: 'blob' });
    return {
      blob: zipOutBlob,
      fileName: suggestedFileName.endsWith('.zip')
        ? suggestedFileName
        : `${suggestedFileName}.zip`,
    };
  }

  const rawBytes = new Uint8Array(await blob.arrayBuffer());
  if (!isPdfMagicBytes(rawBytes)) {
    if (isDocxZipMagicBytes(rawBytes)) {
      const docxName = lowerName.endsWith('.docx')
        ? suggestedFileName
        : `${suggestedFileName.replace(/\.[a-z0-9]+$/i, '')}.docx`;
      return { blob, fileName: docxName };
    }
    return { blob, fileName: suggestedFileName };
  }

  // Single PDF -> Word (.docx)
  const docxBlob = await convertPdfBytesToDocxBlob(rawBytes);
  const outName = lowerName.endsWith('.pdf')
    ? suggestedFileName.replace(/\.pdf$/i, '.docx')
    : `${suggestedFileName}.docx`;
  return { blob: docxBlob, fileName: outName };
}

export async function renderPdfBytesToPreviewImages(
  pdfData: ArrayBuffer | Uint8Array
): Promise<string[]> {
  const bytes = pdfData instanceof Uint8Array ? pdfData : new Uint8Array(pdfData);
  const doc = await pdfjsLib.getDocument({ data: bytes }).promise;
  const pages: string[] = [];

  for (let pageNum = 1; pageNum <= doc.numPages; pageNum++) {
    const page = await doc.getPage(pageNum);
    const vp = page.getViewport({ scale: 1.75 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(vp.width);
    canvas.height = Math.round(vp.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp, canvas }).promise;
    pages.push(canvas.toDataURL('image/png'));
  }

  return pages;
}

