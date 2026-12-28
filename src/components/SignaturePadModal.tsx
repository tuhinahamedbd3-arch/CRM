import React, { useEffect, useRef, useState } from 'react';
import { Check, Eraser, PenTool, RotateCcw, Upload, X } from 'lucide-react';

interface Point {
  x: number;
  y: number;
  pressure: number;
}

interface Stroke {
  color: string;
  points: Point[];
}

interface SignaturePadModalProps {
  isOpen: boolean;
  title: string;
  subtitle: string;
  onClose: () => void;
  onSave: (dataUrl: string, fileName: string) => void;
}

export const SignaturePadModal: React.FC<SignaturePadModalProps> = ({
  isOpen,
  title,
  subtitle,
  onClose,
  onSave,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const strokesRef = useRef<Stroke[]>([]);
  const activeStrokeRef = useRef<Stroke | null>(null);
  const isDrawingRef = useRef(false);

  const [inkColor, setInkColor] = useState<'#111827' | '#1e3a8a'>('#111827');
  const [hasInk, setHasInk] = useState(false);

  const redrawAll = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, canvas.width / dpr, canvas.height / dpr);

    for (const stroke of strokesRef.current) {
      drawStroke(ctx, stroke);
    }
    if (activeStrokeRef.current) {
      drawStroke(ctx, activeStrokeRef.current);
    }
    setHasInk(strokesRef.current.length > 0);
  };

  const drawStroke = (ctx: CanvasRenderingContext2D, stroke: Stroke) => {
    const pts = stroke.points;
    if (pts.length === 0) return;

    ctx.strokeStyle = stroke.color;
    ctx.fillStyle = stroke.color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (pts.length === 1) {
      const r = Math.max(1.2, 1.8 * (pts[0].pressure || 0.6));
      ctx.beginPath();
      ctx.arc(pts[0].x, pts[0].y, r, 0, Math.PI * 2);
      ctx.fill();
      return;
    }

    for (let i = 1; i < pts.length; i++) {
      const p0 = pts[i - 1];
      const p1 = pts[i];
      const midX = (p0.x + p1.x) / 2;
      const midY = (p0.y + p1.y) / 2;
      const avgP = ((p0.pressure || 0.5) + (p1.pressure || 0.5)) / 2;
      ctx.lineWidth = Math.max(1.3, Math.min(4.2, 1.3 + avgP * 2.6));

      ctx.beginPath();
      if (i === 1) {
        ctx.moveTo(p0.x, p0.y);
      } else {
        const prev = pts[i - 2];
        ctx.moveTo((prev.x + p0.x) / 2, (prev.y + p0.y) / 2);
      }
      ctx.quadraticCurveTo(p0.x, p0.y, midX, midY);
      ctx.stroke();
    }

    const last = pts[pts.length - 1];
    const prev = pts[pts.length - 2];
    ctx.beginPath();
    ctx.moveTo((prev.x + last.x) / 2, (prev.y + last.y) / 2);
    ctx.lineTo(last.x, last.y);
    ctx.stroke();
  };

  useEffect(() => {
    if (!isOpen) return;
    strokesRef.current = [];
    activeStrokeRef.current = null;
    isDrawingRef.current = false;
    setHasInk(false);

    const raf = requestAnimationFrame(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      redrawAll();
    });
    return () => cancelAnimationFrame(raf);
  }, [isOpen]);

  if (!isOpen) return null;

  const getPointerPoint = (e: React.PointerEvent<HTMLCanvasElement>): Point => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const rawPressure = e.pointerType === 'pen' && e.pressure > 0 ? e.pressure : 0.55;
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      pressure: rawPressure,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    isDrawingRef.current = true;
    activeStrokeRef.current = {
      color: inkColor,
      points: [getPointerPoint(e)],
    };
    redrawAll();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || !activeStrokeRef.current) return;
    e.preventDefault();
    activeStrokeRef.current.points.push(getPointerPoint(e));
    redrawAll();
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || !activeStrokeRef.current) return;
    e.preventDefault();
    isDrawingRef.current = false;
    strokesRef.current.push(activeStrokeRef.current);
    activeStrokeRef.current = null;
    redrawAll();
  };

  const handleUndo = () => {
    strokesRef.current.pop();
    redrawAll();
  };

  const handleClear = () => {
    strokesRef.current = [];
    activeStrokeRef.current = null;
    redrawAll();
  };

  const handleUploadImage = (file: File | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      if (res) {
        onSave(res, file.name);
        onClose();
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSave = () => {
    const canvas = canvasRef.current;
    if (!canvas || strokesRef.current.length === 0) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { width, height } = canvas;
    const imgData = ctx.getImageData(0, 0, width, height);
    const data = imgData.data;

    let minX = width;
    let minY = height;
    let maxX = 0;
    let maxY = 0;
    let found = false;

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const alpha = data[(y * width + x) * 4 + 3];
        if (alpha > 12) {
          found = true;
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }

    if (!found) return;

    const pad = Math.round(12 * (window.devicePixelRatio || 1));
    const sx = Math.max(0, minX - pad);
    const sy = Math.max(0, minY - pad);
    const sw = Math.min(width - sx, maxX - minX + pad * 2);
    const sh = Math.min(height - sy, maxY - minY + pad * 2);

    const trimmed = document.createElement('canvas');
    trimmed.width = Math.max(1, sw);
    trimmed.height = Math.max(1, sh);
    const tCtx = trimmed.getContext('2d');
    if (!tCtx) return;
    tCtx.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);

    onSave(trimmed.toDataURL('image/png'), 'Signature Pad.png');
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
      <div className="neu-card w-full max-w-xl rounded-2xl border border-[#CBD5E1] bg-white p-5 shadow-2xl dark:border-white/15 dark:bg-[#1e1e26]">
        <div className="mb-3 flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#2563EB]/10 text-[#2563EB] dark:bg-[#FF8EB4]/15 dark:text-[#FF8EB4]">
              <PenTool className="h-4.5 w-4.5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#1E293B] dark:text-[#FFF0F6]">{title}</h3>
              <p className="text-[11px] text-[#475569] dark:text-[#E3AFC6]">{subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="neu-pill cursor-pointer rounded-lg p-1.5 text-[#475569] hover:text-[#1E293B] dark:text-[#E3AFC6]"
            aria-label="Close signature pad"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-semibold text-[#475569] dark:text-[#E3AFC6]">
              Ink:
            </span>
            <button
              type="button"
              onClick={() => setInkColor('#111827')}
              className={`h-6 w-6 cursor-pointer rounded-full border-2 bg-[#111827] transition ${
                inkColor === '#111827'
                  ? 'scale-110 border-[#2563EB] ring-2 ring-[#2563EB]/30'
                  : 'border-slate-300'
              }`}
              title="Black Ink"
            />
            <button
              type="button"
              onClick={() => setInkColor('#1e3a8a')}
              className={`h-6 w-6 cursor-pointer rounded-full border-2 bg-[#1e3a8a] transition ${
                inkColor === '#1e3a8a'
                  ? 'scale-110 border-[#2563EB] ring-2 ring-[#2563EB]/30'
                  : 'border-slate-300'
              }`}
              title="Dark Blue Ink"
            />
          </div>

          <div className="flex items-center gap-1.5">
            <label className="neu-pill inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold text-[#1E293B] hover:text-[#2563EB] dark:text-[#FFF0F6]">
              <Upload className="h-3 w-3" />
              <span>Upload Image</span>
              <input
                type="file"
                accept="image/png,image/jpeg"
                onChange={(e) => handleUploadImage(e.target.files?.[0] || null)}
                className="hidden"
              />
            </label>
            <button
              type="button"
              disabled={!hasInk}
              onClick={handleUndo}
              className="neu-pill inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold text-[#1E293B] hover:text-[#2563EB] disabled:opacity-40 dark:text-[#FFF0F6]"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Undo</span>
            </button>
            <button
              type="button"
              disabled={!hasInk}
              onClick={handleClear}
              className="neu-pill inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-40 dark:text-rose-300"
            >
              <Eraser className="h-3 w-3" />
              <span>Clear</span>
            </button>
          </div>
        </div>

        <div className="relative overflow-hidden rounded-xl border-2 border-dashed border-[#CBD5E1] bg-white dark:border-white/25">
          <canvas
            ref={canvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerEnd}
            onPointerCancel={handlePointerEnd}
            className="block h-48 w-full cursor-crosshair touch-none"
          />
          <div className="pointer-events-none absolute inset-x-8 bottom-8 border-b border-slate-300" />
          {!hasInk && (
            <p className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs font-medium text-slate-400">
              Sign here with your signature pad, stylus, touch, or mouse
            </p>
          )}
        </div>

        <div className="mt-4 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="neu-pill cursor-pointer rounded-xl px-4 py-2 text-xs font-semibold text-[#1E293B] dark:text-[#E3AFC6]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!hasInk}
            onClick={handleSave}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[#2563EB] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#1d4ed8] disabled:opacity-40 dark:bg-[#FF8EB4] dark:text-[#141414]"
          >
            <Check className="h-3.5 w-3.5" />
            <span>Use Signature</span>
          </button>
        </div>
      </div>
    </div>
  );
};
