import React, { useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';

interface FlyingBirdLoaderProps {
  label?: string;
  videoSrc?: string;
}

const DEFAULT_BIRD_VIDEO = '/assets/aistudio/Cute_Bird_Flapping_Animation__1__52c12ca4.mp4';

export function FlyingBirdLoader({
  label = 'Loading',
  videoSrc = DEFAULT_BIRD_VIDEO,
}: FlyingBirdLoaderProps) {
  const prefersReducedMotion = useReducedMotion();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [hasCanvasFrame, setHasCanvasFrame] = useState(false);

  useEffect(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return;

    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    let rafId = 0;
    let disposed = false;
    let firstFrameMarked = false;

    const tryPlay = () => {
      if (video.paused) {
        void video.play().catch(() => {
          // Autoplay muted retry ignored if blocked before interaction
        });
      }
    };

    tryPlay();

    const drawFrame = () => {
      if (disposed) return;

      if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
        if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
        }

        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

        try {
          const frame = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const data = frame.data;

          // Key out the pure-white backdrop cleanly with soft edge feathering
          for (let i = 0; i < data.length; i += 4) {
            const r = data[i];
            const g = data[i + 1];
            const b = data[i + 2];
            const max = r > g ? (r > b ? r : b) : g > b ? g : b;
            const min = r < g ? (r < b ? r : b) : g < b ? g : b;
            const chroma = max - min;
            const lum = (r + g + b) / 3;

            if (chroma < 28 && lum > 220) {
              if (lum >= 244) {
                data[i + 3] = 0;
              } else {
                const factor = (244 - lum) / 24;
                data[i + 3] = Math.round(data[i + 3] * factor);
              }
            }
          }

          ctx.putImageData(frame, 0, 0);
          if (!firstFrameMarked) {
            firstFrameMarked = true;
            setHasCanvasFrame(true);
          }
        } catch {
          // If pixel read fails, keep fallback visible
        }
      }

      rafId = window.requestAnimationFrame(drawFrame);
    };

    video.addEventListener('loadeddata', tryPlay);
    video.addEventListener('canplay', tryPlay);
    rafId = window.requestAnimationFrame(drawFrame);

    return () => {
      disposed = true;
      window.cancelAnimationFrame(rafId);
      video.removeEventListener('loadeddata', tryPlay);
      video.removeEventListener('canplay', tryPlay);
    };
  }, [videoSrc]);

  return (
    <div
      className="flex flex-col items-center justify-center py-2 select-none"
      role="status"
      aria-live="polite"
    >
      {/* Hidden offscreen source video so Chrome keeps decoding frames continuously */}
      <video
        ref={videoRef}
        src={videoSrc}
        autoPlay
        loop
        muted
        playsInline
        preload="auto"
        aria-hidden="true"
        className="pointer-events-none fixed -left-[9999px] h-[2px] w-[2px] opacity-[0.01]"
      />

      <div className="relative flex h-28 w-56 items-center justify-center overflow-visible">
        {/* Subtle trailing wind streaks behind the flying bird */}
        {!prefersReducedMotion && (
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center justify-center">
            {[
              { top: '34%', width: 32, delay: 0 },
              { top: '50%', width: 44, delay: 0.45 },
              { top: '64%', width: 26, delay: 0.9 },
            ].map((line, idx) => (
              <motion.span
                key={idx}
                style={{ top: line.top, width: line.width }}
                initial={{ x: -16, opacity: 0 }}
                animate={{ x: [-16, -68], opacity: [0, 0.55, 0] }}
                transition={{
                  duration: 1.35,
                  repeat: Infinity,
                  delay: line.delay,
                  ease: 'easeOut',
                }}
                className="absolute left-1/2 -ml-14 h-[2px] rounded-full bg-gradient-to-l from-[#38BDF8]/65 to-transparent dark:from-[#EFE94E]/60"
              />
            ))}
          </div>
        )}

        {/* Flying bird container with gentle airborne glide & banking */}
        <motion.div
          animate={
            prefersReducedMotion
              ? undefined
              : {
                  y: [0, -9, 2, -6, 0],
                  x: [-8, 10, 4, -10, -8],
                  rotate: [-2.5, 2, -1, 1.5, -2.5],
                }
          }
          transition={{
            duration: 2.8,
            repeat: Infinity,
            ease: 'easeInOut',
          }}
          className="relative flex h-24 w-24 items-center justify-center sm:h-28 sm:w-28"
        >
          <canvas
            ref={canvasRef}
            aria-label="Flying bird scanning animation"
            className={`h-full w-full object-contain drop-shadow-[0_6px_12px_rgba(15,23,42,0.14)] transition-opacity duration-150 ${
              hasCanvasFrame ? 'opacity-100' : 'opacity-0'
            }`}
          />

          {!hasCanvasFrame && (
            <video
              src={videoSrc}
              autoPlay
              loop
              muted
              playsInline
              aria-hidden="true"
              className="absolute inset-0 h-full w-full object-contain mix-blend-multiply dark:mix-blend-normal"
            />
          )}
        </motion.div>
      </div>

      {/* Loading text beneath the bird */}
      <div className="mt-0.5 flex items-baseline gap-0.5 text-sm font-bold tracking-[0.14em] text-[#1E293B] dark:text-[#FFF0F6]">
        <span>{label}</span>
        {!prefersReducedMotion ? (
          <span className="inline-flex w-4 justify-start" aria-hidden="true">
            {[0, 1, 2].map((dot) => (
              <motion.span
                key={dot}
                animate={{ opacity: [0.2, 1, 0.2] }}
                transition={{
                  duration: 1.2,
                  repeat: Infinity,
                  delay: dot * 0.2,
                  ease: 'easeInOut',
                }}
              >
                .
              </motion.span>
            ))}
          </span>
        ) : (
          <span aria-hidden="true">...</span>
        )}
      </div>
    </div>
  );
}
