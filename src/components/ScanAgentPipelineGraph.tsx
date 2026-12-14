import React from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  Bot,
  CalendarCheck2,
  Check,
  CheckCircle2,
  Files,
  GraduationCap,
  Layers,
  RefreshCw,
  Scan,
  ShieldCheck,
  Sparkles,
  UploadCloud,
  Zap,
} from 'lucide-react';
import type { ScanEngineStats } from '../types/crm';

export type ScanPipelineStage =
  | 'optimize'
  | 'upload'
  | 'primary'
  | 'scholaro'
  | 'fallback'
  | 'completed';

interface ScanAgentPipelineGraphProps {
  stage: ScanPipelineStage;
  totalFiles: number;
  doneFiles: number;
  capturedFields: number;
  overallProgress: number;
  activePassMessage: string;
  engineStats?: ScanEngineStats;
}

type NodeStatus = 'pending' | 'active' | 'done';

const STAGE_ORDER: Record<ScanPipelineStage, number> = {
  optimize: 0,
  upload: 1,
  primary: 2,
  scholaro: 3,
  fallback: 4,
  completed: 5,
};

const EMPTY_ENGINE_STATS: ScanEngineStats = {
  fastLite: 0,
  deepVision: 0,
  batch4: 0,
  dualRescue: 0,
};

interface LiquidTankFillProps {
  status: NodeStatus;
  activePct?: number;
  tone?: 'cyan' | 'indigo' | 'sky' | 'blue';
  reducedMotion?: boolean;
}

function LiquidTankFill({
  status,
  activePct = 62,
  tone = 'cyan',
  reducedMotion = false,
}: LiquidTankFillProps) {
  const heightPct =
    status === 'done'
      ? 100
      : status === 'active'
      ? Math.max(18, Math.min(92, activePct))
      : 0;

  const palette =
    status === 'done'
      ? {
          body: 'from-emerald-400/24 via-teal-400/28 to-emerald-500/32 dark:from-emerald-400/22 dark:to-teal-500/32',
          waveFront: 'rgba(16, 185, 129, 0.36)',
          waveBack: 'rgba(20, 184, 166, 0.22)',
          crestLine: 'rgba(110, 231, 183, 0.75)',
        }
      : tone === 'indigo'
      ? {
          body: 'from-sky-400/28 via-indigo-500/30 to-blue-600/36 dark:from-sky-400/25 dark:to-indigo-500/38',
          waveFront: 'rgba(56, 189, 248, 0.48)',
          waveBack: 'rgba(99, 102, 241, 0.32)',
          crestLine: 'rgba(186, 230, 253, 0.9)',
        }
      : tone === 'blue'
      ? {
          body: 'from-cyan-400/25 via-blue-500/28 to-indigo-500/34 dark:from-cyan-400/22 dark:to-blue-500/34',
          waveFront: 'rgba(59, 130, 246, 0.44)',
          waveBack: 'rgba(6, 182, 212, 0.28)',
          crestLine: 'rgba(147, 197, 253, 0.88)',
        }
      : {
          body: 'from-cyan-300/30 via-sky-400/34 to-blue-500/38 dark:from-cyan-400/25 dark:to-sky-500/36',
          waveFront: 'rgba(14, 165, 233, 0.46)',
          waveBack: 'rgba(56, 189, 248, 0.28)',
          crestLine: 'rgba(224, 242, 254, 0.95)',
        };

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]"
    >
      <div
        className={`absolute inset-x-0 bottom-0 bg-gradient-to-b ${palette.body} transition-[height] duration-700 ease-out`}
        style={{ height: `${heightPct}%` }}
      >
        {heightPct > 0 && heightPct < 100 && (
          <>
            {/* Back translucent wave */}
            <svg
              viewBox="0 0 240 24"
              preserveAspectRatio="none"
              className={`absolute -top-3.5 left-0 h-4 w-[200%] ${
                !reducedMotion ? 'animate-tank-wave-slow' : ''
              }`}
            >
              <path
                d="M0,12 C30,2 60,22 90,12 C120,2 150,22 180,12 C210,2 225,18 240,12 L240,24 L0,24 Z"
                fill={palette.waveBack}
              />
            </svg>
            {/* Front luminous liquid crest */}
            <svg
              viewBox="0 0 240 24"
              preserveAspectRatio="none"
              className={`absolute -top-3 left-0 h-4 w-[200%] ${
                !reducedMotion ? 'animate-tank-wave' : ''
              }`}
            >
              <path
                d="M0,11 C30,20 60,3 90,11 C120,20 150,3 180,11 C210,20 225,5 240,11 L240,24 L0,24 Z"
                fill={palette.waveFront}
              />
              <path
                d="M0,11 C30,20 60,3 90,11 C120,20 150,3 180,11 C210,20 225,5 240,11"
                fill="none"
                stroke={palette.crestLine}
                strokeWidth="1.6"
              />
            </svg>
          </>
        )}
      </div>
    </div>
  );
}

