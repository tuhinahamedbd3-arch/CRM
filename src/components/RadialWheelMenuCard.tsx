import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useReducedMotion } from 'motion/react';
import type { DashboardMetrics } from '../types/crm';

export type DashboardNavTab =
  | 'dashboard'
  | 'scan'
  | 'students'
  | 'offline-forms'
  | 'settings';

interface RadialWheelMenuCardProps {
  metrics: DashboardMetrics;
  onNavigate: (tab: DashboardNavTab) => void;
}

interface WheelSliceItem {
  id: string;
  label: string;
  title: string;
  count?: number;
  kind: 'metric' | 'chart' | 'plus' | 'edit' | 'settings';
  targetTab: DashboardNavTab;
}

const CX = 210;
const CY = 210;
const CONTENT_R = 148;
const HALF_ANGLE_DEG = 22.5;
const HALF_GAP_PX = 3.2;
const BASE_SPIN_VEL = 10; // Gentle idle spin in deg/sec

function createRoundedWedgePath(
  rIn: number,
  rOut: number,
  cornerROut = 9,
  cornerRIn = 6
): string {
  const theta = (HALF_ANGLE_DEG * Math.PI) / 180;
  const sinT = Math.sin(theta);
  const cosT = Math.cos(theta);

  const rightPointAtR = (r: number) => {
    const t = Math.sqrt(Math.max(1, r * r - HALF_GAP_PX * HALF_GAP_PX));
    return {
      x: t * sinT - HALF_GAP_PX * cosT,
      y: -t * cosT - HALF_GAP_PX * sinT,
    };
  };

  const rotateArcPoint = (p: { x: number; y: number }, r: number, deltaAngleRad: number) => {
    const a = Math.atan2(p.y, p.x) + deltaAngleRad;
    return {
      x: r * Math.cos(a),
      y: r * Math.sin(a),
    };
  };

  const pOutR = rightPointAtR(rOut);
  const pOutL = { x: -pOutR.x, y: pOutR.y };
  const pInR = rightPointAtR(rIn);
  const pInL = { x: -pInR.x, y: pInR.y };

  const sideOutR = rightPointAtR(rOut - cornerROut);
  const sideOutL = { x: -sideOutR.x, y: sideOutR.y };
  const sideInR = rightPointAtR(rIn + cornerRIn);
  const sideInL = { x: -sideInR.x, y: sideInR.y };

  const arcOutDelta = cornerROut / rOut;
  const arcInDelta = cornerRIn / rIn;

  const arcOutR = rotateArcPoint(pOutR, rOut, -arcOutDelta);
  const arcOutL = rotateArcPoint(pOutL, rOut, +arcOutDelta);
  const arcInL = rotateArcPoint(pInL, rIn, +arcInDelta);
  const arcInR = rotateArcPoint(pInR, rIn, -arcInDelta);

  const f = (n: number) => (CX + n).toFixed(2);
  const fy = (n: number) => (CY + n).toFixed(2);

  return [
    `M ${f(sideInR.x)} ${fy(sideInR.y)}`,
    `L ${f(sideOutR.x)} ${fy(sideOutR.y)}`,
    `Q ${f(pOutR.x)} ${fy(pOutR.y)} ${f(arcOutR.x)} ${fy(arcOutR.y)}`,
    `A ${rOut} ${rOut} 0 0 0 ${f(arcOutL.x)} ${fy(arcOutL.y)}`,
    `Q ${f(pOutL.x)} ${fy(pOutL.y)} ${f(sideOutL.x)} ${fy(sideOutL.y)}`,
    `L ${f(sideInL.x)} ${fy(sideInL.y)}`,
    `Q ${f(pInL.x)} ${fy(pInL.y)} ${f(arcInL.x)} ${fy(arcInL.y)}`,
    `A ${rIn} ${rIn} 0 0 1 ${f(arcInR.x)} ${fy(arcInR.y)}`,
    `Q ${f(pInR.x)} ${fy(pInR.y)} ${f(sideInR.x)} ${fy(sideInR.y)}`,
    'Z',
  ].join(' ');
}

function normalizeDeltaDeg(deg: number): number {
  let d = deg;
  while (d > 180) d -= 360;
  while (d < -180) d += 360;
  return d;
}

