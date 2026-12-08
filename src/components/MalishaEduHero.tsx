import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { ArrowLeft, ArrowRight, RotateCcw, X } from 'lucide-react';

interface MalishaEduHeroProps {
  onPrevious?: () => void;
  onNext?: () => void;
  previousLabel?: string;
  nextLabel?: string;
  backdropMode?: boolean;
}

interface DrawPoint {
  x: number;
  y: number;
}

interface DrawStroke {
  color: string;
  width: number;
  alpha: number;
  points: DrawPoint[];
}

const WORDMARK_LETTERS = ['M', 'a', 'l', 'i', 's', 'h', 'a', 'E', 'd', 'u'] as const;

export function MalishaEduHero({
  onPrevious,
  onNext,
  previousLabel = 'Previous section',
  nextLabel = 'Next section',
  backdropMode = false,
}: MalishaEduHeroProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [penActive, setPenActive] = useState(false);
  const [inkMode, setInkMode] = useState<'black' | 'yellow'>('black');
  const [isDrawing, setIsDrawing] = useState(false);
  const [penPos, setPenPos] = useState<DrawPoint | null>(null);
  const [hasStrokes, setHasStrokes] = useState(false);

  const sectionRef = useRef<HTMLElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const strokesRef = useRef<DrawStroke[]>([]);
  const activeStrokeRef = useRef<DrawStroke | null>(null);

  const gradSuffix = backdropMode ? 'Backdrop' : 'Main';

  const drawStrokeOnCtx = useCallback((ctx: CanvasRenderingContext2D, stroke: DrawStroke) => {
    const pts = stroke.points;
    if (pts.length === 0) return;

    ctx.save();
    ctx.globalAlpha = stroke.alpha;
    ctx.strokeStyle = stroke.color;
    ctx.fillStyle = stroke.color;
    ctx.lineWidth = stroke.width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (pts.length === 1) {
      ctx.beginPath();
      ctx.arc(pts[0].x, pts[0].y, stroke.width / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }

    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length - 1; i += 1) {
      const midX = (pts[i].x + pts[i + 1].x) / 2;
      const midY = (pts[i].y + pts[i + 1].y) / 2;
      ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last.x, last.y);
    ctx.stroke();
    ctx.restore();
  }, []);

  const redrawAllStrokes = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.restore();

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    for (const stroke of strokesRef.current) {
      drawStrokeOnCtx(ctx, stroke);
    }
    if (activeStrokeRef.current) {
      drawStrokeOnCtx(ctx, activeStrokeRef.current);
    }
    ctx.restore();
  }, [drawStrokeOnCtx]);

  const clearCanvas = useCallback(() => {
    strokesRef.current = [];
    activeStrokeRef.current = null;
    setIsDrawing(false);
    setHasStrokes(false);
    const canvas = canvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.restore();
      }
    }
  }, []);

  // Size canvas cleanly to match container & redraw strokes on resize; wipe on unmount
  useEffect(() => {
    if (backdropMode) return;
    const sectionEl = sectionRef.current;
    const canvasEl = canvasRef.current;
    if (!sectionEl || !canvasEl) return;

    const syncSize = () => {
      const rect = sectionEl.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const nextW = Math.max(1, Math.round(rect.width * dpr));
      const nextH = Math.max(1, Math.round(rect.height * dpr));
      if (canvasEl.width !== nextW || canvasEl.height !== nextH) {
        canvasEl.width = nextW;
        canvasEl.height = nextH;
        redrawAllStrokes();
      }
    };

    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(sectionEl);

    return () => {
      ro.disconnect();
      strokesRef.current = [];
      activeStrokeRef.current = null;
    };
  }, [backdropMode, redrawAllStrokes]);

  // Press Escape to put the pen back
  useEffect(() => {
    if (backdropMode || !penActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPenActive(false);
        setIsDrawing(false);
        activeStrokeRef.current = null;
        setPenPos(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [backdropMode, penActive]);

  const getLocalPoint = (clientX: number, clientY: number): DrawPoint | null => {
    const rect = sectionRef.current?.getBoundingClientRect();
    if (!rect) return null;
    return {
      x: clientX - rect.left,
      y: clientY - rect.top,
    };
  };

  const handlePickUpPen = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (backdropMode) return;
    e.stopPropagation();
    const pt = getLocalPoint(e.clientX, e.clientY);
    if (pt) setPenPos(pt);
    setHoveredIdx(null);
    setPenActive(true);
  };

  const handleDockPen = (e: React.MouseEvent) => {
    e.stopPropagation();
    setPenActive(false);
    setIsDrawing(false);
    activeStrokeRef.current = null;
    setPenPos(null);
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!penActive || backdropMode) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const pt = getLocalPoint(e.clientX, e.clientY);
    if (!pt) return;

    e.currentTarget.setPointerCapture(e.pointerId);
    setPenPos(pt);
    setIsDrawing(true);

    const newStroke: DrawStroke =
      inkMode === 'yellow'
        ? { color: '#EFE94E', width: 16, alpha: 0.55, points: [pt] }
        : { color: '#141414', width: 4.5, alpha: 0.95, points: [pt] };

    activeStrokeRef.current = newStroke;
    setHasStrokes(true);
    redrawAllStrokes();
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!penActive || backdropMode) return;
    const pt = getLocalPoint(e.clientX, e.clientY);
    if (!pt) return;
    setPenPos(pt);

    if (!isDrawing || !activeStrokeRef.current) return;
    const pts = activeStrokeRef.current.points;
    const last = pts[pts.length - 1];
    if (last && Math.hypot(pt.x - last.x, pt.y - last.y) < 1.5) return;
    pts.push(pt);
    redrawAllStrokes();
  };

  const finishStroke = (e?: React.PointerEvent<HTMLCanvasElement>) => {
    if (e && e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (!isDrawing || !activeStrokeRef.current) return;
    strokesRef.current.push(activeStrokeRef.current);
    activeStrokeRef.current = null;
    setIsDrawing(false);
    redrawAllStrokes();
  };

  return (
    <section
      ref={sectionRef}
      aria-label={backdropMode ? undefined : 'MalishaEdu Admissions Dashboard Hero'}
      aria-hidden={backdropMode ? true : undefined}
      onPointerLeave={
        !backdropMode && penActive
          ? () => {
              if (!isDrawing) setPenPos(null);
            }
          : undefined
      }
      className={`relative flex min-h-[calc(100vh-5.5rem)] w-full flex-col items-center justify-center overflow-hidden rounded-2xl border border-[#0B1F3A]/15 bg-[#FF8EB4] px-4 py-14 text-[#141414] shadow-sm select-none sm:px-8 md:min-h-[calc(100vh-3rem)] lg:py-20 dark:border-white/15 dark:bg-[#EC79A1] ${
        backdropMode ? 'pointer-events-none' : ''
      }`}
      style={{
        backgroundImage:
          'radial-gradient(circle at 50% 44%, rgba(255, 182, 208, 0.55) 0%, rgba(255, 142, 180, 0) 68%)',
      }}
    >
      <div
        className={
          backdropMode
            ? 'pointer-events-none relative flex w-full flex-1 flex-col items-center justify-center scale-[1.01] blur-[7px] opacity-90'
            : 'relative flex w-full flex-1 flex-col items-center justify-center'
        }
      >
      {/* Top-Left Tilted Sticky Note */}
      <motion.div
        aria-hidden="true"
        whileHover={backdropMode ? undefined : { rotate: -8, scale: 1.03 }}
        transition={{ type: 'spring', stiffness: 320, damping: 20 }}
        className={`${
          backdropMode ? 'pointer-events-none' : 'pointer-events-auto cursor-default'
        } absolute -left-8 -top-7 z-10 w-36 -rotate-12 drop-shadow-[10px_18px_20px_rgba(70,12,35,0.28)] sm:-left-6 sm:-top-6 sm:w-56 md:w-64 lg:w-72`}
      >
        <svg viewBox="0 0 240 230" className="h-auto w-full overflow-visible">
          <defs>
            <linearGradient id={`stickyNoteGrad${gradSuffix}`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#F5EE9D" />
              <stop offset="68%" stopColor="#ECE38B" />
              <stop offset="100%" stopColor="#DFD473" />
            </linearGradient>
            <linearGradient id={`stickyTopBand${gradSuffix}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="rgba(185,172,70,0.22)" />
              <stop offset="100%" stopColor="rgba(185,172,70,0)" />
            </linearGradient>
          </defs>
          <path
            d="M8,6 L230,4 C233,55 234,148 228,220 C168,223 72,224 10,222 C6,158 5,64 8,6 Z"
            fill={`url(#stickyNoteGrad${gradSuffix})`}
          />
          <rect x="7" y="5" width="223" height="28" fill={`url(#stickyTopBand${gradSuffix})`} />
          <path
            d="M228,220 C216,204 204,199 194,199 C205,212 206,221 228,220 Z"
            fill="rgba(140,124,42,0.18)"
          />
        </svg>
      </motion.div>

      {/* Top-Right Tilted Yellow Highlighter Marker (Interactive Pick-up Pen) */}
      {(backdropMode || !penActive) && (
        <motion.button
          type="button"
          tabIndex={backdropMode ? -1 : 0}
          aria-hidden={backdropMode ? true : undefined}
          aria-label={backdropMode ? undefined : 'Pick up highlighter pen to draw on dashboard'}
          title={backdropMode ? undefined : 'Click to hold pen and write or draw on Dashboard'}
          onPointerDown={backdropMode ? undefined : handlePickUpPen}
          whileHover={backdropMode ? undefined : { rotate: 4, scale: 1.05, y: 4 }}
          transition={{ type: 'spring', stiffness: 300, damping: 20 }}
          className={`${
            backdropMode
              ? 'pointer-events-none'
              : 'pointer-events-auto cursor-grab active:cursor-grabbing'
          } absolute -right-10 -top-9 z-10 w-36 border-0 bg-transparent p-0 drop-shadow-[-10px_18px_18px_rgba(65,12,34,0.3)] focus:outline-none sm:-right-6 sm:-top-7 sm:w-56 md:w-64 lg:w-72`}
        >
          <svg viewBox="0 0 240 260" className="h-auto w-full overflow-visible">
            <defs>
              <linearGradient id={`markerBody${gradSuffix}`} x1="0" y1="0" x2="1" y2="0.45">
                <stop offset="0%" stopColor="#F5EE6A" />
                <stop offset="28%" stopColor="#FAF68C" />
                <stop offset="68%" stopColor="#E6DE4E" />
                <stop offset="100%" stopColor="#C8BF34" />
              </linearGradient>
              <linearGradient id={`markerGrip${gradSuffix}`} x1="0" y1="0" x2="1" y2="0.45">
                <stop offset="0%" stopColor="#1E2024" />
                <stop offset="35%" stopColor="#32353D" />
                <stop offset="100%" stopColor="#09090B" />
              </linearGradient>
            </defs>
            <g transform="rotate(28 150 95)">
              {/* Barrel */}
              <rect x="108" y="-32" width="74" height="175" rx="10" fill={`url(#markerBody${gradSuffix})`} />
              <rect x="121" y="-30" width="12" height="170" rx="6" fill="rgba(255,255,255,0.45)" />
              {/* Collar */}
              <path d="M107,138 L183,138 L175,165 L115,165 Z" fill="#18181B" />
              {/* Grip Tip Housing */}
              <path d="M116,165 L174,165 L162,208 L128,208 Z" fill={`url(#markerGrip${gradSuffix})`} />
              <rect x="122" y="176" width="46" height="4" rx="2" fill="rgba(255,255,255,0.14)" />
              <rect x="125" y="187" width="40" height="4" rx="2" fill="rgba(255,255,255,0.12)" />
              {/* Chisel Yellow Nib */}
              <path d="M134,208 L156,208 L151,232 L134,225 Z" fill="#E3DB42" />
              <path d="M134,225 L151,232 L149,235 L134,228 Z" fill="#BFB629" />
            </g>
          </svg>
        </motion.button>
      )}

      {/* Main Centered Sticker Stage */}
      <div className="relative z-20 mx-auto flex w-full max-w-5xl flex-col items-center justify-center text-center">
        {/* Small Kicker */}
        <p className="text-[11px] font-bold uppercase tracking-[0.26em] text-[#1A1A1A] sm:text-xs">
          WE ARE
        </p>

        {/* Giant Arched White-on-Black Sticker Wordmark with Per-Letter Bubble Hover */}
        <div
          className="relative my-5 flex w-full items-center justify-center sm:my-7"
          onMouseLeave={backdropMode ? undefined : () => setHoveredIdx(null)}
          role={backdropMode ? undefined : 'heading'}
          aria-level={backdropMode ? undefined : 1}
          aria-label={backdropMode ? undefined : 'MalishaEdu'}
        >
          <div className="inline-flex flex-nowrap items-center justify-center px-2 py-4 sm:py-6">
            {WORDMARK_LETTERS.map((char, idx) => {
              const center = (WORDMARK_LETTERS.length - 1) / 2;
              const norm = (idx - center) / center;
              const archY = Math.round(norm * norm * 22);
              const baseRotate = norm * 6;

              const activeHovered = backdropMode ? null : hoveredIdx;
              const dist = activeHovered === null ? 99 : Math.abs(activeHovered - idx);
              const isHovered = dist === 0;
              const isNear = dist === 1;
              const isMid = dist === 2;

              const targetScale = isHovered ? 1.38 : isNear ? 1.14 : isMid ? 1.04 : 1;
              const targetY = isHovered
                ? archY - 18
                : isNear
                ? archY - 6
                : archY;
              const targetX =
                activeHovered !== null && dist > 0 && dist <= 2
                  ? (idx > activeHovered ? 1 : -1) * (isNear ? 9 : 3)
                  : 0;
              const targetRotate = isHovered ? (idx % 2 === 0 ? -3 : 3) : baseRotate;

              const isNarrow = char === 'l' || char === 'i';
              const boxWidthClass = isNarrow
                ? 'w-[26px] sm:w-[44px] md:w-[54px] lg:w-[64px]'
                : char === 'M'
                ? 'w-[48px] sm:w-[82px] md:w-[104px] lg:w-[122px]'
                : 'w-[35px] sm:w-[62px] md:w-[78px] lg:w-[92px]';

              return (
                <motion.span
                  key={`${char}-${idx}`}
                  tabIndex={backdropMode ? -1 : 0}
                  role="presentation"
                  onMouseEnter={backdropMode ? undefined : () => setHoveredIdx(idx)}
                  onPointerEnter={backdropMode ? undefined : () => setHoveredIdx(idx)}
                  onFocus={backdropMode ? undefined : () => setHoveredIdx(idx)}
                  onBlur={backdropMode ? undefined : () => setHoveredIdx(null)}
                  animate={{
                    scale: targetScale,
                    y: targetY,
                    x: targetX,
                    rotate: targetRotate,
                  }}
                  transition={{
                    type: 'spring',
                    stiffness: 440,
                    damping: 14,
                    mass: 0.7,
                  }}
                  style={{
                    zIndex: isHovered ? 40 : isNear ? 25 : 10,
                    transformOrigin: 'center center',
                  }}
                  className={`relative -mx-[3px] inline-flex items-center justify-center sm:-mx-[5px] ${
                    backdropMode ? '' : 'cursor-pointer'
                  } ${boxWidthClass} focus:outline-none`}
                >
                  <svg
                    viewBox={isNarrow ? '0 0 82 135' : char === 'M' ? '0 0 132 135' : '0 0 108 135'}
                    className={`h-auto w-full overflow-visible transition-[filter] duration-150 ${
                      isHovered
                        ? 'drop-shadow-[0_18px_20px_rgba(24,4,14,0.42)]'
                        : 'drop-shadow-[0_8px_10px_rgba(24,4,14,0.22)]'
                    }`}
                  >
                    {/* Chunky 3D Black Extrusion Shadow */}
                    <text
                      x="52%"
                      y="78%"
                      textAnchor="middle"
                      className="font-sticker-display"
                      fontSize="94"
                      fill="#09090B"
                      stroke="#09090B"
                      strokeWidth="30"
                      strokeLinejoin="round"
                      strokeLinecap="round"
                      style={{ paintOrder: 'stroke fill' }}
                      transform="translate(3, 8)"
                    >
                      {char}
                    </text>

                    {/* White Sticker Face + Thick Black Outline */}
                    <text
                      x="50%"
                      y="76%"
                      textAnchor="middle"
                      className="font-sticker-display"
                      fontSize="94"
                      fill="#FFFFFF"
                      stroke="#09090B"
                      strokeWidth="28"
                      strokeLinejoin="round"
                      strokeLinecap="round"
                      style={{ paintOrder: 'stroke fill' }}
                    >
                      {char}
                    </text>
                  </svg>
                </motion.span>
              );
            })}
          </div>
        </div>

        {/* Bottom Tagline with Highlighter Marker Accent */}
        <p className="mt-2 max-w-xl text-balance text-xs font-semibold uppercase leading-relaxed tracking-[0.06em] text-[#1A1A1A] sm:text-sm">
          INTERNATIONAL ADMISSIONS PLATFORM THAT{' '}
          <span className="inline-block bg-[#EFE94E] px-1.5 py-0.5 font-bold text-[#111111]">
            MOVES APPLICATIONS FASTER,
          </span>
          <br />
          NOT PAPERWORK.
        </p>

        {/* Sidebar Section Stepper Buttons */}
        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            tabIndex={backdropMode ? -1 : undefined}
            onClick={backdropMode ? undefined : onPrevious}
            title={backdropMode ? undefined : `Go to ${previousLabel}`}
            aria-label={backdropMode ? undefined : `Previous (${previousLabel})`}
            className="inline-flex shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-lg border border-[#0B1F3A]/20 bg-white px-5 py-2.5 text-sm font-semibold text-[#0B1F3A] shadow-xs transition hover:-translate-y-0.5 hover:bg-[#FAF7F0] active:translate-y-0"
          >
            <ArrowLeft className="h-4 w-4 shrink-0" />
            Previous
          </button>
          <button
            type="button"
            tabIndex={backdropMode ? -1 : undefined}
            onClick={backdropMode ? undefined : onNext}
            title={backdropMode ? undefined : `Go to ${nextLabel}`}
            aria-label={backdropMode ? undefined : `Next (${nextLabel})`}
            className="inline-flex shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-lg bg-[#0B1F3A] px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:-translate-y-0.5 hover:bg-[#16345d] active:translate-y-0"
          >
            Next
            <ArrowRight className="h-4 w-4 shrink-0" />
          </button>
        </div>
      </div>
      </div>

      {/* Freehand Drawing Canvas Overlay (active only on Dashboard, wipes on unmount) */}
      {!backdropMode && (
        <canvas
          ref={canvasRef}
          onPointerDown={handleCanvasPointerDown}
          onPointerMove={handleCanvasPointerMove}
          onPointerUp={finishStroke}
          onPointerCancel={finishStroke}
          className={`absolute inset-0 z-30 h-full w-full ${
            penActive ? 'pointer-events-auto cursor-none touch-none' : 'pointer-events-none'
          }`}
        />
      )}

      {/* Compact Top-Right Pen Dock Controls (shown only while pen is held) */}
      {!backdropMode && penActive && (
        <div
          onPointerEnter={() => setPenPos(null)}
          className="absolute right-4 top-4 z-40 flex items-center gap-2 rounded-xl border-2 border-[#141414] bg-white px-2.5 py-1.5 shadow-[3px_3px_0_#141414]"
        >
          <button
            type="button"
            onClick={() => setInkMode('black')}
            title="Black Marker Ink"
            aria-label="Black Marker Ink"
            className={`h-5 w-5 cursor-pointer rounded-full border-2 border-[#141414] bg-[#141414] transition ${
              inkMode === 'black' ? 'scale-110 ring-2 ring-[#EFE94E]' : 'opacity-70 hover:opacity-100'
            }`}
          />
          <button
            type="button"
            onClick={() => setInkMode('yellow')}
            title="Yellow Highlighter Ink"
            aria-label="Yellow Highlighter Ink"
            className={`h-5 w-5 cursor-pointer rounded-full border-2 border-[#141414] bg-[#EFE94E] transition ${
              inkMode === 'yellow' ? 'scale-110 ring-2 ring-[#141414]' : 'opacity-75 hover:opacity-100'
            }`}
          />
          {hasStrokes && (
            <button
              type="button"
              onClick={clearCanvas}
              title="Clear drawing"
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[#141414]/25 bg-white px-2 py-1 text-[11px] font-bold text-[#141414] transition hover:bg-[#FEF9D7]"
            >
              <RotateCcw className="h-3 w-3" />
              Clear
            </button>
          )}
          <button
            type="button"
            onClick={handleDockPen}
            title="Put pen back (Esc)"
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[#0B1F3A] px-2.5 py-1 text-[11px] font-bold text-white transition hover:bg-[#16345d]"
          >
            <X className="h-3 w-3" />
            Put Pen Back
          </button>
        </div>
      )}

      {/* Floating Held Highlighter Pen Following Pointer with Nib Aligned to Cursor */}
      {!backdropMode && penActive && penPos && (
        <div
          aria-hidden="true"
          style={{
            left: `${penPos.x}px`,
            top: `${penPos.y}px`,
            transform: `translate(-33%, -81.5%) ${isDrawing ? 'rotate(-5deg) scale(0.96)' : 'rotate(0deg) scale(1)'}`,
            transformOrigin: '33% 81.5%',
          }}
          className="pointer-events-none absolute z-50 w-40 drop-shadow-[-8px_14px_14px_rgba(35,8,20,0.34)] transition-transform duration-75"
        >
          <svg viewBox="0 0 240 260" className="h-auto w-full overflow-visible">
            <defs>
              <linearGradient id="markerBodyHeld" x1="0" y1="0" x2="1" y2="0.45">
                <stop offset="0%" stopColor="#F5EE6A" />
                <stop offset="28%" stopColor="#FAF68C" />
                <stop offset="68%" stopColor="#E6DE4E" />
                <stop offset="100%" stopColor="#C8BF34" />
              </linearGradient>
              <linearGradient id="markerGripHeld" x1="0" y1="0" x2="1" y2="0.45">
                <stop offset="0%" stopColor="#1E2024" />
                <stop offset="35%" stopColor="#32353D" />
                <stop offset="100%" stopColor="#09090B" />
              </linearGradient>
            </defs>
            <g transform="rotate(28 150 95)">
              <rect x="108" y="-32" width="74" height="175" rx="10" fill="url(#markerBodyHeld)" />
              <rect x="121" y="-30" width="12" height="170" rx="6" fill="rgba(255,255,255,0.45)" />
              <path d="M107,138 L183,138 L175,165 L115,165 Z" fill="#18181B" />
              <path d="M116,165 L174,165 L162,208 L128,208 Z" fill="url(#markerGripHeld)" />
              <rect x="122" y="176" width="46" height="4" rx="2" fill="rgba(255,255,255,0.14)" />
              <rect x="125" y="187" width="40" height="4" rx="2" fill="rgba(255,255,255,0.12)" />
              <path
                d="M134,208 L156,208 L151,232 L134,225 Z"
                fill={inkMode === 'black' ? '#1E2024' : '#E3DB42'}
              />
              <path
                d="M134,225 L151,232 L149,235 L134,228 Z"
                fill={inkMode === 'black' ? '#09090B' : '#BFB629'}
              />
            </g>
          </svg>
        </div>
      )}

      {backdropMode && (
        <div className="pointer-events-none absolute inset-0 z-30 bg-white/35 backdrop-blur-[1.5px] dark:bg-[#170B12]/55" />
      )}
    </section>
  );
}