export function ScanAgentPipelineGraph({
  stage,
  totalFiles,
  doneFiles,
  capturedFields,
  overallProgress,
  activePassMessage,
  engineStats = EMPTY_ENGINE_STATS,
}: ScanAgentPipelineGraphProps) {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const order = STAGE_ORDER[stage];

  const statusFiles: NodeStatus = 'done';
  const statusUpload: NodeStatus = order >= 2 ? 'done' : 'active';
  const statusAgent: NodeStatus = order >= 3 ? 'done' : order === 2 ? 'active' : 'pending';
  const statusMrz: NodeStatus = order >= 4 ? 'done' : order === 3 ? 'active' : 'pending';
  const statusScholaro: NodeStatus = order >= 4 ? 'done' : order === 3 ? 'active' : 'pending';
  const statusFallback: NodeStatus = order >= 5 ? 'done' : order === 4 ? 'active' : 'pending';
  const statusReview: NodeStatus = order >= 5 ? 'done' : 'pending';

  const scanRatioPct =
    totalFiles > 0 ? Math.round((doneFiles / totalFiles) * 100) : 0;

  const getPrimarySubStatus = (count: number): NodeStatus => {
    if (order < 2) return 'pending';
    if (order === 2) return 'active';
    return count > 0 ? 'done' : 'pending';
  };

  const getDualSubStatus = (count: number): NodeStatus => {
    if (order < 2) return 'pending';
    if (order >= 5) return count > 0 ? 'done' : 'pending';
    if (statusFallback === 'active' || count > 0) return 'active';
    return 'pending';
  };

  const subEngines = [
    {
      id: 'fast_lite',
      title: '1. Fast Text & Router',
      leftPct: '14.9%',
      count: engineStats.fastLite,
      status: getPrimarySubStatus(engineStats.fastLite),
      icon: Zap,
      tone: 'sky' as const,
      neonColor: '#00E5FF',
      activeFillPct: Math.max(46, Math.min(88, scanRatioPct + 25)),
      iconTileActive:
        'bg-sky-50 text-sky-600 border-sky-200 dark:bg-sky-500/20 dark:text-sky-300 dark:border-sky-400/40',
    },
    {
      id: 'deep_vision',
      title: '2. Deep Vision Pool',
      leftPct: '38.3%',
      count: engineStats.deepVision,
      status: getPrimarySubStatus(engineStats.deepVision),
      icon: Sparkles,
      tone: 'indigo' as const,
      neonColor: '#6366F1',
      activeFillPct: Math.max(42, Math.min(88, scanRatioPct + 20)),
      iconTileActive:
        'bg-indigo-50 text-indigo-600 border-indigo-200 dark:bg-indigo-500/20 dark:text-indigo-300 dark:border-indigo-400/40',
    },
    {
      id: 'batch_4',
      title: '3. Batch-4 Matrix',
      leftPct: '61.7%',
      count: engineStats.batch4,
      status: getPrimarySubStatus(engineStats.batch4),
      icon: Layers,
      tone: 'cyan' as const,
      neonColor: '#06B6D4',
      activeFillPct: Math.max(38, Math.min(85, scanRatioPct + 18)),
      iconTileActive:
        'bg-cyan-50 text-cyan-600 border-cyan-200 dark:bg-cyan-500/20 dark:text-cyan-300 dark:border-cyan-400/40',
    },
    {
      id: 'dual_rescue',
      title: '4. Dual / Rescue',
      leftPct: '85.1%',
      count: engineStats.dualRescue,
      status: getDualSubStatus(engineStats.dualRescue),
      icon: RefreshCw,
      tone: 'blue' as const,
      neonColor: '#38BDF8',
      activeFillPct: statusFallback === 'active' ? 74 : 45,
      iconTileActive:
        'bg-blue-50 text-blue-600 border-blue-200 dark:bg-blue-500/20 dark:text-blue-300 dark:border-blue-400/40',
    },
  ] as const;

  const currentStepNum =
    stage === 'optimize' || stage === 'upload'
      ? 2
      : stage === 'primary'
      ? 3
      : stage === 'scholaro'
      ? 5
      : stage === 'fallback'
      ? 6
      : 7;

  // Smooth curved crystal-glass conduit geometry (rounded glass bends, zero harsh corners)
  const path1to2 = 'M 136 152 L 252 152';
  const path2to3 = 'M 332 152 L 435 152';

  const path3to4 = 'M 684 152 C 724 152, 728 62, 770 62';
  const path3to5 = 'M 684 152 L 770 152';
  const path3to6 = 'M 684 152 C 724 152, 728 242, 770 242';

  const path4to7 = 'M 1008 62 C 1064 62, 1064 152, 1130 152';
  const path5to7 = 'M 1008 152 L 1130 152';
  const path6to7 = 'M 1008 242 C 1064 242, 1064 152, 1130 152';

  const pathOrchestratorToBus = 'M 560 212 L 560 318';
  const subEnginePaths = [
    {
      id: 'fast_lite',
      d: 'M 560 318 L 211 318 Q 191 318 191 338 L 191 392',
      dur: '0.62s',
      status: subEngines[0].status,
      neonColor: subEngines[0].neonColor,
    },
    {
      id: 'deep_vision',
      d: 'M 560 318 L 510 318 Q 490 318 490 338 L 490 392',
      dur: '0.52s',
      status: subEngines[1].status,
      neonColor: subEngines[1].neonColor,
    },
    {
      id: 'batch_4',
      d: 'M 560 318 L 770 318 Q 790 318 790 338 L 790 392',
      dur: '0.56s',
      status: subEngines[2].status,
      neonColor: subEngines[2].neonColor,
    },
    {
      id: 'dual_rescue',
      d: 'M 560 318 L 1069 318 Q 1089 318 1089 338 L 1089 392',
      dur: '0.65s',
      status: subEngines[3].status,
      neonColor: subEngines[3].neonColor,
    },
  ];

  const renderNeonCrystalConduit = (
    keyId: string,
    pathD: string,
    state: NodeStatus,
    dur = '0.58s',
    neonColor = '#00E5FF',
    forceActive = false
  ) => {
    const isActive = state === 'active' || (forceActive && order >= 1 && order < 5);
    const isDone = state === 'done' && !isActive;

    return (
      <g key={keyId}>
        {/* Outer Transparent Crystal Glass Tube */}
        <path
          d={pathD}
          fill="none"
          stroke={
            isActive
              ? 'rgba(56, 189, 248, 0.24)'
              : isDone
              ? 'rgba(16, 185, 129, 0.2)'
              : 'rgba(203, 213, 225, 0.42)'
          }
          strokeWidth="12"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {/* Clear Glass Bore */}
        <path
          d={pathD}
          fill="none"
          stroke="url(#crystal-glass-bore)"
          strokeWidth="8.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {/* Specular White Glass Rim Reflection */}
        <path
          d={pathD}
          fill="none"
          stroke="rgba(255, 255, 255, 0.9)"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          style={{ transform: 'translateY(-2.2px)' }}
        />

        {/* Continuous Smooth Core Light Filament */}
        <path
          d={pathD}
          fill="none"
          stroke={
            isActive
              ? neonColor
              : isDone
              ? '#10B981'
              : 'rgba(148, 163, 184, 0.35)'
          }
          strokeWidth={isActive ? '3.2' : isDone ? '2.6' : '2'}
          strokeLinecap="round"
          strokeLinejoin="round"
          filter={isActive ? 'url(#neon-ray-bloom)' : undefined}
          opacity={isActive ? 0.92 : isDone ? 0.78 : 0.6}
        />

        {/* Flowing Neon Light Rays ("alor reka") inside Crystal Glass */}
        {isActive && !prefersReducedMotion && (
          <>
            {/* Continuous smooth round-capped neon light wave */}
            <path
              d={pathD}
              fill="none"
              stroke="#FFFFFF"
              strokeWidth="2.2"
              strokeDasharray="65 155"
              strokeLinecap="round"
              strokeLinejoin="round"
              filter="url(#neon-ray-bloom)"
              opacity="0.92"
              className="animate-neon-ray"
            />

            {/* Lightspeed Tapered Neon Beam #1 (Gradient tail -> white-hot laser tip) */}
            <g filter="url(#neon-ray-bloom)">
              <rect
                x="-36"
                y="-1.8"
                width="68"
                height="3.6"
                rx="1.8"
                fill="url(#neon-ray-streak)"
              >
                <animateMotion
                  dur={dur}
                  begin="0s"
                  repeatCount="indefinite"
                  path={pathD}
                  rotate="auto"
                />
              </rect>
            </g>

            {/* Lightspeed Tapered Neon Beam #2 (Offset phase for continuous light stream) */}
            <g filter="url(#neon-ray-bloom)">
              <rect
                x="-28"
                y="-1.5"
                width="52"
                height="3.0"
                rx="1.5"
                fill="url(#neon-ray-streak)"
                opacity="0.9"
              >
                <animateMotion
                  dur={dur}
                  begin={`${(parseFloat(dur) * 0.5).toFixed(2)}s`}
                  repeatCount="indefinite"
                  path={pathD}
                  rotate="auto"
                />
              </rect>
            </g>
          </>
        )}
      </g>
    );
  };

  const podSquareClass = (s: NodeStatus) => {
    if (s === 'done') {
      return 'border-emerald-500/80 bg-white text-emerald-700 shadow-[0_8px_22px_rgba(16,185,129,0.14)] dark:border-emerald-400/65 dark:bg-[#191326] dark:text-emerald-200';
    }
    if (s === 'active') {
      return 'border-sky-400 bg-white text-[#1E3A8A] shadow-[0_0_0_6px_rgba(56,189,248,0.16),0_12px_28px_rgba(56,189,248,0.25)] dark:border-sky-400 dark:bg-[#19132B] dark:text-white';
    }
    return 'border-2 border-dashed border-slate-300 bg-slate-50/90 text-slate-400 dark:border-white/20 dark:bg-[#191224]/85 dark:text-slate-500';
  };

  const towerCardClass = (s: NodeStatus) => {
    if (s === 'done') {
      return 'border-emerald-400/80 bg-white text-slate-800 shadow-[0_6px_18px_rgba(16,185,129,0.1)] dark:border-emerald-400/50 dark:bg-[#181224] dark:text-white';
    }
    if (s === 'active') {
      return 'border-sky-400/90 bg-white text-slate-900 shadow-[0_0_0_4px_rgba(56,189,248,0.16),0_10px_26px_rgba(56,189,248,0.2)] dark:border-sky-400 dark:bg-[#1E1730] dark:text-white';
    }
    return 'border-slate-200/95 bg-white text-slate-600 shadow-[0_4px_14px_rgba(15,23,42,0.03)] dark:border-white/12 dark:bg-[#171122] dark:text-slate-300';
  };

  const mobileSteps: Array<{
    num: number;
    title: string;
    status: NodeStatus;
    fillPct: number;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { num: 1, title: 'Student Files', status: statusFiles, fillPct: 100, icon: Files },
    { num: 2, title: 'Upload & Store', status: statusUpload, fillPct: 72, icon: UploadCloud },
    {
      num: 3,
      title: 'AI Vision Agent',
      status: statusAgent,
      fillPct: Math.max(36, Math.min(90, scanRatioPct || 52)),
      icon: Bot,
    },
    { num: 4, title: 'MRZ & Calendar', status: statusMrz, fillPct: 72, icon: CalendarCheck2 },
    { num: 5, title: 'Scholaro Duration', status: statusScholaro, fillPct: 72, icon: GraduationCap },
    { num: 6, title: 'Gap & Validity', status: statusFallback, fillPct: 72, icon: ShieldCheck },
    { num: 7, title: 'Review Ready', status: statusReview, fillPct: 100, icon: CheckCircle2 },
  ];

  const isStreamingLive = order < 5;

  return (
    <div
      className="relative overflow-hidden rounded-[28px] border border-slate-200/90 bg-white p-6 shadow-[0_20px_52px_rgba(15,23,42,0.07)] sm:p-8 dark:border-sky-400/20 dark:bg-[#130E1D] dark:shadow-[0_22px_54px_rgba(0,0,0,0.5)]"
      role="region"
      aria-label="AI Extraction Lab Live Document Extraction Pipeline"
    >
      {/* Top Header Bar */}
      <div className="relative z-10 mb-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3.5">
          <div className="relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-gradient-to-br from-[#4F46E5] via-[#4338CA] to-[#312E81] text-white shadow-[0_8px_22px_rgba(79,70,229,0.28)]">
            <Scan className="relative z-10 h-6 w-6" />
            {isStreamingLive && !prefersReducedMotion && (
              <div
                aria-hidden="true"
                className="animate-crystal-shimmer pointer-events-none absolute inset-y-0 w-7 bg-gradient-to-r from-transparent via-white/40 to-transparent"
              />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-2.5">
              <h2 className="text-xl font-bold tracking-tight text-slate-900 sm:text-[22px] dark:text-white">
                AI Extraction Lab
              </h2>
              <span className="font-mono-tabular text-xs font-bold tracking-wider text-[#4338CA] uppercase dark:text-sky-300">
                Stage {currentStepNum} of 7
              </span>
            </div>
            <p className="mt-0.5 flex items-center gap-2 truncate text-xs font-medium text-slate-500 dark:text-slate-300">
              {isStreamingLive && (
                <span
                  aria-hidden="true"
                  className="inline-block h-2 w-2 shrink-0 rounded-full bg-sky-500 shadow-[0_0_8px_#38BDF8]"
                />
              )}
              <span className="truncate">{activePassMessage}</span>
            </p>
          </div>
        </div>

        {/* Clean Tabular Progress Strip */}
        <div className="font-mono-tabular flex shrink-0 items-center gap-7 sm:gap-9">
          <div className="text-right">
            <div className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl dark:text-white">
              {doneFiles}/{totalFiles}
            </div>
            <div className="mt-0.5 text-[10px] font-semibold tracking-[0.12em] text-slate-400 uppercase">
              Docs Scanned
            </div>
          </div>
          <div className="text-right">
            <div className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl dark:text-white">
              {capturedFields}
            </div>
            <div className="mt-0.5 text-[10px] font-semibold tracking-[0.12em] text-slate-400 uppercase">
              Fields Found
            </div>
          </div>
          <div className="text-right">
            <div
              className={`text-xl font-bold tracking-tight sm:text-2xl ${
                overallProgress >= 100
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-[#4338CA] dark:text-sky-300'
              }`}
            >
              {overallProgress}%
            </div>
            <div className="mt-0.5 text-[10px] font-semibold tracking-[0.12em] text-slate-400 uppercase">
              Complete
            </div>
          </div>
        </div>
      </div>

      {/* 7-Segment Stage Progress Bar */}
      <div className="relative z-10 mb-6 grid grid-cols-7 gap-2">
        {[1, 2, 3, 4, 5, 6, 7].map((segIdx) => {
          const isSegDone = segIdx < currentStepNum || overallProgress >= 100;
          const isSegActive = segIdx === currentStepNum && overallProgress < 100;
          return (
            <div
              key={segIdx}
              className="relative h-2 overflow-hidden rounded-full bg-slate-200/85 dark:bg-white/10"
            >
              {isSegDone && <div className="h-full w-full rounded-full bg-[#10B981]" />}
              {isSegActive && (
                <motion.div
                  initial={false}
                  animate={{ width: `${Math.max(42, Math.min(96, overallProgress + 35))}%` }}
                  transition={{ duration: 0.3 }}
                  className="relative h-full overflow-hidden rounded-full bg-gradient-to-r from-[#4F46E5] via-[#3B82F6] to-[#38BDF8] shadow-[0_0_12px_rgba(56,189,248,0.65)]"
                >
                  {!prefersReducedMotion && (
                    <div
                      aria-hidden="true"
                      className="animate-crystal-shimmer absolute inset-y-0 w-10 bg-gradient-to-r from-transparent via-white/60 to-transparent"
                    />
                  )}
                </motion.div>
              )}
            </div>
          );
        })}
      </div>

      {/* DESKTOP / TABLET CRYSTAL PIPELINE CANVAS */}
      <div className="relative z-10 hidden md:block">
        <div className="relative mx-auto aspect-[1280/530] w-full">
          {/* SVG CRYSTAL-GLASS TUBES + NEON LIGHT RAYS ("alor reka") */}
          <svg
            viewBox="0 0 1280 530"
            className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
            aria-hidden="true"
          >
            <defs>
              <filter id="neon-ray-bloom" x="-35%" y="-35%" width="170%" height="170%">
                <feGaussianBlur stdDeviation="3.4" result="outerGlow" />
                <feGaussianBlur stdDeviation="1.3" result="innerGlow" />
                <feMerge>
                  <feMergeNode in="outerGlow" />
                  <feMergeNode in="innerGlow" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>

              <linearGradient id="crystal-glass-bore" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="rgba(224, 242, 254, 0.52)" />
                <stop offset="50%" stopColor="rgba(248, 250, 252, 0.72)" />
                <stop offset="100%" stopColor="rgba(224, 231, 255, 0.52)" />
              </linearGradient>

              <linearGradient id="neon-ray-streak" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#00E5FF" stopOpacity="0" />
                <stop offset="35%" stopColor="#38BDF8" stopOpacity="0.85" />
                <stop offset="78%" stopColor="#E0F2FE" stopOpacity="0.98" />
                <stop offset="100%" stopColor="#FFFFFF" stopOpacity="1" />
              </linearGradient>
            </defs>

            {/* Crystal Tubes Across Upper 7-Stage Pipeline */}
            {renderNeonCrystalConduit(
              'c1to2',
              path1to2,
              statusUpload === 'done' ? 'done' : 'active',
              '0.52s',
              '#00E5FF',
              false
            )}
            {renderNeonCrystalConduit(
              'c2to3',
              path2to3,
              statusAgent === 'active'
                ? 'active'
                : order >= 3
                ? 'done'
                : statusUpload === 'active'
                ? 'active'
                : 'pending',
              '0.50s',
              '#38BDF8',
              false
            )}

            {/* Trunk Drop & Smooth Curved Crystal Tubes to 4 Engine Boxes */}
            {renderNeonCrystalConduit(
              'cTrunk',
              pathOrchestratorToBus,
              statusAgent,
              '0.44s',
              '#00E5FF',
              order === 2
            )}

            {subEnginePaths.map((sp) =>
              renderNeonCrystalConduit(
                `cSub-${sp.id}`,
                sp.d,
                sp.status,
                sp.dur,
                sp.neonColor,
                order === 2
              )
            )}

            {/* Branching Neon Crystal Conduits to Verification Towers (4, 5, 6) */}
            {renderNeonCrystalConduit(
              'c3to4',
              path3to4,
              order >= 4 ? 'done' : order === 3 || order === 2 ? 'active' : 'pending',
              '0.58s',
              '#00E5FF',
              false
            )}
            {renderNeonCrystalConduit(
              'c3to5',
              path3to5,
              order >= 4 ? 'done' : order === 3 || order === 2 ? 'active' : 'pending',
              '0.52s',
              '#4F46E5',
              false
            )}
            {renderNeonCrystalConduit(
              'c3to6',
              path3to6,
              order >= 5 ? 'done' : order === 4 || order === 3 ? 'active' : 'pending',
              '0.58s',
              '#0EA5E9',
              false
            )}

            {/* Convergence Neon Crystal Conduits into Node 7 */}
            {renderNeonCrystalConduit(
              'c4to7',
              path4to7,
              order >= 5 ? 'done' : order === 4 ? 'active' : 'pending',
              '0.54s',
              '#10B981',
              false
            )}
            {renderNeonCrystalConduit(
              'c5to7',
              path5to7,
              order >= 5 ? 'done' : order === 4 ? 'active' : 'pending',
              '0.50s',
              '#00E5FF',
              false
            )}
            {renderNeonCrystalConduit(
              'c6to7',
              path6to7,
              order >= 5 ? 'done' : order === 4 ? 'active' : 'pending',
              '0.54s',
              '#4F46E5',
              false
            )}

            {/* Crystal Splitter Junction */}
            <circle
              cx="560"
              cy="318"
              r="7.5"
              fill={
                statusAgent === 'active'
                  ? '#00E5FF'
                  : statusAgent === 'done'
                  ? '#10B981'
                  : '#CBD5E1'
              }
              stroke="#FFFFFF"
              strokeWidth="2.5"
              filter={statusAgent === 'active' ? 'url(#neon-ray-bloom)' : undefined}
            />

            {/* Centered Neural Cluster Label cleanly between x=490 and x=790 tubes */}
            <rect
              x="506"
              y="338"
              width="268"
              height="22"
              rx="6"
              className="fill-white dark:fill-[#130E1D]"
            />
            <text
              x="640"
              y="353"
              textAnchor="middle"
              className="font-mono-tabular fill-slate-500 text-[10px] font-bold tracking-[0.14em] uppercase dark:fill-slate-300"
            >
              4-Engine Hybrid Neural Cluster
            </text>
          </svg>

          {/* NODE 1: STUDENT FILES */}
          <div
            style={{ left: '7.5%', top: '28.7%' }}
            className="absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center"
          >
            <div
              className={`relative flex h-16 w-16 items-center justify-center rounded-2xl border-2 transition-all duration-300 lg:h-[78px] lg:w-[78px] ${podSquareClass(
                statusFiles
              )}`}
            >
              <LiquidTankFill
                status={statusFiles}
                activePct={100}
                tone="cyan"
                reducedMotion={prefersReducedMotion}
              />
              <Files className="relative z-10 h-7 w-7 lg:h-8 lg:w-8" />
              <span className="absolute -right-2 -top-2 z-20 flex h-6 w-6 items-center justify-center rounded-full bg-[#10B981] text-white shadow-sm">
                <Check className="h-3.5 w-3.5 stroke-[3]" />
              </span>
            </div>
            <p className="mt-2.5 text-center text-xs font-bold whitespace-nowrap text-slate-900 dark:text-white">
              1. Student Files
            </p>
          </div>

          {/* NODE 2: UPLOAD & STORE */}
          <div
            style={{ left: '22.8%', top: '28.7%' }}
            className="absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center"
          >
            <div
              className={`relative flex h-16 w-16 items-center justify-center rounded-2xl border-2 transition-all duration-300 lg:h-[80px] lg:w-[80px] ${podSquareClass(
                statusUpload
              )}`}
            >
              <LiquidTankFill
                status={statusUpload}
                activePct={stage === 'optimize' ? 45 : 78}
                tone="indigo"
                reducedMotion={prefersReducedMotion}
              />
              <UploadCloud className="relative z-10 h-7 w-7 lg:h-8 lg:w-8" />
              {statusUpload === 'done' && (
                <span className="absolute -right-2 -top-2 z-20 flex h-6 w-6 items-center justify-center rounded-full bg-[#10B981] text-white shadow-sm">
                  <Check className="h-3.5 w-3.5 stroke-[3]" />
                </span>
              )}
            </div>
            <p className="mt-2.5 text-center text-xs font-bold whitespace-nowrap text-slate-900 dark:text-white">
              2. Upload &amp; Store
            </p>
          </div>

          {/* NODE 3: AI VISION AGENT (Tank Fills with Water as Data Streams!) */}
          <div
            style={{ left: '43.75%', top: '28.7%', width: '19.5%' }}
            className="absolute -translate-x-1/2 -translate-y-1/2"
          >
            <div
              className={`relative flex h-[96px] w-full items-center gap-3 rounded-2xl border-2 px-4 transition-all duration-300 ${
                statusAgent === 'active'
                  ? 'border-sky-400/90 bg-white shadow-[0_0_0_5px_rgba(56,189,248,0.16),0_14px_32px_rgba(56,189,248,0.22)] dark:border-sky-400 dark:bg-[#1B142C]'
                  : statusAgent === 'done'
                  ? 'border-emerald-500/80 bg-white shadow-[0_8px_24px_rgba(16,185,129,0.12)] dark:border-emerald-400/60 dark:bg-[#181224]'
                  : 'border-dashed border-slate-300/95 bg-white dark:border-white/20 dark:bg-[#181224]'
              }`}
            >
              <LiquidTankFill
                status={statusAgent}
                activePct={Math.max(38, Math.min(90, scanRatioPct + 20))}
                tone="cyan"
                reducedMotion={prefersReducedMotion}
              />

              <div
                className={`relative z-10 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border ${
                  statusAgent === 'active'
                    ? 'border-sky-300 bg-[#4F46E5] text-white shadow-[0_4px_14px_rgba(79,70,229,0.35)] dark:bg-sky-500'
                    : statusAgent === 'done'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-600 dark:border-emerald-400/40 dark:bg-emerald-500/20 dark:text-emerald-300'
                    : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-white/15 dark:bg-white/10 dark:text-slate-300'
                }`}
              >
                <Bot className="h-5 w-5" />
              </div>

              <p className="relative z-10 truncate text-[13.5px] font-bold text-slate-900 dark:text-white">
                3. AI Vision Agent
              </p>

              {statusAgent === 'done' && (
                <span className="absolute -right-2 -top-2 z-20 flex h-6 w-6 items-center justify-center rounded-full bg-[#10B981] text-white shadow-sm">
                  <Check className="h-3.5 w-3.5 stroke-[3]" />
                </span>
              )}
            </div>
          </div>

          {/* NODE 4: MRZ & CALENDAR */}
          <div
            style={{ left: '69.4%', top: '11.7%', width: '18.6%' }}
            className="absolute -translate-x-1/2 -translate-y-1/2"
          >
            <div
              className={`relative flex h-[60px] w-full items-center gap-3 rounded-2xl border px-3.5 transition-all duration-300 ${towerCardClass(
                statusMrz
              )}`}
            >
              <LiquidTankFill
                status={statusMrz}
                activePct={70}
                tone="cyan"
                reducedMotion={prefersReducedMotion}
              />
              <div className="relative z-10 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200/80 bg-white/80 text-slate-700 dark:border-white/10 dark:bg-white/10 dark:text-white">
                <CalendarCheck2 className="h-4.5 w-4.5" />
              </div>
              <p className="relative z-10 truncate text-[13px] font-bold text-slate-900 dark:text-white">
                4. MRZ &amp; Calendar
              </p>
              {statusMrz === 'done' && (
                <span className="relative z-10 ml-auto flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#10B981] text-white">
                  <Check className="h-3 w-3 stroke-[3]" />
                </span>
              )}
            </div>
          </div>

          {/* NODE 5: SCHOLARO DURATION */}
          <div
            style={{ left: '69.4%', top: '28.7%', width: '18.6%' }}
            className="absolute -translate-x-1/2 -translate-y-1/2"
          >
            <div
              className={`relative flex h-[60px] w-full items-center gap-3 rounded-2xl border px-3.5 transition-all duration-300 ${towerCardClass(
                statusScholaro
              )}`}
            >
              <LiquidTankFill
                status={statusScholaro}
                activePct={72}
                tone="indigo"
                reducedMotion={prefersReducedMotion}
              />
              <div className="relative z-10 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200/80 bg-white/80 text-slate-700 dark:border-white/10 dark:bg-white/10 dark:text-white">
                <GraduationCap className="h-4.5 w-4.5" />
              </div>
              <p className="relative z-10 truncate text-[13px] font-bold text-slate-900 dark:text-white">
                5. Scholaro Duration
              </p>
              {statusScholaro === 'done' && (
                <span className="relative z-10 ml-auto flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#10B981] text-white">
                  <Check className="h-3 w-3 stroke-[3]" />
                </span>
              )}
            </div>
          </div>

          {/* NODE 6: GAP & VALIDITY */}
          <div
            style={{ left: '69.4%', top: '45.7%', width: '18.6%' }}
            className="absolute -translate-x-1/2 -translate-y-1/2"
          >
            <div
              className={`relative flex h-[60px] w-full items-center gap-3 rounded-2xl border px-3.5 transition-all duration-300 ${towerCardClass(
                statusFallback
              )}`}
            >
              <LiquidTankFill
                status={statusFallback}
                activePct={76}
                tone="blue"
                reducedMotion={prefersReducedMotion}
              />
              <div className="relative z-10 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200/80 bg-white/80 text-slate-700 dark:border-white/10 dark:bg-white/10 dark:text-white">
                <ShieldCheck className="h-4.5 w-4.5" />
              </div>
              <p className="relative z-10 truncate text-[13px] font-bold text-slate-900 dark:text-white">
                6. Gap &amp; Validity
              </p>
              {statusFallback === 'done' && (
                <span className="relative z-10 ml-auto flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#10B981] text-white">
                  <Check className="h-3 w-3 stroke-[3]" />
                </span>
              )}
            </div>
          </div>

          {/* NODE 7: REVIEW READY */}
          <div
            style={{ left: '91.4%', top: '28.7%' }}
            className="absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center"
          >
            <motion.div
              animate={
                statusReview === 'done' && !prefersReducedMotion
                  ? { scale: [1, 1.04, 1] }
                  : undefined
              }
              transition={{ duration: 1.4, repeat: Infinity }}
              className={`relative flex h-16 w-16 items-center justify-center rounded-2xl border-2 transition-all duration-300 lg:h-[78px] lg:w-[78px] ${podSquareClass(
                statusReview
              )}`}
            >
              <LiquidTankFill
                status={statusReview}
                activePct={100}
                tone="cyan"
                reducedMotion={prefersReducedMotion}
              />
              <CheckCircle2 className="relative z-10 h-8 w-8 lg:h-9 lg:w-9" />
              {statusReview === 'done' && (
                <span className="absolute -right-2 -top-2 z-20 flex h-6 w-6 items-center justify-center rounded-full bg-[#10B981] text-white shadow-sm">
                  <Check className="h-3.5 w-3.5 stroke-[3]" />
                </span>
              )}
            </motion.div>
            <p className="mt-2.5 text-center text-xs font-bold whitespace-nowrap text-slate-900 dark:text-white">
              7. Review Ready
            </p>
          </div>

          {/* LOWER SECTION: 4 CLEAN ENGINE TANKS (NAMES ONLY + LIQUID FILL ANIMATION) */}
          {subEngines.map((eng) => {
            const Icon = eng.icon;
            const isActive = eng.status === 'active';
            const isDone = eng.status === 'done';
            return (
              <div
                key={eng.id}
                style={{ left: eng.leftPct, top: '83.5%', width: '21.6%' }}
                className="absolute -translate-x-1/2 -translate-y-1/2"
              >
                <div
                  className={`relative flex h-[92px] w-full items-center gap-3.5 rounded-2xl border px-4 transition-all duration-300 ${
                    isActive
                      ? 'border-sky-400/90 bg-white shadow-[0_0_0_4px_rgba(56,189,248,0.14),0_12px_28px_rgba(56,189,248,0.18)] dark:border-sky-400 dark:bg-[#19132B]'
                      : isDone
                      ? 'border-emerald-400/80 bg-white shadow-[0_6px_18px_rgba(16,185,129,0.1)] dark:border-emerald-400/50 dark:bg-[#171224]'
                      : 'border-slate-200/95 bg-white shadow-[0_4px_14px_rgba(15,23,42,0.03)] dark:border-white/12 dark:bg-[#161020]'
                  }`}
                >
                  <LiquidTankFill
                    status={eng.status}
                    activePct={eng.activeFillPct}
                    tone={eng.tone}
                    reducedMotion={prefersReducedMotion}
                  />

                  <div
                    className={`relative z-10 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border ${
                      isActive
                        ? eng.iconTileActive
                        : isDone
                        ? 'border-emerald-200 bg-emerald-50/90 text-emerald-600 dark:border-emerald-400/40 dark:bg-emerald-500/20 dark:text-emerald-300'
                        : 'border-slate-200/90 bg-slate-50 text-slate-600 dark:border-white/10 dark:bg-white/10 dark:text-slate-300'
                    }`}
                  >
                    <Icon className="h-5 w-5" />
                  </div>

                  <p className="relative z-10 truncate text-[13.5px] font-bold text-slate-900 dark:text-white">
                    {eng.title}
                  </p>

                  {isDone && (
                    <span className="relative z-10 ml-auto flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#10B981] text-white">
                      <Check className="h-3 w-3 stroke-[3]" />
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* MOBILE COMPACT 7-STEP PIPELINE + 4 ENGINE TANKS (< md) */}
      <div className="relative z-10 grid grid-cols-1 gap-2.5 md:hidden">
        {mobileSteps.map((ms) => {
          const Icon = ms.icon;
          return (
            <React.Fragment key={ms.num}>
              <div
                className={`relative flex items-center justify-between gap-3 overflow-hidden rounded-xl border px-3.5 py-3 text-xs transition ${towerCardClass(
                  ms.status
                )}`}
              >
                <LiquidTankFill
                  status={ms.status}
                  activePct={ms.fillPct}
                  tone="cyan"
                  reducedMotion={prefersReducedMotion}
                />
                <div className="relative z-10 flex min-w-0 items-center gap-2.5">
                  <Icon className="h-4.5 w-4.5 shrink-0" />
                  <p className="truncate font-bold">
                    {ms.num}. {ms.title}
                  </p>
                </div>
                {ms.status === 'done' && (
                  <span className="relative z-10 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#10B981] text-white">
                    <Check className="h-3 w-3 stroke-[3]" />
                  </span>
                )}
              </div>
              {ms.num === 3 && (
                <div className="grid grid-cols-2 gap-2 pl-2">
                  {subEngines.map((eng) => {
                    const SubIcon = eng.icon;
                    return (
                      <div
                        key={eng.id}
                        className={`relative flex items-center gap-2 overflow-hidden rounded-xl border px-3 py-2.5 text-[11px] ${towerCardClass(
                          eng.status
                        )}`}
                      >
                        <LiquidTankFill
                          status={eng.status}
                          activePct={eng.activeFillPct}
                          tone={eng.tone}
                          reducedMotion={prefersReducedMotion}
                        />
                        <SubIcon className="relative z-10 h-4 w-4 shrink-0" />
                        <span className="relative z-10 truncate font-bold">{eng.title}</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
}
