import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  DEFAULT_HERO_FLAG_COUNTRIES,
  type HeroAnimationTheme,
} from '../types/crm';
import {
  drawCountryFlagBall,
  normalizeFlagCountryCode,
} from '../utils/flagBallRenderer';
import {
  createNeonGlobeProjection,
  drawNeonEarthGlobe,
  getCountryGeoNode,
  projectCountryOnGlobe,
} from '../utils/neonGlobeRenderer';
import {
  buildDragonSplineSamples,
  drawChineseDragonLayer,
  drawCleanPassThroughSpark,
  drawDragonPortalVortex,
  drawVolcanicAwakeningDragon,
  type DragonWaypoint3D,
} from '../utils/chineseDragonRenderer';

interface MalishaEduHeroProps {
  backdropMode?: boolean;
  active?: boolean;
  heroTheme?: HeroAnimationTheme;
  heroBloodDripEnabled?: boolean;
  heroClickRippleEnabled?: boolean;
  heroHighlightScrollEnabled?: boolean;
  heroFlagCountries?: string[];
}

interface Point2D {
  x: number;
  y: number;
}

export function MalishaEduHero({
  backdropMode = false,
  active = true,
  heroTheme = 'neon_globe',
  heroBloodDripEnabled = false,
  heroClickRippleEnabled = true,
  heroHighlightScrollEnabled = true,
  heroFlagCountries,
}: MalishaEduHeroProps) {
  const [isoHovered, setIsoHovered] = useState(false);

  const activeFlagCountries = useMemo(() => {
    const src =
      heroFlagCountries && heroFlagCountries.length > 0
        ? heroFlagCountries
        : DEFAULT_HERO_FLAG_COUNTRIES;
    const normalized = Array.from(
      new Set(src.map((c) => normalizeFlagCountryCode(c)).filter(Boolean))
    );
    return normalized.length > 0 ? normalized : DEFAULT_HERO_FLAG_COUNTRIES;
  }, [heroFlagCountries]);

  const flagCountriesKey = activeFlagCountries.join(',');

  const sectionRef = useRef<HTMLElement | null>(null);
  const sLetterRef = useRef<HTMLSpanElement | null>(null);
  const uLetterRef = useRef<HTMLSpanElement | null>(null);
  const dHoleRef = useRef<HTMLSpanElement | null>(null);
  const eTopRef = useRef<HTMLSpanElement | null>(null);
  const aLetterRef = useRef<HTMLSpanElement | null>(null);
  const liHoleRef = useRef<HTMLSpanElement | null>(null);
  const globeTargetRef = useRef<HTMLSpanElement | null>(null);
  const taglineRef = useRef<HTMLParagraphElement | null>(null);
  const dragonBackCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const waterCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const waterClickInjectRef = useRef<((x: number, y: number) => void) | null>(null);
  const activeRef = useRef(active);
  const resumeTickRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    activeRef.current = active;
    if (active && !backdropMode) {
      resumeTickRef.current?.();
    }
  }, [active, backdropMode]);

  const gradSuffix = backdropMode ? 'Backdrop' : 'Main';

  // Continuous 1-second water droplet dripping from 'S' & 3D oblique-angle ripple waves below
  useEffect(() => {
    if (backdropMode) return;
    if (
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }

    const sectionEl = sectionRef.current;
    const waterCanvas = waterCanvasRef.current;
    const dragonBackCanvas = dragonBackCanvasRef.current;
    if (!sectionEl || !waterCanvas) return;

    const ctx = waterCanvas.getContext('2d');
    const backCtx = dragonBackCanvas?.getContext('2d') || null;
    if (!ctx) return;

    const CELL = 3;
    const LUT_MAX_R = 960;
    const profileLut = new Float32Array(LUT_MAX_R);

    let secW = 1;
    let secH = 1;
    let dpr = 1;
    let poolTop = 300;
    let poolH = 200;
    let gridW = 100;
    let gridH = 60;

    let hBuf = new Float32Array(gridW * gridH);
    let offCanvas = document.createElement('canvas');
    offCanvas.width = gridW;
    offCanvas.height = gridH;
    let offCtx = offCanvas.getContext('2d');
    let imgData = offCtx ? offCtx.createImageData(gridW, gridH) : null;

    const rebuildGrid = () => {
      const rect = sectionEl.getBoundingClientRect();
      if (rect.width < 10 || rect.height < 10) return;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      secW = Math.max(1, rect.width);
      secH = Math.max(1, rect.height);

      const nextW = Math.max(1, Math.round(secW * dpr));
      const nextH = Math.max(1, Math.round(secH * dpr));
      if (waterCanvas.width !== nextW || waterCanvas.height !== nextH) {
        waterCanvas.width = nextW;
        waterCanvas.height = nextH;
      }
      if (
        dragonBackCanvas &&
        (dragonBackCanvas.width !== nextW || dragonBackCanvas.height !== nextH)
      ) {
        dragonBackCanvas.width = nextW;
        dragonBackCanvas.height = nextH;
      }

      const tagRect = taglineRef.current?.getBoundingClientRect();
      poolTop = tagRect
        ? Math.max(secH * 0.45, Math.min(secH * 0.72, tagRect.bottom - rect.top + 8))
        : secH * 0.57;
      poolH = Math.max(100, secH - poolTop);

      const nextGridW = Math.max(48, Math.ceil(secW / CELL));
      const nextGridH = Math.max(36, Math.ceil(poolH / CELL));
      if (nextGridW !== gridW || nextGridH !== gridH) {
        gridW = nextGridW;
        gridH = nextGridH;
        hBuf = new Float32Array(gridW * gridH);
        offCanvas = document.createElement('canvas');
        offCanvas.width = gridW;
        offCanvas.height = gridH;
        offCtx = offCanvas.getContext('2d');
        imgData = offCtx ? offCtx.createImageData(gridW, gridH) : null;
      }
    };

    interface WaveImpact {
      tMs: number;
      x?: number;
      y?: number;
      strength: number;
    }

    const nowInit = performance.now();
    const isBloodDripActive = heroTheme === 'blood_drop' && heroBloodDripEnabled;
    // Only seed expanding auto-ripples when an automatic drip/burst source is enabled
    const impacts: WaveImpact[] =
      heroTheme === 'blood_drop' && !isBloodDripActive
        ? []
        : [
            { tMs: nowInit - 650, strength: 0.95 },
            { tMs: nowInit - 1650, strength: 0.85 },
          ];
    const manualImpacts: WaveImpact[] = [];

    waterClickInjectRef.current = heroClickRippleEnabled
      ? (x: number, y: number) => {
          const rippleY =
            y >= poolTop ? y : poolTop + Math.min(Math.max(poolH * 0.40, 68), 155);
          manualImpacts.push({ tMs: performance.now(), x, y: rippleY, strength: 1.0 });
          if (manualImpacts.length > 5) manualImpacts.shift();
        }
      : null;

    rebuildGrid();
    const ro = new ResizeObserver(rebuildGrid);
    ro.observe(sectionEl);

    // Blood drop drips steadily every 3.4 seconds from the wounded 'S'; Flag Burst spawns every 1.45 seconds
    const CYCLE_MS = 3400;
    const SWELL_END = 0.83;
    const FALL_END = 0.97;

    const BALL_SPAWN_MS = 1450;
    const BALL_EMERGE_MS = 340;
    const BALL_FALL_MS = 820;
    const BALL_SUBMERGE_MS = 280;

    interface FlagBallState {
      id: number;
      country: string;
      spawnMs: number;
      driftPx: number;
      spinSpeed: number;
      spinOffset: number;
      radius: number;
      impactTriggered: boolean;
      impactMs: number;
      landX: number;
      landY: number;
    }

    interface GlobeBeamState {
      id: number;
      country: string;
      spawnMs: number;
      durationMs: number;
      arcBias: number;
      arrivedTriggered: boolean;
    }

    interface SPortalBurst {
      tMs: number;
      color: string;
    }

    interface DragonFlightState {
      id: number;
      spawnMs: number;
      durationMs: number;
    }

    const flagBalls: FlagBallState[] = [];
    const globeBeams: GlobeBeamState[] = [];
    const portalBursts: SPortalBurst[] = [];
    const dragonFlights: DragonFlightState[] = [];
    let nextBallId = 0;
    let nextBeamId = 0;
    let nextDragonId = 0;
    let lastSpawnMs = nowInit - 980;
    let lastBeamSpawnMs = nowInit - 340;

    let rafId = 0;
    let impactFiredForCycle = -1;
    let splashStartMs = -9999;
    let splashX = secW * 0.46;
    let splashY = poolTop + poolH * 0.40;
    // Start right before the first blood drop falls so the drip is immediate on load
    const t0 = nowInit - 2650;

    if (heroTheme === 'neon_globe') {
      // Stop click light burst: clicking anywhere on hero triggers Volcanic Dragon Awakening + U -> D -> E -> A -> L/I -> S flight!
      waterClickInjectRef.current = () => {
        const triggerNow = performance.now();
        dragonFlights.push({
          id: nextDragonId++,
          spawnMs: triggerNow,
          durationMs: 6850,
        });
        while (dragonFlights.length > 3) dragonFlights.shift();
      };
    }

    const evalWavePacket = (r: number, ageSec: number, strength: number): number => {
      if (ageSec < 0 || ageSec > 3.5) return 0;
      const front = ageSec * 148;
      const d = r - front;
      if (d > 46) return 0;

      // Smooth cosine onset at wavefront edge so outermost swell rises softly from flat pink
      const lead =
        d > -22 ? 0.5 - 0.5 * Math.cos((Math.PI * (46 - d)) / 68) : 1;
      const trail = d < 0 ? Math.exp(d / 135) : 1;
      const radialDecay = 1 / (1 + r * 0.0062);
      const timeDecay = Math.exp(-ageSec / 2.45);

      const wave =
        lead *
        trail *
        radialDecay *
        timeDecay *
        Math.cos((d * 2 * Math.PI) / 50);

      // Gentle central rebound meniscus right at impact
      const centerSwell =
        ageSec < 0.78
          ? Math.exp(-(r * r) / (2 * 23 * 23)) *
            Math.cos(ageSec * 15.0) *
            Math.exp(-ageSec * 4.0) *
            1.08
          : 0;

      return (wave + centerSwell) * strength;
    };

    const drawPureBloodDrop = (
      x: number,
      y: number,
      rx: number,
      ry: number,
      isPendant: boolean,
      originY: number,
      neckHalfW: number
    ) => {
      ctx.save();
      ctx.beginPath();
      if (isPendant) {
        const topY = originY - 1.5;
        const bellyY = y;
        ctx.moveTo(x - neckHalfW - 2.4, topY);
        ctx.bezierCurveTo(
          x - neckHalfW * 0.72,
          topY + (bellyY - topY) * 0.4,
          x - rx * 1.06,
          bellyY - ry * 0.56,
          x - rx,
          bellyY
        );
        ctx.bezierCurveTo(
          x - rx,
          bellyY + ry * 0.74,
          x - rx * 0.45,
          bellyY + ry,
          x,
          bellyY + ry
        );
        ctx.bezierCurveTo(
          x + rx * 0.45,
          bellyY + ry,
          x + rx,
          bellyY + ry * 0.74,
          x + rx,
          bellyY
        );
        ctx.bezierCurveTo(
          x + rx * 1.06,
          bellyY - ry * 0.56,
          x + neckHalfW * 0.72,
          topY + (bellyY - topY) * 0.4,
          x + neckHalfW + 2.4,
          topY
        );
        ctx.closePath();
      } else {
        ctx.moveTo(x, y - ry * 1.38);
        ctx.bezierCurveTo(
          x - rx * 0.4,
          y - ry * 0.58,
          x - rx * 1.06,
          y - ry * 0.12,
          x - rx,
          y + ry * 0.25
        );
        ctx.bezierCurveTo(
          x - rx,
          y + ry * 0.82,
          x - rx * 0.45,
          y + ry,
          x,
          y + ry
        );
        ctx.bezierCurveTo(
          x + rx * 0.45,
          y + ry,
          x + rx,
          y + ry * 0.82,
          x + rx,
          y + ry * 0.25
        );
        ctx.bezierCurveTo(
          x + rx * 1.06,
          y - ry * 0.12,
          x + rx * 0.4,
          y - ry * 0.58,
          x,
          y - ry * 1.38
        );
        ctx.closePath();
      }

      const grad = ctx.createRadialGradient(
        x - rx * 0.26,
        y - ry * 0.14,
        Math.max(0.5, rx * 0.12),
        x,
        y + ry * 0.18,
        Math.max(rx, ry) * 1.25
      );
      grad.addColorStop(0, 'rgba(248, 88, 96, 0.96)');
      grad.addColorStop(0.28, 'rgba(205, 16, 28, 0.98)');
      grad.addColorStop(0.72, 'rgba(136, 6, 16, 0.99)');
      grad.addColorStop(1, 'rgba(64, 2, 8, 1)');
      ctx.fillStyle = grad;
      ctx.fill();

      ctx.lineWidth = 0.8;
      ctx.strokeStyle = 'rgba(56, 2, 6, 0.85)';
      ctx.stroke();

      // Glossy specular catchlight on viscous wet blood
      ctx.beginPath();
      ctx.ellipse(
        x - rx * 0.34,
        y - ry * 0.16,
        Math.max(0.8, rx * 0.24),
        Math.max(1.0, ry * 0.28),
        -0.35,
        0,
        Math.PI * 2
      );
      ctx.fillStyle = 'rgba(255, 232, 234, 0.92)';
      ctx.fill();

      // Warm ruby internal subsurface glow at bottom belly
      ctx.beginPath();
      ctx.arc(
        x + rx * 0.08,
        y + ry * 0.54,
        Math.max(0.65, rx * 0.40),
        0.15 * Math.PI,
        0.85 * Math.PI
      );
      ctx.strokeStyle = 'rgba(255, 108, 114, 0.55)';
      ctx.lineWidth = Math.max(0.85, rx * 0.22);
      ctx.lineCap = 'round';
      ctx.stroke();

      ctx.restore();
    };

    const drawBloodPoolPuddle = (
      cx: number,
      cy: number,
      splashAgeMs: number
    ) => {
      const DISSOLVE_MS = 1100;
      if (splashAgeMs < 0 || splashAgeMs >= DISSOLVE_MS) return;

      const p = splashAgeMs / DISSOLVE_MS;
      const easeOut = 1 - Math.pow(1 - p, 2.2);
      const fade = Math.pow(1 - p, 1.85);
      const rx = 5.5 + easeOut * 28;
      const ry = 2.4 + easeOut * 10.5;

      ctx.save();
      // Soft diffusing crimson cloud dispersing into clear water before vanishing
      const wispGrad = ctx.createRadialGradient(cx, cy, rx * 0.12, cx, cy, rx);
      wispGrad.addColorStop(0, `rgba(185, 16, 28, ${(0.78 * fade).toFixed(3)})`);
      wispGrad.addColorStop(0.55, `rgba(210, 32, 44, ${(0.36 * fade).toFixed(3)})`);
      wispGrad.addColorStop(1, 'rgba(220, 38, 38, 0)');
      ctx.fillStyle = wispGrad;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();

      // Thin expanding crimson dye ring fading out as it mixes with the water
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx * 0.86, ry * 0.86, 0, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(165, 14, 24, ${(0.42 * fade).toFixed(3)})`;
      ctx.lineWidth = Math.max(0.6, 2.2 * (1 - p));
      ctx.stroke();
      ctx.restore();
    };

    const tick = (now: number) => {
      if (!activeRef.current || document.hidden) {
        rafId = 0;
        return;
      }
      const secRect = sectionEl.getBoundingClientRect();
      if (secRect.width < 10 || secRect.height < 10) {
        rafId = 0;
        return;
      }
      const sRect = sLetterRef.current?.getBoundingClientRect();
      const tagRect = taglineRef.current?.getBoundingClientRect();

      if (tagRect && secRect.height > 0) {
        const nextPoolTop = Math.max(
          secH * 0.45,
          Math.min(secH * 0.72, tagRect.bottom - secRect.top + 8)
        );
        if (Math.abs(nextPoolTop - poolTop) > 4) {
          poolTop = nextPoolTop;
          poolH = Math.max(100, secH - poolTop);
        }
      }

      const originX = sRect
        ? sRect.left - secRect.left +
          sRect.width * (heroTheme === 'neon_globe' ? 0.505 : 0.535)
        : secW * 0.46;
      const originY = sRect
        ? sRect.top - secRect.top +
          sRect.height *
            (heroTheme === 'neon_globe'
              ? 0.75
              : heroTheme === 'flag_balls'
              ? 0.72
              : 0.96)
        : secH * 0.46;

      if (heroTheme === 'neon_globe') {
        // Clear both back and front canvases
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, waterCanvas.width, waterCanvas.height);
        ctx.restore();
        if (backCtx && dragonBackCanvas) {
          backCtx.save();
          backCtx.setTransform(1, 0, 0, 1, 0, 0);
          backCtx.clearRect(0, 0, dragonBackCanvas.width, dragonBackCanvas.height);
          backCtx.restore();
        }

        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        const gRect = globeTargetRef.current?.getBoundingClientRect();
        const globeR = gRect
          ? Math.max(30, gRect.width * 0.48)
          : Math.max(36, Math.min(secW * 0.10, 68));
        const globeCx = gRect
          ? gRect.left - secRect.left + gRect.width * 0.5
          : originX + globeR * 3.1;
        const globeCy = gRect
          ? gRect.top - secRect.top + gRect.height * 0.5
          : originY - globeR * 2.1;
        const pulsePhase = (now - nowInit) / 1000;
        const rotLonDeg = -68 - pulsePhase * 7.5;
        const projection = createNeonGlobeProjection(globeCx, globeCy, globeR, rotLonDeg);
        const activeNodes = activeFlagCountries.map((rawCode, i) =>
          getCountryGeoNode(rawCode, i)
        );

        // 1. Real Natural Earth neon globe nestled cleanly above AEDU
        drawNeonEarthGlobe(ctx, globeCx, globeCy, globeR, projection, activeNodes, pulsePhase);

        // 2. Project active country markers onto rotating sphere
        const countryPosMap = new Map<
          string,
          { x: number; y: number; z: number; visible: boolean; color: string; code: string }
        >();
        const visibleCountryCodes: string[] = [];

        for (let i = 0; i < activeNodes.length; i += 1) {
          const node = activeNodes[i];
          const proj = projectCountryOnGlobe(node.lat, node.lon, projection, rotLonDeg);
          countryPosMap.set(node.code, {
            x: proj.x,
            y: proj.y,
            z: proj.z,
            visible: proj.visible,
            color: node.neonColor,
            code: node.code,
          });
          if (proj.visible) {
            visibleCountryCodes.push(node.code);
          }
        }

        // Spawn sequential neon beams from visible countries traveling into 'S'
        if (now - lastBeamSpawnMs >= 430) {
          lastBeamSpawnMs = now;
          const idx = nextBeamId++;
          const poolList = visibleCountryCodes.length > 0 ? visibleCountryCodes : activeFlagCountries;
          const country = poolList[idx % poolList.length];
          globeBeams.push({
            id: idx,
            country,
            spawnMs: now,
            durationMs: 1180,
            arcBias: ((idx % 5) - 2) * 12,
            arrivedTriggered: false,
          });
          while (globeBeams.length > 14) globeBeams.shift();
        }

        // Compute sweeping upper-left arc control points from globe countries down-left into 'S'
        const getBeamControls = (sx: number, sy: number, bias: number) => ({
          cp1x: sx - globeR * 0.58 + bias * 0.6,
          cp1y: sy - globeR * 0.72 - Math.abs(bias) * 0.35,
          cp2x: originX + (sx - originX) * 0.24 + bias * 0.35,
          cp2y: originY - globeR * 0.92 + bias * 0.3,
        });

        // Draw faint glowing neon conduit threads from visible country beacons toward 'S'
        for (const info of countryPosMap.values()) {
          if (info.z < 0.04) continue;
          const { cp1x, cp1y, cp2x, cp2y } = getBeamControls(info.x, info.y, 0);

          ctx.beginPath();
          ctx.moveTo(info.x, info.y);
          ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, originX, originY);
          ctx.strokeStyle = 'rgba(34, 211, 238, 0.14)';
          ctx.lineWidth = 0.85;
          ctx.stroke();
        }

        // Draw pulsing neon beacons & country codes on the visible hemisphere
        for (const info of countryPosMap.values()) {
          if (!info.visible) continue;
          const depthAlpha = Math.min(1, Math.max(0.28, (info.z + 0.1) * 1.1));
          const pulse = 0.5 + 0.5 * Math.sin(pulsePhase * 4.2 + info.x * 0.07);

          ctx.save();
          ctx.globalAlpha = depthAlpha;
          ctx.beginPath();
          ctx.arc(info.x, info.y, 3.6 + pulse * 3.0, 0, Math.PI * 2);
          ctx.strokeStyle = info.color;
          ctx.lineWidth = 0.95;
          ctx.stroke();

          ctx.shadowColor = info.color;
          ctx.shadowBlur = 8;
          ctx.beginPath();
          ctx.arc(info.x, info.y, 2.3, 0, Math.PI * 2);
          ctx.fillStyle = info.color;
          ctx.fill();

          ctx.beginPath();
          ctx.arc(info.x, info.y, 1.0, 0, Math.PI * 2);
          ctx.fillStyle = '#FFFFFF';
          ctx.fill();

          if (info.z > 0.32) {
            ctx.shadowBlur = 4;
            ctx.font = '700 7.5px ui-monospace, SFMono-Regular, Menlo, monospace';
            ctx.fillStyle = '#E0F2FE';
            ctx.fillText(info.code, info.x + 4.5, info.y + 2.5);
          }
          ctx.restore();
        }

        // Evaluate & draw glowing neon light beams streaking from countries into 'S'
        const cubicAt = (
          p0: number,
          c1: number,
          c2: number,
          p3: number,
          t: number
        ) => {
          const mt = 1 - t;
          return (
            mt * mt * mt * p0 +
            3 * mt * mt * t * c1 +
            3 * mt * t * t * c2 +
            t * t * t * p3
          );
        };

        for (let i = 0; i < globeBeams.length; i += 1) {
          const beam = globeBeams[i];
          const age = now - beam.spawnMs;
          const progress = age / beam.durationMs;
          if (progress < 0 || progress > 1.05) continue;

          const node =
            countryPosMap.get(normalizeFlagCountryCode(beam.country)) || {
              x: globeCx - globeR * 0.25,
              y: globeCy - globeR * 0.25,
              z: 0.5,
              visible: true,
              color: '#00F0FF',
              code: beam.country,
            };

          const startX = node.x;
          const startY = node.y;
          const { cp1x, cp1y, cp2x, cp2y } = getBeamControls(startX, startY, beam.arcBias);

          const uHead = Math.min(1, progress);
          const uTail = Math.max(0, progress - 0.34);

          if (!beam.arrivedTriggered && uHead >= 0.94) {
            beam.arrivedTriggered = true;
            portalBursts.push({ tMs: now, color: node.color });
            while (portalBursts.length > 8) portalBursts.shift();
          }

          if (uHead > uTail) {
            const STEPS = 14;
            const pts: Array<{ x: number; y: number }> = [];
            for (let s = 0; s <= STEPS; s += 1) {
              const tt = uTail + ((uHead - uTail) * s) / STEPS;
              pts.push({
                x: cubicAt(startX, cp1x, cp2x, originX, tt),
                y: cubicAt(startY, cp1y, cp2y, originY, tt),
              });
            }

            const tailPt = pts[0];
            const headPt = pts[pts.length - 1];
            const fadeOut = progress > 0.92 ? Math.max(0, 1 - (progress - 0.92) / 0.13) : 1;

            ctx.save();
            ctx.globalAlpha = fadeOut;
            const grad = ctx.createLinearGradient(tailPt.x, tailPt.y, headPt.x, headPt.y);
            grad.addColorStop(0, 'rgba(0, 240, 255, 0)');
            grad.addColorStop(0.55, node.color);
            grad.addColorStop(1, '#FFFFFF');

            ctx.shadowColor = node.color;
            ctx.shadowBlur = 12;
            ctx.beginPath();
            ctx.moveTo(pts[0].x, pts[0].y);
            for (let s = 1; s < pts.length; s += 1) {
              ctx.lineTo(pts[s].x, pts[s].y);
            }
            ctx.strokeStyle = grad;
            ctx.lineWidth = 2.4;
            ctx.lineCap = 'round';
            ctx.stroke();

            // Crisp bright laser core inside the streak
            ctx.shadowBlur = 5;
            ctx.beginPath();
            ctx.moveTo(pts[Math.max(0, pts.length - 5)].x, pts[Math.max(0, pts.length - 5)].y);
            for (let s = Math.max(1, pts.length - 4); s < pts.length; s += 1) {
              ctx.lineTo(pts[s].x, pts[s].y);
            }
            ctx.strokeStyle = '#FFFFFF';
            ctx.lineWidth = 1.2;
            ctx.stroke();

            // Leading neon photon spark entering 'S'
            if (uHead < 0.99) {
              ctx.beginPath();
              ctx.arc(headPt.x, headPt.y, 2.8, 0, Math.PI * 2);
              ctx.fillStyle = '#FFFFFF';
              ctx.fill();
            }
            ctx.restore();
          }
        }

        while (
          globeBeams.length > 0 &&
          now - globeBeams[0].spawnMs > globeBeams[0].durationMs + 140
        ) {
          globeBeams.shift();
        }

        // Subtle glowing absorption flare inside 'S' portal as each beam enters
        while (portalBursts.length > 0 && now - portalBursts[0].tMs > 460) {
          portalBursts.shift();
        }
        for (let b = 0; b < portalBursts.length; b += 1) {
          const pb = portalBursts[b];
          const bp = (now - pb.tMs) / 460;
          const bAlpha = Math.pow(1 - bp, 1.5);
          ctx.save();
          ctx.globalAlpha = bAlpha;
          ctx.shadowColor = pb.color;
          ctx.shadowBlur = 12;
          ctx.beginPath();
          ctx.arc(originX, originY, 3 + bp * 13, 0, Math.PI * 2);
          ctx.strokeStyle = pb.color;
          ctx.lineWidth = Math.max(0.6, 2.1 * (1 - bp));
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(originX, originY, 3.6 * (1 - bp * 0.6), 0, Math.PI * 2);
          ctx.fillStyle = '#E0F2FE';
          ctx.fill();
          ctx.restore();
        }

        // 3. Click-triggered Volcanic Dragon Awakening -> U wrap -> D hollow -> over E -> A wrap -> L-I pass -> into S
        while (
          dragonFlights.length > 0 &&
          now - dragonFlights[0].spawnMs > dragonFlights[0].durationMs
        ) {
          dragonFlights.shift();
        }

        if (dragonFlights.length > 0) {
          const uRect = uLetterRef.current?.getBoundingClientRect();
          const dRect = dHoleRef.current?.getBoundingClientRect();
          const eRect = eTopRef.current?.getBoundingClientRect();
          const aRect = aLetterRef.current?.getBoundingClientRect();
          const liRect = liHoleRef.current?.getBoundingClientRect();

          const ux = uRect ? uRect.left - secRect.left + uRect.width * 0.5 : globeCx + globeR * 0.85;
          const uy = uRect ? uRect.top - secRect.top + uRect.height * 0.5 : globeCy + globeR * 2.5;
          const uw = uRect ? uRect.width * 0.52 : globeR * 0.45;
          const uh = uRect ? uRect.height * 0.50 : globeR * 0.55;

          const dx = dRect ? dRect.left - secRect.left + dRect.width * 0.5 : ux - globeR * 0.85;
          const dy = dRect ? dRect.top - secRect.top + dRect.height * 0.5 : uy - globeR * 0.42;

          const ex = eRect ? eRect.left - secRect.left + eRect.width * 0.5 : dx - globeR * 0.9;
          const ey = eRect ? eRect.top - secRect.top + eRect.height * 0.5 : dy - globeR * 1.15;

          const ax = aRect ? aRect.left - secRect.left + aRect.width * 0.5 : ex - globeR * 0.85;
          const ay = aRect ? aRect.top - secRect.top + aRect.height * 0.5 : dy - globeR * 0.85;
          const aw = aRect ? aRect.width * 0.50 : globeR * 0.42;
          const ah = aRect ? aRect.height * 0.48 : globeR * 0.50;

          const hx = liRect ? liRect.left - secRect.left + liRect.width * 0.5 : originX + 18;
          const hy = liRect ? liRect.top - secRect.top + liRect.height * 0.5 : (ay + originY) * 0.55;

          const dragonScale = Math.max(0.58, Math.min(1.16, globeR / 56));
          const AWAKEN_MS = 2350;
          const BODY_LENGTH_S = 0.34;

          const waypoints: DragonWaypoint3D[] = [
            // Start seamlessly from emerged volcano head hover point inside globe
            { x: globeCx + globeR * 0.06, y: globeCy - globeR * 0.48, z: 1.0 },
            // Arc outward right toward 'U' and coil around 'U' ("u ke pechiye")
            { x: globeCx + globeR * 1.15, y: globeCy + globeR * 0.25, z: 1.0 },
            { x: ux + uw * 0.95, y: uy - uh * 0.42, z: -1.0 },
            { x: ux + uw * 0.62, y: uy + uh * 0.68, z: 1.0 },
            { x: ux - uw * 0.72, y: uy + uh * 0.55, z: 1.0 },
            // Slip behind 'D' and burst out front through 'D' hollow space ("d er maj kane kali jaiga diye ber hoye")
            { x: dx + uw * 0.65, y: dy + uh * 0.15, z: -1.0 },
            { x: dx + 2, y: dy + 1, z: -0.25 },
            { x: dx - 6, y: dy - uh * 0.42, z: 1.0 },
            // Soar over top of 'E' ("e er upor diye")
            { x: ex, y: ey, z: 1.0 },
            // Wrap around 'A' ("a ke pechiye")
            { x: ax + aw * 0.65, y: ay - ah * 0.52, z: -1.0 },
            { x: ax - aw * 0.42, y: ay + ah * 0.22, z: 1.0 },
            { x: ax - aw * 0.88, y: ay - ah * 0.32, z: -1.0 },
            // Pass cleanly between 'L' and 'I' ("l ebong i er maj kan diye") -> dive into 'S'
            { x: hx + 16, y: (ay + hy) * 0.54, z: -1.0 },
            { x: hx, y: hy, z: 0.45 },
            { x: hx - 18, y: (hy + originY) * 0.52, z: 1.0 },
            { x: originX + 9, y: originY - 22, z: 1.0 },
            { x: originX, y: originY, z: 0.4 },
          ];

          const splineSamples = buildDragonSplineSamples(waypoints, 240);

          let pierceS = 0.78;
          let bestDist = Infinity;
          for (let k = 0; k < splineSamples.length; k += 1) {
            const sp = splineSamples[k];
            const d = Math.hypot(sp.x - hx, sp.y - hy);
            if (d < bestDist) {
              bestDist = d;
              pierceS = sp.s;
            }
          }

          let maxSVortex = 0;
          let maxSparkStrength = 0;

          if (backCtx) {
            backCtx.save();
            backCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
          }

          for (let d = 0; d < dragonFlights.length; d += 1) {
            const df = dragonFlights[d];
            const age = now - df.spawnMs;
            if (age < AWAKEN_MS) {
              // Phase 1-3: Volcanic lava pressure -> Peek slightly -> Glance R/L -> Roar neon fire!
              const stageP = Math.max(0, Math.min(1, age / AWAKEN_MS));
              drawVolcanicAwakeningDragon(
                ctx,
                globeCx,
                globeCy,
                globeR,
                stageP,
                dragonScale,
                pulsePhase
              );
            } else {
              // Phase 4: Flight along U -> D hole -> over E -> wrap A -> L/I gap -> inside S
              const flightDur = Math.max(1000, df.durationMs - AWAKEN_MS);
              const p = Math.max(0, Math.min(1, (age - AWAKEN_MS) / flightDur));
              const headS = p * (1 + BODY_LENGTH_S);
              const tailS = headS - BODY_LENGTH_S;

              if (tailS < 0.08) {
                const riftFade = tailS > 0 ? Math.max(0, 1 - tailS / 0.08) : 1;
                drawDragonPortalVortex(
                  ctx,
                  globeCx,
                  globeCy,
                  globeR * 0.42,
                  riftFade * 0.85,
                  pulsePhase
                );
              }

              if (backCtx) {
                drawChineseDragonLayer(
                  backCtx,
                  splineSamples,
                  headS,
                  BODY_LENGTH_S,
                  'back',
                  dragonScale,
                  pulsePhase
                );
              }

              drawChineseDragonLayer(
                ctx,
                splineSamples,
                headS,
                BODY_LENGTH_S,
                'front',
                dragonScale,
                pulsePhase
              );

              if (headS >= pierceS - 0.03 && tailS <= pierceS + 0.04) {
                const enter = Math.min(1, (headS - (pierceS - 0.03)) / 0.05);
                const close = Math.min(1, (pierceS + 0.04 - tailS) / 0.06);
                maxSparkStrength = Math.max(maxSparkStrength, Math.min(enter, close));
              }

              if (headS > 0.92) {
                const sEnter = headS < 1.0 ? (headS - 0.92) / 0.08 : 1;
                const sClose = headS > 1.24 ? Math.max(0, (1.36 - headS) / 0.12) : 1;
                maxSVortex = Math.max(maxSVortex, Math.min(sEnter, sClose));
              }
            }
          }

          if (backCtx) {
            backCtx.restore();
          }

          drawCleanPassThroughSpark(ctx, hx, hy, maxSparkStrength, dragonScale, pulsePhase);
          drawDragonPortalVortex(
            ctx,
            originX,
            originY,
            19 * dragonScale,
            maxSVortex,
            pulsePhase + 1.1
          );
        }

        ctx.restore();
        rafId = window.requestAnimationFrame(tick);
        return;
      }

      const targetImpactX = originX;
      const targetImpactY = poolTop + Math.min(Math.max(poolH * 0.40, 68), 155);

      const elapsed = now - t0;
      const cycleIdx = Math.floor(elapsed / CYCLE_MS);
      const cyclePos = (elapsed % CYCLE_MS) / CYCLE_MS;

      if (heroTheme === 'blood_drop') {
        // Trigger crimson auto-ripple only when Blood Drip Effect is enabled in Control Panel
        if (isBloodDripActive && cyclePos >= FALL_END && impactFiredForCycle !== cycleIdx) {
          impactFiredForCycle = cycleIdx;
          splashX = targetImpactX;
          splashY = targetImpactY;
          splashStartMs = now;
          impacts.push({ tMs: now, strength: 1.0 });
          while (impacts.length > 4) impacts.shift();
        }
      } else {
        // Spawn country flag balls bursting continuously through the torn paper inside 'S'
        if (now - lastSpawnMs >= BALL_SPAWN_MS) {
          lastSpawnMs = now;
          const idx = nextBallId++;
          const country = activeFlagCountries[idx % activeFlagCountries.length];
          const driftSequence = [0, -11, 10, -6, 13, -14, 7, -9];
          const driftPx = driftSequence[idx % driftSequence.length] * (secW < 520 ? 0.65 : 1);
          const radius = secW < 520 ? 7.6 : 9.4;
          flagBalls.push({
            id: idx,
            country,
            spawnMs: now,
            driftPx,
            spinSpeed: (idx % 2 === 0 ? 1 : -1) * (2.2 + (idx % 3) * 0.45),
            spinOffset: (idx * 0.85) % (Math.PI * 2),
            radius,
            impactTriggered: false,
            impactMs: 0,
            landX: originX + driftPx,
            landY: targetImpactY + ((idx % 3) - 1) * 6,
          });
          while (flagBalls.length > 6) flagBalls.shift();
        }

        for (let i = 0; i < flagBalls.length; i += 1) {
          const b = flagBalls[i];
          const ageMs = now - b.spawnMs;
          if (!b.impactTriggered && ageMs >= BALL_EMERGE_MS + BALL_FALL_MS) {
            b.impactTriggered = true;
            b.impactMs = now;
            b.landX = originX + b.driftPx;
            b.landY = targetImpactY + ((b.id % 3) - 1) * 6;
            manualImpacts.push({
              tMs: now,
              x: b.landX,
              y: b.landY,
              strength: 0.92,
            });
            while (manualImpacts.length > 5) manualImpacts.shift();
          }
        }
        while (
          flagBalls.length > 0 &&
          now - flagBalls[0].spawnMs > BALL_EMERGE_MS + BALL_FALL_MS + BALL_SUBMERGE_MS + 120
        ) {
          flagBalls.shift();
        }
      }

      // Prune expired manual clicks
      while (manualImpacts.length > 0 && now - manualImpacts[0].tMs > 3500) {
        manualImpacts.shift();
      }

      // Build 1D wave profile lookup table once per frame (super fast, zero grid noise)
      const activeAges: Array<{ age: number; strength: number }> = [];
      for (let i = 0; i < impacts.length; i += 1) {
        const age = (now - impacts[i].tMs) / 1000;
        if (age >= 0 && age <= 3.5) {
          activeAges.push({ age, strength: impacts[i].strength });
        }
      }

      for (let r = 0; r < LUT_MAX_R; r += 1) {
        let hSum = 0;
        for (let k = 0; k < activeAges.length; k += 1) {
          hSum += evalWavePacket(r, activeAges[k].age, activeAges[k].strength);
        }
        profileLut[r] = hSum;
      }

      // Pass 1: Evaluate oblique 3D perspective heightfield across the lower pink region
      const perspRefSpan = Math.max(130, poolH);
      const hasManual = manualImpacts.length > 0;

      for (let gy = 0; gy < gridH; gy += 1) {
        const py = poolTop + gy * CELL;
        const dyRaw = py - targetImpactY;
        // Elevated 3/4 oblique perspective (~25-30 deg camera angle matching reference)
        const depth = Math.max(0.56, Math.min(1.42, 1 + (dyRaw / perspRefSpan) * 0.26));
        const dyScaled = dyRaw / (0.41 * depth);
        const dySq = dyScaled * dyScaled;
        const row = gy * gridW;

        for (let gx = 0; gx < gridW; gx += 1) {
          const px = gx * CELL;
          const dxScaled = (px - targetImpactX) / depth;
          const r = Math.sqrt(dxScaled * dxScaled + dySq);

          let h = 0;
          if (r < LUT_MAX_R - 2) {
            const rInt = r | 0;
            const frac = r - rInt;
            h = profileLut[rInt] * (1 - frac) + profileLut[rInt + 1] * frac;
          }

          if (hasManual) {
            for (let m = 0; m < manualImpacts.length; m += 1) {
              const mp = manualImpacts[m];
              const mAge = (now - mp.tMs) / 1000;
              const mDyRaw = py - (mp.y ?? targetImpactY);
              const mDepth = Math.max(0.56, Math.min(1.42, 1 + (mDyRaw / perspRefSpan) * 0.26));
              const mDx = (px - (mp.x ?? targetImpactX)) / mDepth;
              const mDy = mDyRaw / (0.41 * mDepth);
              const mr = Math.sqrt(mDx * mDx + mDy * mDy);
              h += evalWavePacket(mr, mAge, mp.strength);
            }
          }

          hBuf[row + gx] = h * Math.min(1.14, Math.max(0.68, depth));
        }
      }

      // Clear canvas
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, waterCanvas.width, waterCanvas.height);
      ctx.restore();

      // Pass 2: Clean clear/white water ripple shading (same crisp ripples as before)
      if (offCtx && imgData) {
        const data = imgData.data;
        const fadeTopRows = Math.max(8, Math.round(gridH * 0.14));
        const fadeBotRows = Math.max(8, Math.round(gridH * 0.12));
        const fadeSideCols = Math.max(8, Math.round(gridW * 0.10));

        for (let y = 0; y < gridH; y += 1) {
          const row = y * gridW;
          const topFade = y < fadeTopRows ? y / fadeTopRows : 1;
          const botFade =
            y > gridH - fadeBotRows ? (gridH - y) / fadeBotRows : 1;
          const vyFade = Math.min(topFade, botFade);

          for (let x = 0; x < gridW; x += 1) {
            const pIdx = (row + x) * 4;
            if (x <= 1 || x >= gridW - 2 || y <= 1 || y >= gridH - 2) {
              data[pIdx + 3] = 0;
              continue;
            }
            const idx = row + x;
            const dx = hBuf[idx + 1] - hBuf[idx - 1];
            const dy = hBuf[idx + gridW] - hBuf[idx - gridW];
            const slope = -(dx * 0.36 + dy * 0.93);
            const absSlope = Math.abs(slope);

            if (absSlope < 0.014) {
              data[pIdx + 3] = 0;
              continue;
            }

            const sideFade =
              x < fadeSideCols
                ? x / fadeSideCols
                : x > gridW - fadeSideCols
                ? (gridW - x) / fadeSideCols
                : 1;
            const mask = vyFade * sideFade;

            if (slope > 0) {
              data[pIdx] = 248;
              data[pIdx + 1] = 250;
              data[pIdx + 2] = 255;
              data[pIdx + 3] = Math.min(
                145,
                Math.round(Math.pow(absSlope, 0.8) * 120 * mask)
              );
            } else {
              data[pIdx] = 120;
              data[pIdx + 1] = 134;
              data[pIdx + 2] = 156;
              data[pIdx + 3] = Math.min(
                125,
                Math.round(Math.pow(absSlope, 0.8) * 115 * mask)
              );
            }
          }
        }

        offCtx.putImageData(imgData, 0, 0);

        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(offCanvas, 0, poolTop, secW, poolH);
        ctx.restore();
      }

      // Draw active foreground effect (Flag Burst spheres vs Pure Blood Drop)
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      if (heroTheme === 'blood_drop') {
        if (isBloodDripActive) {
          const splashAge = now - splashStartMs;
          drawBloodPoolPuddle(targetImpactX, targetImpactY, splashAge);

          if (cyclePos < SWELL_END) {
            const u = cyclePos / SWELL_END;
            const swell = Math.pow(u, 0.72);
            const sag = 1.8 + Math.pow(u, 3.0) * 16.5;
            const rx = 1.5 + swell * 4.5;
            const ry = 1.5 + swell * 5.6;
            const pinch = u > 0.86 ? (u - 0.86) / 0.14 : 0;
            const neckHalfW = Math.max(0.85, (4.1 - pinch * 3.2) * Math.min(1, u * 2.5));
            drawPureBloodDrop(
              originX,
              originY + sag,
              rx,
              ry,
              true,
              originY,
              neckHalfW
            );
          } else if (cyclePos < FALL_END) {
            const uFall = (cyclePos - SWELL_END) / (FALL_END - SWELL_END);
            if (uFall < 0.28) {
              const rFade = 1 - uFall / 0.28;
              drawPureBloodDrop(
                originX,
                originY + 2.2 * rFade,
                2.2 * rFade + 0.5,
                2.4 * rFade + 0.5,
                true,
                originY,
                1.2 * rFade
              );
            }

            const startFallY = originY + 17;
            const fallDist = Math.max(24, targetImpactY - startFallY);
            const dropY = startFallY + fallDist * (0.14 * uFall + 0.86 * uFall * uFall);
            const stretch = 1 + uFall * 0.26;
            drawPureBloodDrop(
              originX,
              dropY,
              4.9 / Math.sqrt(stretch),
              6.6 * stretch,
              false,
              originY,
              0
            );
          }

          if (splashAge >= 0 && splashAge < 230) {
            const sp = splashAge / 230;
            const arc = Math.sin(sp * Math.PI);
            const beadR = 2.6 * (1 - sp * 0.55);
            drawPureBloodDrop(
              splashX,
              splashY - arc * 11,
              beadR,
              beadR * 1.14,
              false,
              originY,
              0
            );
          }
        }
      } else {
        for (let i = 0; i < flagBalls.length; i += 1) {
          const b = flagBalls[i];
          const ageMs = now - b.spawnMs;
          if (ageMs < 0) continue;

          if (ageMs < BALL_EMERGE_MS) {
            // Bursting outward from inside the torn paper slit on 'S'
            const p = ageMs / BALL_EMERGE_MS;
            const popEase = 1 - Math.pow(1 - p, 2.4);
            const rCur = b.radius * (0.34 + 0.66 * popEase);
            const bx = originX + b.driftPx * 0.08 * popEase;
            const by = originY + 4 * popEase;
            const spin = b.spinOffset + (ageMs / 1000) * b.spinSpeed * 0.45;
            drawCountryFlagBall(ctx, bx, by, rCur, b.country, spin, Math.min(1, p * 1.8));
          } else if (ageMs < BALL_EMERGE_MS + BALL_FALL_MS) {
            // Gravity fall with gentle outward drift & rotation
            const uFall = (ageMs - BALL_EMERGE_MS) / BALL_FALL_MS;
            const startY = originY + 4;
            const fallDist = Math.max(30, b.landY - startY);
            const dropY = startY + fallDist * (0.15 * uFall + 0.85 * uFall * uFall);
            const dropX = originX + b.driftPx * (0.08 + 0.92 * Math.sin(uFall * Math.PI * 0.5));
            const spin = b.spinOffset + (ageMs / 1000) * b.spinSpeed;
            drawCountryFlagBall(ctx, dropX, dropY, b.radius, b.country, spin, 1);
          } else {
            // Clean splash ring + ball submerging smoothly into clear water surface
            const subAge = ageMs - (BALL_EMERGE_MS + BALL_FALL_MS);
            if (subAge <= BALL_SUBMERGE_MS) {
              const sp = subAge / BALL_SUBMERGE_MS;
              const fade = Math.pow(1 - sp, 1.55);

              // Submerging ball sinks gently beneath the water surface line
              ctx.save();
              ctx.beginPath();
              ctx.rect(0, 0, secW, b.landY + 3);
              ctx.clip();
              drawCountryFlagBall(
                ctx,
                b.landX,
                b.landY + sp * b.radius * 1.15,
                b.radius * (1 - sp * 0.16),
                b.country,
                b.spinOffset + (ageMs / 1000) * b.spinSpeed,
                fade * 0.9
              );
              ctx.restore();

              // Crisp clear-water splash crown & ring at impact point
              ctx.save();
              ctx.beginPath();
              ctx.ellipse(
                b.landX,
                b.landY,
                5 + sp * 19,
                2 + sp * 7,
                0,
                0,
                Math.PI * 2
              );
              ctx.strokeStyle = `rgba(148, 163, 184, ${(0.55 * fade).toFixed(3)})`;
              ctx.lineWidth = Math.max(0.7, 1.8 * (1 - sp));
              ctx.stroke();

              // Tiny white splash beads arching on initial hit
              if (sp < 0.72) {
                const beadP = sp / 0.72;
                const arcY = Math.sin(beadP * Math.PI) * 9.5;
                ctx.fillStyle = `rgba(226, 232, 240, ${(0.9 * (1 - beadP)).toFixed(3)})`;
                ctx.beginPath();
                ctx.arc(b.landX - 4 - beadP * 8, b.landY - arcY, 1.7 * (1 - beadP * 0.5), 0, Math.PI * 2);
                ctx.arc(b.landX + 4 + beadP * 8, b.landY - arcY, 1.7 * (1 - beadP * 0.5), 0, Math.PI * 2);
                ctx.fill();
              }
              ctx.restore();
            }
          }
        }
      }

      ctx.restore();

      rafId = window.requestAnimationFrame(tick);
    };

    const scheduleTick = () => {
      if (!activeRef.current || document.hidden) return;
      rebuildGrid();
      if (rafId === 0) {
        rafId = window.requestAnimationFrame(tick);
      }
    };
    resumeTickRef.current = scheduleTick;
    const onVisibility = () => {
      if (!document.hidden) scheduleTick();
    };
    document.addEventListener('visibilitychange', onVisibility);

    if (activeRef.current && !document.hidden) {
      rafId = window.requestAnimationFrame(tick);
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
      resumeTickRef.current = null;
      document.removeEventListener('visibilitychange', onVisibility);
      ro.disconnect();
      waterClickInjectRef.current = null;
    };
  }, [backdropMode, heroTheme, heroBloodDripEnabled, heroClickRippleEnabled, flagCountriesKey, activeFlagCountries]);

  const getLocalPoint = (clientX: number, clientY: number): Point2D | null => {
    const rect = sectionRef.current?.getBoundingClientRect();
    if (!rect) return null;
    return {
      x: clientX - rect.left,
      y: clientY - rect.top,
    };
  };

  return (
    <section
      ref={sectionRef}
      aria-label={backdropMode ? undefined : 'MalishaEdu Admissions Dashboard Hero'}
      aria-hidden={backdropMode ? true : undefined}
      onPointerDown={
        !backdropMode
          ? (e) => {
              const pt = getLocalPoint(e.clientX, e.clientY);
              if (pt) waterClickInjectRef.current?.(pt.x, pt.y);
            }
          : undefined
      }
      className={`relative flex min-h-[calc(100vh-5.5rem)] w-full flex-col items-center justify-center overflow-hidden rounded-2xl border border-slate-200/90 bg-white px-4 py-14 text-[#141414] shadow-sm select-none sm:px-8 md:min-h-[calc(100vh-3rem)] lg:py-20 dark:border-slate-200/30 dark:bg-white ${
        backdropMode
          ? 'pointer-events-none'
          : heroTheme === 'neon_globe' || heroClickRippleEnabled
          ? 'cursor-pointer'
          : ''
      }`}
    >
      <div
        className={
          backdropMode
            ? 'pointer-events-none relative flex w-full flex-1 flex-col items-center justify-center scale-[1.01] blur-[7px] opacity-90'
            : 'relative flex w-full flex-1 flex-col items-center justify-center'
        }
      >

      {/* Main Centered 3D Isometric MalishaEdu Typography Stage */}
      <div
        className={`relative z-20 mx-auto flex w-full max-w-5xl flex-col items-center justify-center text-center ${
          heroTheme === 'neon_globe' ? 'pb-4 sm:pb-8' : 'pb-16 sm:pb-24 md:pb-28'
        }`}
      >
        {/* Subtle Kicker */}
        <div className="inline-flex items-center gap-3 text-[11px] font-bold uppercase tracking-[0.28em] text-[#1A1A1A] sm:gap-4 sm:text-xs">
          <span className="h-[1.5px] w-7 bg-[#141414]/65 sm:w-11" aria-hidden="true" />
          <span className="h-1.5 w-1.5 rotate-45 border border-[#141414] bg-[#EFE94E]" aria-hidden="true" />
          <span>WE ARE</span>
          <span className="h-1.5 w-1.5 rotate-45 border border-[#141414] bg-[#EFE94E]" aria-hidden="true" />
          <span className="h-[1.5px] w-7 bg-[#141414]/65 sm:w-11" aria-hidden="true" />
        </div>

        {/* Architectural 3D Isometric Corner-Fold Design (MA / LI / SH + AEDU + Consultancy Floor Type) */}
        <motion.div
          role={backdropMode ? undefined : 'heading'}
          aria-level={backdropMode ? undefined : 1}
          aria-label={backdropMode ? undefined : 'MalishaEdu — Education Consultancy & Study Abroad'}
          onMouseEnter={backdropMode ? undefined : () => setIsoHovered(true)}
          onMouseLeave={backdropMode ? undefined : () => setIsoHovered(false)}
          animate={
            !backdropMode && isoHovered
              ? { y: -5, scale: 1.025 }
              : { y: 0, scale: 1 }
          }
          transition={{ type: 'spring', stiffness: 320, damping: 20 }}
          className={`relative my-1 w-[310px] sm:my-2 sm:w-[460px] md:w-[540px] lg:w-[610px] ${
            backdropMode ? '' : 'cursor-pointer'
          }`}
        >
          {/* Anchor aligned to bottom-left belly of 'S' */}
          <span
            ref={sLetterRef}
            aria-hidden="true"
            style={{ left: '16.5%', top: '48.0%', width: '10.5%', height: '19.8%' }}
            className="pointer-events-none absolute"
          />

          {/* Anchor covering 'U' of AEDU for serpent wrap */}
          <span
            ref={uLetterRef}
            aria-hidden="true"
            style={{ left: '65.5%', top: '61.2%', width: '10.8%', height: '19.0%' }}
            className="pointer-events-none absolute"
          />

          {/* Anchor inside hollow open triangle of 'D' */}
          <span
            ref={dHoleRef}
            aria-hidden="true"
            style={{ left: '59.8%', top: '61.8%', width: '3.5%', height: '5.5%' }}
            className="pointer-events-none absolute"
          />

          {/* Anchor just above the top edge of 'E' */}
          <span
            ref={eTopRef}
            aria-hidden="true"
            style={{ left: '49.8%', top: '41.5%', width: '4.5%', height: '6.0%' }}
            className="pointer-events-none absolute"
          />

          {/* Anchor covering 'A' of AEDU for dragon serpent coil */}
          <span
            ref={aLetterRef}
            aria-hidden="true"
            style={{ left: '37.2%', top: '43.5%', width: '11.2%', height: '19.0%' }}
            className="pointer-events-none absolute"
          />

          {/* Anchor centered cleanly between 'L' and 'I' */}
          <span
            ref={liHoleRef}
            aria-hidden="true"
            style={{ left: '23.0%', top: '37.2%', width: '3.4%', height: '5.6%' }}
            className="pointer-events-none absolute"
          />

          {/* Anchor nestled above 'AEDU' right of 'MA / LI / SH' for the Neon Globe */}
          <span
            ref={globeTargetRef}
            aria-hidden="true"
            style={{ left: '51.5%', top: '20.5%', width: '21.0%', height: '26.5%' }}
            className="pointer-events-none absolute"
          />

          <svg
            viewBox="0 0 600 475"
            className={`h-auto w-full overflow-visible transition-none ${
              !backdropMode && isoHovered
                ? 'drop-shadow-[0_18px_28px_rgba(15,23,42,0.18)]'
                : 'drop-shadow-[0_12px_20px_rgba(15,23,42,0.12)]'
            }`}
          >
            <defs>
              <clipPath id={`isoLeftWall${gradSuffix}`}>
                <rect x="0" y="0" width="228" height="475" />
              </clipPath>
              <clipPath id={`isoRightWall${gradSuffix}`}>
                <rect x="228" y="0" width="372" height="475" />
              </clipPath>
              <linearGradient id={`isoWhiteWall${gradSuffix}`} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#FFFFFF" />
                <stop offset="80%" stopColor="#FCFCFD" />
                <stop offset="100%" stopColor="#F3F5F8" />
              </linearGradient>
              <linearGradient id={`isoShadeFace${gradSuffix}`} x1="0" y1="0" x2="1" y2="0.4">
                <stop offset="0%" stopColor="#14161D" />
                <stop offset="45%" stopColor="#252936" />
                <stop offset="100%" stopColor="#3B4254" />
              </linearGradient>
              <linearGradient id={`isoFloorText${gradSuffix}`} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="rgba(15, 23, 42, 0.78)" />
                <stop offset="100%" stopColor="rgba(15, 23, 42, 0.50)" />
              </linearGradient>
              <radialGradient id={`isoSWoundStain${gradSuffix}`} cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="rgba(127, 10, 18, 0.85)" />
                <stop offset="45%" stopColor="rgba(185, 22, 32, 0.48)" />
                <stop offset="100%" stopColor="rgba(220, 38, 38, 0)" />
              </radialGradient>
              <radialGradient id={`isoSNeonCore${gradSuffix}`} cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="rgba(224, 242, 254, 0.95)" />
                <stop offset="32%" stopColor="rgba(0, 240, 255, 0.78)" />
                <stop offset="68%" stopColor="rgba(14, 165, 233, 0.34)" />
                <stop offset="100%" stopColor="rgba(6, 182, 212, 0)" />
              </radialGradient>
              <mask id={`isoSLetterMask${gradSuffix}`}>
                <g transform="matrix(0.894, -0.447, 0, 1, 228, 104)" className="font-isometric-display">
                  <text x="-142" y="168" textAnchor="start" fontSize="106" fill="#FFFFFF">
                    S
                  </text>
                </g>
              </mask>
            </defs>

            {/* Isometric Floor Subtext Lying Flat Under AEDU */}
            <g
              transform="matrix(0.894, 0.447, -0.894, 0.447, 228, 280)"
              fill={`url(#isoFloorText${gradSuffix})`}
              className="font-isometric-display"
            >
              <text x="2" y="34" fontSize="34" letterSpacing="1.2">
                EDUCATION
              </text>
              <text x="2" y="68" fontSize="34" letterSpacing="0.6">
                CONSULTANCY
              </text>
              <text x="2" y="102" fontSize="34" letterSpacing="0.5">
                &amp;STUDY ABROAD
              </text>
            </g>

            {/* Standing Shaded Right Wall: Folded 'A' Wing + 'AEDU' */}
            <g
              clipPath={`url(#isoRightWall${gradSuffix})`}
              className="font-isometric-display"
              fill={`url(#isoShadeFace${gradSuffix})`}
            >
              <g transform="matrix(0.894, 0.447, 0, 1, 228, 104)">
                <text x="0" y="0" textAnchor="middle" fontSize="106">
                  A
                </text>
                <text x="-2" y="168" textAnchor="start" fontSize="106" letterSpacing="-3">
                  AEDU
                </text>
              </g>
            </g>

            {/* Standing Bright White Left Wall: 'MA' (folded A) / 'LI' / 'SH' */}
            <g
              clipPath={`url(#isoLeftWall${gradSuffix})`}
              className="font-isometric-display"
              fill={`url(#isoWhiteWall${gradSuffix})`}
              stroke="#141414"
              strokeWidth="2.2"
              strokeLinejoin="round"
              paintOrder="stroke fill"
            >
              <g transform="matrix(0.894, -0.447, 0, 1, 228, 104)">
                <text x="-142" y="0" textAnchor="start" fontSize="106">
                  M
                </text>
                <text x="0" y="0" textAnchor="middle" fontSize="106">
                  A
                </text>
                <text x="-142" y="84" textAnchor="start" fontSize="106" letterSpacing="-2">
                  LI
                </text>
                <text x="-142" y="168" textAnchor="start" fontSize="106" letterSpacing="-3">
                  SH
                </text>
              </g>
            </g>

            {/* Active 'S' Surface Effect: Neon Energy Portal (Neon Globe) OR Torn Paper Burst OR Wounded Blood Gash */}
            {heroTheme === 'neon_globe' ? (
              <g mask={`url(#isoSLetterMask${gradSuffix})`} className="pointer-events-none">
                <g transform="matrix(0.894, -0.447, 0, 1, 228, 104)">
                  {/* Luminous cyan absorption glow inside 'S' where global beams enter */}
                  <circle cx="-109" cy="146" r="24" fill={`url(#isoSNeonCore${gradSuffix})`} />
                  {/* Dark precision portal receiver slot inside 'S' */}
                  <ellipse
                    cx="-109"
                    cy="146"
                    rx="11.5"
                    ry="7.5"
                    fill="#041126"
                    stroke="#00F0FF"
                    strokeWidth="1.7"
                  />
                  <ellipse
                    cx="-109"
                    cy="146"
                    rx="6.2"
                    ry="3.8"
                    fill="#38BDF8"
                    opacity="0.9"
                  />
                  <ellipse cx="-109" cy="146" rx="2.6" ry="1.6" fill="#FFFFFF" />
                  {/* Neon energy circuit channels radiating inside 'S' */}
                  <path
                    d="M-121,146 L-131,146 M-97,146 L-88,146 M-109,138 L-109,129 M-109,154 L-109,165"
                    stroke="#06B6D4"
                    strokeWidth="1.25"
                    strokeLinecap="round"
                    opacity="0.85"
                  />
                </g>
              </g>
            ) : heroTheme === 'blood_drop' ? (
              heroBloodDripEnabled ? (
                <g mask={`url(#isoSLetterMask${gradSuffix})`} className="pointer-events-none">
                  <g transform="matrix(0.894, -0.447, 0, 1, 228, 104)">
                    {/* Soft Crimson Bruise & Blood Seep Around the Gash */}
                    <circle cx="-109" cy="154" r="24" fill={`url(#isoSWoundStain${gradSuffix})`} />

                    {/* Fine Fracture Lines Radiating From Wound */}
                    <path
                      d="M-125,147 L-131,141 M-118,144 L-121,135 M-95,149 L-89,144 M-99,156 L-92,160"
                      stroke="#7F1D1D"
                      strokeWidth="1.25"
                      strokeLinecap="round"
                      fill="none"
                      opacity="0.82"
                    />

                    {/* Raw Jagged Wound Cut Across Bottom Belly of 'S' */}
                    <path
                      d="M-126,148 L-117,152 L-112,149 L-105,155 L-98,151 L-92,155 L-99,158 L-106,161 L-114,157 L-121,158 Z"
                      fill="#4A040A"
                      stroke="#B91C1C"
                      strokeWidth="1.8"
                      strokeLinejoin="round"
                    />

                    {/* Fresh Wet Blood Trickle Seeping Down to Drip Origin */}
                    <path
                      d="M-112,155 C-113,161 -110,166 -108.5,172 L-104.5,172 C-105,165 -103,160 -104,155 Z"
                      fill="#B91C1C"
                    />
                    <path
                      d="M-108,156 L-107,169"
                      stroke="#FCA5A5"
                      strokeWidth="0.95"
                      strokeLinecap="round"
                      opacity="0.72"
                    />
                  </g>
                </g>
              ) : null
            ) : (
              <g mask={`url(#isoSLetterMask${gradSuffix})`} className="pointer-events-none">
                <g transform="matrix(0.894, -0.447, 0, 1, 228, 104)">
                  {/* Radiating paper tear crease cracks on 'S' */}
                  <path
                    d="M-125,148 L-133,142 M-119,141 L-123,131 M-106,139 L-105,129 M-94,145 L-86,138 M-93,157 L-84,162 M-118,162 L-126,168"
                    stroke="#334155"
                    strokeWidth="1.3"
                    strokeLinecap="round"
                    fill="none"
                    opacity="0.75"
                  />
                  {/* Dark recessed paper tear cavity inside 'S' where flag balls burst out */}
                  <path
                    d="M-124,149 L-115,143 L-105,141 L-95,146 L-91,155 L-99,163 L-110,164 L-121,159 Z"
                    fill="#0F172A"
                    stroke="#1E293B"
                    strokeWidth="1.6"
                    strokeLinejoin="round"
                  />
                  {/* Curled & torn white paper edge flaps peeling outward around the opening */}
                  <path
                    d="M-124,149 L-115,143 L-119,136 Z"
                    fill="#F8FAFC"
                    stroke="#141414"
                    strokeWidth="1.2"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M-115,143 L-105,141 L-109,133 Z"
                    fill="#E2E8F0"
                    stroke="#141414"
                    strokeWidth="1.2"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M-105,141 L-95,146 L-95,137 Z"
                    fill="#F8FAFC"
                    stroke="#141414"
                    strokeWidth="1.2"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M-121,159 L-110,164 L-118,169 Z"
                    fill="#F1F5F9"
                    stroke="#141414"
                    strokeWidth="1.2"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M-110,164 L-99,163 L-102,171 Z"
                    fill="#E2E8F0"
                    stroke="#141414"
                    strokeWidth="1.2"
                    strokeLinejoin="round"
                  />
                </g>
              </g>
            )}
          </svg>
        </motion.div>

        {/* Bottom Tagline with Highlighter Marker Accent */}
        <p
          ref={taglineRef}
          className="mt-1 max-w-xl text-balance text-xs font-semibold uppercase leading-relaxed tracking-[0.07em] text-[#1A1A1A] sm:mt-2 sm:text-sm"
        >
          INTERNATIONAL ADMISSIONS PLATFORM THAT{' '}
          <span className="relative inline-block overflow-hidden align-middle border border-[#141414]/20 bg-[#EFE94E] px-2 py-0.5 font-bold text-[#111111] shadow-[2px_2px_0_rgba(15,23,42,0.14)]">
            {heroHighlightScrollEnabled && !backdropMode ? (
              <>
                <span aria-hidden="true" className="invisible inline-block whitespace-nowrap">
                  MOVES APPLICATIONS FASTER,
                </span>
                <span className="animate-hero-highlight-marquee absolute inset-0 flex items-center justify-center whitespace-nowrap px-2">
                  MOVES APPLICATIONS FASTER,
                </span>
              </>
            ) : (
              <span className="whitespace-nowrap">MOVES APPLICATIONS FASTER,</span>
            )}
          </span>
          <br />
          NOT PAPERWORK.
        </p>
      </div>
      </div>

      {/* Back layer canvas behind MALISHAEDU wordmark for 3D serpent coiling behind 'A' and 'L/I' */}
      {!backdropMode && (
        <canvas
          ref={dragonBackCanvasRef}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-[15] h-full w-full"
        />
      )}

      {/* Front overlay canvas for Globe, Country Beams, Dragon front coils & L-I puncture */}
      {!backdropMode && (
        <canvas
          ref={waterCanvasRef}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-[22] h-full w-full"
        />
      )}

      {backdropMode && (
        <div className="pointer-events-none absolute inset-0 z-30 bg-white/35 backdrop-blur-[1.5px] dark:bg-[#170B12]/55" />
      )}
    </section>
  );
}