export function RadialWheelMenuCard({
  metrics,
  onNavigate,
}: RadialWheelMenuCardProps) {
  const shouldReduceMotion = useReducedMotion();
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const wheelRotRef = useRef<SVGGElement | null>(null);
  const labelRefs = useRef<Array<SVGGElement | null>>([]);
  const eyeGroupRef = useRef<SVGGElement | null>(null);

  const rotationRef = useRef<number>(0);
  const velocityRef = useRef<number>(shouldReduceMotion ? 0 : BASE_SPIN_VEL);
  const hoveredRef = useRef<number | null>(null);

  // Pointer drag/flick tracking refs
  const pointerClientRef = useRef<{ x: number; y: number } | null>(null);
  const dragStateRef = useRef<{
    active: boolean;
    pointerId: number;
    lastAngleDeg: number;
    lastX: number;
    lastY: number;
    lastTimeMs: number;
    totalDistPx: number;
    flickVelDegPerSec: number;
  }>({
    active: false,
    pointerId: -1,
    lastAngleDeg: 0,
    lastX: 0,
    lastY: 0,
    lastTimeMs: 0,
    totalDistPx: 0,
    flickVelDegPerSec: 0,
  });

  const statusCount = (statusName: string) =>
    metrics.applicationsByStatus.find(
      (s) => s.status.toLowerCase() === statusName.toLowerCase()
    )?.count ?? 0;

  const slices: WheelSliceItem[] = useMemo(
    () => [
      {
        id: 'students',
        label: 'Students',
        title: 'Student Portfolios',
        count: metrics.totals.students,
        kind: 'metric',
        targetTab: 'students',
      },
      {
        id: 'drafts',
        label: 'Drafts',
        title: 'Draft Applications',
        count: statusCount('Draft'),
        kind: 'metric',
        targetTab: 'students',
      },
      {
        id: 'applied',
        label: 'Applied',
        title: 'Submitted Portals',
        count: statusCount('Applied'),
        kind: 'chart',
        targetTab: 'students',
      },
      {
        id: 'offers',
        label: 'Offers',
        title: 'Admission Offers',
        count: metrics.totals.offers,
        kind: 'metric',
        targetTab: 'students',
      },
      {
        id: 'scan',
        label: 'Scan',
        title: 'Scan New Bundle',
        kind: 'plus',
        targetTab: 'scan',
      },
      {
        id: 'forms',
        label: 'Forms',
        title: 'Offline Forms',
        kind: 'edit',
        targetTab: 'offline-forms',
      },
      {
        id: 'archive',
        label: 'Archive',
        title: 'Documents Archived',
        count: metrics.totals.documents,
        kind: 'metric',
        targetTab: 'students',
      },
      {
        id: 'settings',
        label: 'Settings',
        title: 'Workspace Settings',
        kind: 'settings',
        targetTab: 'settings',
      },
    ],
    [metrics]
  );

  const geometry = useMemo(
    () => ({
      activeFullPath: createRoundedWedgePath(58, 183, 10, 6),
      outerWedgePath: createRoundedWedgePath(112, 183, 10, 7),
      innerPetalPath: createRoundedWedgePath(58, 106, 7, 5),
    }),
    []
  );

  const sliceAnchors = useMemo(
    () =>
      slices.map((_, idx) => {
        const angleDeg = idx * 45;
        const rad = ((angleDeg - 90) * Math.PI) / 180;
        return {
          angleDeg,
          tx: CX + CONTENT_R * Math.cos(rad),
          ty: CY + CONTENT_R * Math.sin(rad),
        };
      }),
    [slices]
  );

  const hitTestSliceIndex = useCallback(
    (clientX: number, clientY: number): { sliceIdx: number | null; rSvg: number; pointerAngleDeg: number } => {
      const svg = svgRef.current;
      if (!svg) return { sliceIdx: null, rSvg: 999, pointerAngleDeg: 0 };
      const rect = svg.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        return { sliceIdx: null, rSvg: 999, pointerAngleDeg: 0 };
      }
      const dx = clientX - (rect.left + rect.width / 2);
      const dy = clientY - (rect.top + rect.height / 2);
      const scale = 420 / rect.width;
      const rSvg = Math.hypot(dx, dy) * scale;
      const pointerAngleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;

      if (rSvg < 56 || rSvg > 186) {
        return { sliceIdx: null, rSvg, pointerAngleDeg };
      }
      // Screen clockwise angle starting at 12 o'clock (0 deg)
      const screenDeg = (pointerAngleDeg + 90 + 360) % 360;
      const wheelLocalDeg = (((screenDeg - rotationRef.current) % 360) + 360) % 360;
      const sliceIdx = Math.floor(((wheelLocalDeg + 22.5) % 360) / 45);
      return { sliceIdx, rSvg, pointerAngleDeg };
    },
    []
  );

  const applyWheelTransforms = useCallback(
    (deg: number) => {
      if (wheelRotRef.current) {
        wheelRotRef.current.setAttribute('transform', `rotate(${deg.toFixed(3)} ${CX} ${CY})`);
      }
      for (let i = 0; i < sliceAnchors.length; i++) {
        const el = labelRefs.current[i];
        if (!el) continue;
        const { tx, ty } = sliceAnchors[i];
        // Counter-rotate around slice centroid by -deg so labels stay upright while wheel spins
        el.setAttribute(
          'transform',
          `translate(${tx.toFixed(2)}, ${ty.toFixed(2)}) rotate(${(-deg).toFixed(3)})`
        );
      }
      if (eyeGroupRef.current) {
        if (hoveredRef.current !== null && !shouldReduceMotion) {
          const sliceWorldDeg = hoveredRef.current * 45 + deg - 90;
          const rad = (sliceWorldDeg * Math.PI) / 180;
          const ex = Math.cos(rad) * 2.8;
          const ey = Math.sin(rad) * 2.8;
          eyeGroupRef.current.setAttribute('transform', `translate(${ex.toFixed(2)}, ${ey.toFixed(2)})`);
        } else {
          eyeGroupRef.current.setAttribute('transform', 'translate(0, 0)');
        }
      }
    },
    [shouldReduceMotion, sliceAnchors]
  );

  useEffect(() => {
    hoveredRef.current = hoveredIndex;
    applyWheelTransforms(rotationRef.current);
  }, [hoveredIndex, applyWheelTransforms]);

  useEffect(() => {
    let rafId = 0;
    let prevMs = performance.now();

    const tick = (nowMs: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (nowMs - prevMs) / 1000));
      prevMs = nowMs;

      if (!dragStateRef.current.active) {
        const targetVel = shouldReduceMotion ? 0 : BASE_SPIN_VEL;
        // Exponential deceleration smoothly returns fast spin back to calm idle spin
        const decay = Math.exp(-1.15 * dt);
        velocityRef.current = targetVel + (velocityRef.current - targetVel) * decay;
        if (Math.abs(velocityRef.current - targetVel) < 0.05) {
          velocityRef.current = targetVel;
        }
        rotationRef.current = (rotationRef.current + velocityRef.current * dt) % 360;
      }

      applyWheelTransforms(rotationRef.current);

      // Continuously re-evaluate hovered slice while wheel spins under stationary pointer
      if (pointerClientRef.current && !dragStateRef.current.active) {
        const { sliceIdx } = hitTestSliceIndex(
          pointerClientRef.current.x,
          pointerClientRef.current.y
        );
        if (sliceIdx !== hoveredRef.current) {
          hoveredRef.current = sliceIdx;
          setHoveredIndex(sliceIdx);
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [applyWheelTransforms, hitTestSliceIndex, shouldReduceMotion]);

  function handlePointerDown(e: React.PointerEvent<SVGSVGElement>) {
    if (e.button !== 0) return;
    const hit = hitTestSliceIndex(e.clientX, e.clientY);
    if (hit.rSvg > 198) return;

    dragStateRef.current = {
      active: true,
      pointerId: e.pointerId,
      lastAngleDeg: hit.pointerAngleDeg,
      lastX: e.clientX,
      lastY: e.clientY,
      lastTimeMs: performance.now(),
      totalDistPx: 0,
      flickVelDegPerSec: 0,
    };
    setIsDragging(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore capture edge cases
    }
  }

  function handlePointerMove(e: React.PointerEvent<SVGSVGElement>) {
    pointerClientRef.current = { x: e.clientX, y: e.clientY };
    const hit = hitTestSliceIndex(e.clientX, e.clientY);

    if (dragStateRef.current.active && dragStateRef.current.pointerId === e.pointerId) {
      const now = performance.now();
      const dtSec = Math.max(0.004, (now - dragStateRef.current.lastTimeMs) / 1000);
      const deltaAngle = normalizeDeltaDeg(hit.pointerAngleDeg - dragStateRef.current.lastAngleDeg);
      const movePx = Math.hypot(
        e.clientX - dragStateRef.current.lastX,
        e.clientY - dragStateRef.current.lastY
      );

      rotationRef.current = (rotationRef.current + deltaAngle) % 360;
      const instantVel = deltaAngle / dtSec;
      dragStateRef.current.flickVelDegPerSec =
        dragStateRef.current.flickVelDegPerSec * 0.45 + instantVel * 0.55;
      dragStateRef.current.lastAngleDeg = hit.pointerAngleDeg;
      dragStateRef.current.lastX = e.clientX;
      dragStateRef.current.lastY = e.clientY;
      dragStateRef.current.lastTimeMs = now;
      dragStateRef.current.totalDistPx += movePx;

      applyWheelTransforms(rotationRef.current);
      if (hoveredRef.current !== null && dragStateRef.current.totalDistPx >= 6) {
        hoveredRef.current = null;
        setHoveredIndex(null);
      }
      return;
    }

    if (hit.sliceIdx !== hoveredRef.current) {
      hoveredRef.current = hit.sliceIdx;
      setHoveredIndex(hit.sliceIdx);
    }
  }

  function handlePointerUp(e: React.PointerEvent<SVGSVGElement>) {
    if (!dragStateRef.current.active || dragStateRef.current.pointerId !== e.pointerId) return;
    const { totalDistPx, flickVelDegPerSec } = dragStateRef.current;
    dragStateRef.current.active = false;
    setIsDragging(false);

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore release edge cases
    }

    if (totalDistPx >= 6) {
      // Flick / drag spin: boost momentum so it spins rapidly then glides back to normal idle speed
      const boosted = flickVelDegPerSec * 1.45;
      const minSpin = boosted >= 0 ? Math.max(boosted, 320) : Math.min(boosted, -320);
      velocityRef.current = Math.max(-1650, Math.min(1650, minSpin));
      return;
    }

    // Clean click without drag:
    const hit = hitTestSliceIndex(e.clientX, e.clientY);
    if (hit.rSvg < 56) {
      // Clicking center hub gives a lively spin boost
      velocityRef.current = Math.max(velocityRef.current + 780, 780);
    } else if (hit.sliceIdx !== null && slices[hit.sliceIdx]) {
      onNavigate(slices[hit.sliceIdx].targetTab);
    }
  }

  function handlePointerLeave() {
    pointerClientRef.current = null;
    if (!dragStateRef.current.active && hoveredRef.current !== null) {
      hoveredRef.current = null;
      setHoveredIndex(null);
    }
  }

  return (
    <div className="flex items-center justify-center rounded-xl border border-[#0B1F3A]/10 bg-white p-6 shadow-xs dark:border-white/10 dark:bg-[#0E223D]">
      <div className="w-full max-w-[390px]">
        <svg
          ref={svgRef}
          viewBox="0 0 420 420"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onPointerLeave={handlePointerLeave}
          className={`h-auto w-full touch-none select-none drop-shadow-[0_18px_32px_rgba(17,16,15,0.26)] dark:drop-shadow-[0_20px_36px_rgba(0,0,0,0.55)] ${
            isDragging ? 'cursor-grabbing' : 'cursor-pointer'
          }`}
          role="menu"
          aria-label="Dashboard interactive radial wheel"
        >
          <defs>
            <radialGradient id="wheelBezelGrad" cx="50%" cy="32%" r="70%">
              <stop offset="0%" stopColor="#2A2724" />
              <stop offset="65%" stopColor="#1D1B18" />
              <stop offset="100%" stopColor="#141210" />
            </radialGradient>
            <linearGradient id="activeWedgeCream" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#FFFFFF" />
              <stop offset="55%" stopColor="#FAF8F1" />
              <stop offset="100%" stopColor="#EFEDE4" />
            </linearGradient>
            <filter id="activeSliceGlow" x="-20%" y="-20%" width="140%" height="140%">
              <feDropShadow dx="0" dy="0" stdDeviation="5" floodColor="#FFFDF5" floodOpacity="0.52" />
            </filter>
          </defs>

          {/* Outer Circular Charcoal Bezel */}
          <circle
            cx={CX}
            cy={CY}
            r={196}
            fill="url(#wheelBezelGrad)"
            stroke="#322E2A"
            strokeWidth="2"
          />
          <circle cx={CX} cy={CY} r={186} fill="#151311" />

          {/* Spinning 8-Slice Radial Ring */}
          <g ref={wheelRotRef} transform={`rotate(0 ${CX} ${CY})`}>
            {slices.map((slice, idx) => {
              const angleDeg = idx * 45;
              const isHovered = hoveredIndex === idx;
              const inkColor = isHovered ? '#171614' : '#EAE8DF';
              const subInkColor = isHovered ? '#2C2A27' : '#DCD9CE';
              const { tx, ty } = sliceAnchors[idx];

              return (
                <g
                  key={slice.id}
                  role="menuitem"
                  tabIndex={0}
                  aria-label={`${slice.title}${
                    typeof slice.count === 'number' ? `: ${slice.count}` : ''
                  }`}
                  onFocus={() => {
                    hoveredRef.current = idx;
                    setHoveredIndex(idx);
                  }}
                  onBlur={() => {
                    hoveredRef.current = null;
                    setHoveredIndex(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onNavigate(slice.targetTab);
                    }
                  }}
                  className="outline-none"
                >
                  {isHovered ? (
                    <g
                      transform={`rotate(${angleDeg} ${CX} ${CY})`}
                      filter="url(#activeSliceGlow)"
                    >
                      <path
                        d={geometry.activeFullPath}
                        fill="url(#activeWedgeCream)"
                      />
                    </g>
                  ) : (
                    <g transform={`rotate(${angleDeg} ${CX} ${CY})`}>
                      <path d={geometry.outerWedgePath} fill="#3E3B37" />
                      <path d={geometry.innerPetalPath} fill="#E8E6DD" />
                    </g>
                  )}

                  {/* Counter-Rotated Upright Label & Metric/Icon */}
                  <g
                    ref={(el) => {
                      labelRefs.current[idx] = el;
                    }}
                    transform={`translate(${tx.toFixed(2)}, ${ty.toFixed(2)}) rotate(0)`}
                  >
                    {slice.kind === 'metric' && (
                      <text
                        x="0"
                        y="-3"
                        textAnchor="middle"
                        fill={inkColor}
                        style={{
                          fontSize: '27px',
                          fontWeight: 700,
                          fontVariantNumeric: 'tabular-nums',
                          letterSpacing: '-0.02em',
                        }}
                      >
                        {slice.count ?? 0}
                      </text>
                    )}

                    {slice.kind === 'chart' && (
                      <g transform="translate(-11, -24)" fill={inkColor}>
                        <rect x="2" y="12" width="4.5" height="9" rx="1.4" />
                        <rect x="9" y="7" width="4.5" height="14" rx="1.4" />
                        <rect x="16" y="2" width="4.5" height="19" rx="1.4" />
                      </g>
                    )}

                    {slice.kind === 'plus' && (
                      <g transform="translate(0, -13)">
                        <circle r="11.5" fill={inkColor} />
                        <path
                          d="M -4.8 0 H 4.8 M 0 -4.8 V 4.8"
                          stroke={isHovered ? '#FAF8F1' : '#3E3B37'}
                          strokeWidth="2.4"
                          strokeLinecap="round"
                        />
                      </g>
                    )}

                    {slice.kind === 'edit' && (
                      <g
                        transform="translate(-10, -23)"
                        fill="none"
                        stroke={inkColor}
                        strokeWidth="2.1"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <path d="M13.5 3.5l3 3L6.5 16.5H3.5v-3L13.5 3.5z" fill={inkColor} />
                      </g>
                    )}

                    {slice.kind === 'settings' && (
                      <g
                        transform="translate(-10, -23)"
                        fill="none"
                        stroke={inkColor}
                        strokeWidth="2"
                        strokeLinecap="round"
                      >
                        <line x1="3" y1="6" x2="17" y2="6" />
                        <circle cx="8" cy="6" r="2.2" fill={isHovered ? '#FAF8F1' : '#3E3B37'} />
                        <line x1="3" y1="12" x2="17" y2="12" />
                        <circle cx="13" cy="12" r="2.2" fill={isHovered ? '#FAF8F1' : '#3E3B37'} />
                        <line x1="3" y1="18" x2="17" y2="18" />
                        <circle cx="7" cy="18" r="2.2" fill={isHovered ? '#FAF8F1' : '#3E3B37'} />
                      </g>
                    )}

                    <text
                      x="0"
                      y="17"
                      textAnchor="middle"
                      fill={subInkColor}
                      style={{
                        fontSize: '12.5px',
                        fontWeight: 600,
                      }}
                    >
                      {slice.label}
                    </text>
                  </g>
                </g>
              );
            })}
          </g>

          {/* Center Stationary Matte Black Hub + Minimal Character Face */}
          <circle cx={CX} cy={CY} r={53} fill="#11100F" />
          <circle cx={CX} cy={CY} r={24.5} fill="#F7F5EE" />

          {/* Expressive Eyes Tracking Hovered Slice */}
          <g ref={eyeGroupRef} transform="translate(0, 0)">
            <ellipse cx={CX - 7.5} cy={CY - 0.5} rx={3.2} ry={4.2} fill="#151412" />
            <ellipse cx={CX + 7.5} cy={CY - 0.5} rx={3.2} ry={4.2} fill="#151412" />
            <circle cx={CX - 8.5} cy={CY - 2} r={0.95} fill="#FFFFFF" opacity="0.85" />
            <circle cx={CX + 6.5} cy={CY - 2} r={0.95} fill="#FFFFFF" opacity="0.85" />
          </g>
        </svg>
      </div>
    </div>
  );
}
