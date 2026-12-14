import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';

function isJpegBuffer(buf: Buffer): boolean {
  return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
}

function isPngBuffer(buf: Buffer): boolean {
  return (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  );
}

function downsampleRgba(
  src: Uint8Array | Buffer,
  srcW: number,
  srcH: number,
  maxDim: number
): { width: number; height: number; data: Buffer } {
  if (srcW <= maxDim && srcH <= maxDim) {
    return { width: srcW, height: srcH, data: Buffer.from(src) };
  }
  const scale = Math.min(maxDim / srcW, maxDim / srcH);
  const dstW = Math.max(1, Math.round(srcW * scale));
  const dstH = Math.max(1, Math.round(srcH * scale));
  const out = Buffer.alloc(dstW * dstH * 4);

  for (let y = 0; y < dstH; y += 1) {
    const srcY0 = Math.floor((y * srcH) / dstH);
    const srcY1 = Math.min(srcH, Math.max(srcY0 + 1, Math.floor(((y + 1) * srcH) / dstH)));
    for (let x = 0; x < dstW; x += 1) {
      const srcX0 = Math.floor((x * srcW) / dstW);
      const srcX1 = Math.min(srcW, Math.max(srcX0 + 1, Math.floor(((x + 1) * srcW) / dstW)));

      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let count = 0;

      for (let sy = srcY0; sy < srcY1; sy += 1) {
        const rowOffset = sy * srcW;
        for (let sx = srcX0; sx < srcX1; sx += 1) {
          const idx = (rowOffset + sx) * 4;
          const a = src[idx + 3] / 255;
          // Composite onto crisp white background
          rSum += src[idx] * a + 255 * (1 - a);
          gSum += src[idx + 1] * a + 255 * (1 - a);
          bSum += src[idx + 2] * a + 255 * (1 - a);
          count += 1;
        }
      }

      const dstIdx = (y * dstW + x) * 4;
      out[dstIdx] = Math.round(rSum / Math.max(1, count));
      out[dstIdx + 1] = Math.round(gSum / Math.max(1, count));
      out[dstIdx + 2] = Math.round(bSum / Math.max(1, count));
      out[dstIdx + 3] = 255;
    }
  }

  return { width: dstW, height: dstH, data: out };
}

export async function generateCachedThumbnail(
  storageKey: string,
  originalBuffer: Buffer,
  fallbackMime: string,
  maxDim = 160
): Promise<{ buffer: Buffer; mimeType: string }> {
  // Small images (< 22 KB) already load instantaneously
  if (originalBuffer.byteLength <= 22 * 1024) {
    return { buffer: originalBuffer, mimeType: fallbackMime };
  }

  const thumbDir = path.resolve(
    process.cwd(),
    process.env.LOCAL_STORAGE_DIR || '.crm-storage',
    'thumbs'
  );
  const hash = crypto
    .createHash('sha1')
    .update(`${storageKey}:${originalBuffer.byteLength}:${maxDim}`)
    .digest('hex');
  const cachePath = path.join(thumbDir, `${hash}.jpg`);

  try {
    const cached = await fs.readFile(cachePath);
    if (cached.byteLength > 0) {
      return { buffer: cached, mimeType: 'image/jpeg' };
    }
  } catch {
    // Cache miss
  }

  try {
    let width = 0;
    let height = 0;
    let rgba: Uint8Array | Buffer | null = null;

    if (isJpegBuffer(originalBuffer)) {
      const decoded = jpeg.decode(originalBuffer, {
        useTArray: true,
        formatAsRGBA: true,
        maxResolutionInMP: 45,
        maxMemoryUsageInMB: 128,
      });
      width = decoded.width;
      height = decoded.height;
      rgba = decoded.data;
    } else if (isPngBuffer(originalBuffer)) {
      const parsed = PNG.sync.read(originalBuffer);
      width = parsed.width;
      height = parsed.height;
      rgba = parsed.data;
    }

    if (!rgba || width <= 0 || height <= 0) {
      return { buffer: originalBuffer, mimeType: fallbackMime };
    }

    const resized = downsampleRgba(rgba, width, height, maxDim);
    const encoded = jpeg.encode(
      {
        width: resized.width,
        height: resized.height,
        data: resized.data,
      },
      78
    );

    const outBuf = Buffer.from(encoded.data);
    void fs
      .mkdir(thumbDir, { recursive: true })
      .then(() => fs.writeFile(cachePath, outBuf))
      .catch(() => {});

    return { buffer: outBuf, mimeType: 'image/jpeg' };
  } catch {
    return { buffer: originalBuffer, mimeType: fallbackMime };
  }
}
