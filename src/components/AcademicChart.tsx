import React from 'react';
import { ChartSpec } from '../types/paper';

interface AcademicChartProps {
  chart: ChartSpec;
  accentColor?: string;
}

export const AcademicChart: React.FC<AcademicChartProps> = ({
  chart,
  accentColor = '#881337',
}) => {
  const maxVal = Math.max(
    ...chart.points.flatMap((p) => [p.value, p.secondaryValue ?? 0]),
    10
  );
  const niceMax = Math.ceil(maxVal / 20) * 20;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((r) => Math.round(niceMax * r));

  const svgWidth = 640;
  const svgHeight = 270;
  const padLeft = 52;
  const padRight = 24;
  const padTop = 20;
  const padBottom = 46;
  const plotW = svgWidth - padLeft - padRight;
  const plotH = svgHeight - padTop - padBottom;

  const groupWidth = plotW / chart.points.length;
  const hasSecondary = Boolean(chart.secondaryLabel);
  const barW = hasSecondary ? Math.min(28, groupWidth * 0.28) : Math.min(36, groupWidth * 0.42);
  const barGap = 6;

  return (
    <figure className="my-8 py-5 px-5 border-y-2 border-slate-900 bg-white print:bg-white print:border-slate-800 print-avoid-break">
      <figcaption className="mb-3 pb-2 border-b border-slate-200">
        <div
          className="text-sm font-bold font-editorial print:font-academic"
          style={{ color: accentColor }}
        >
          {chart.number}: {chart.title}
        </div>
      </figcaption>

      <div className="w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${svgWidth} ${svgHeight}`}
          className="w-full h-auto max-w-[640px] mx-auto block"
          role="img"
          aria-label={`${chart.number}: ${chart.title}`}
        >
          {/* Horizontal gridlines */}
          {ticks.map((tick) => {
            const y = padTop + plotH - (tick / niceMax) * plotH;
            return (
              <g key={tick}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={svgWidth - padRight}
                  y2={y}
                  stroke="#E7E5E4"
                  strokeWidth="1"
                />
                <text
                  x={padLeft - 8}
                  y={y + 4}
                  textAnchor="end"
                  fill="#57534E"
                  fontSize="11"
                  fontFamily="IBM Plex Mono, monospace"
                >
                  {tick}
                </text>
              </g>
            );
          })}

          {/* Y-axis label */}
          <text
            x={14}
            y={padTop + plotH / 2}
            textAnchor="middle"
            fill="#57534E"
            fontSize="10.5"
            transform={`rotate(-90 14 ${padTop + plotH / 2})`}
            fontFamily="Source Serif 4, Georgia, serif"
          >
            {chart.yAxisLabel}
          </text>

          {/* Axes */}
          <line
            x1={padLeft}
            y1={padTop}
            x2={padLeft}
            y2={padTop + plotH}
            stroke="#A8A29E"
            strokeWidth="1"
          />
          <line
            x1={padLeft}
            y1={padTop + plotH}
            x2={svgWidth - padRight}
            y2={padTop + plotH}
            stroke="#A8A29E"
            strokeWidth="1"
          />

          {/* Bars */}
          {chart.points.map((pt, idx) => {
            const center = padLeft + groupWidth * idx + groupWidth / 2;
            const h1 = (pt.value / niceMax) * plotH;
            const y1 = padTop + plotH - h1;
            const x1 = hasSecondary ? center - barW - barGap / 2 : center - barW / 2;

            const h2 =
              hasSecondary && pt.secondaryValue !== undefined
                ? (pt.secondaryValue / niceMax) * plotH
                : 0;
            const y2 = padTop + plotH - h2;
            const x2 = center + barGap / 2;

            return (
              <g key={pt.label}>
                <rect x={x1} y={y1} width={barW} height={h1} fill={accentColor} rx="1" />
                <text
                  x={x1 + barW / 2}
                  y={y1 - 5}
                  textAnchor="middle"
                  fill="#1C1917"
                  fontSize="10"
                  fontFamily="IBM Plex Mono, monospace"
                >
                  {pt.value}
                </text>

                {hasSecondary && pt.secondaryValue !== undefined && (
                  <>
                    <rect x={x2} y={y2} width={barW} height={h2} fill="#78716C" rx="1" />
                    <text
                      x={x2 + barW / 2}
                      y={y2 - 5}
                      textAnchor="middle"
                      fill="#44403C"
                      fontSize="10"
                      fontFamily="IBM Plex Mono, monospace"
                    >
                      {pt.secondaryValue}
                    </text>
                  </>
                )}

                <text
                  x={center}
                  y={padTop + plotH + 18}
                  textAnchor="middle"
                  fill="#292524"
                  fontSize="10.5"
                  fontFamily="Source Serif 4, Georgia, serif"
                >
                  {pt.label}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Legend */}
      <div className="mt-2 flex flex-wrap items-center justify-center gap-6 text-xs text-slate-700">
        <div className="flex items-center gap-2">
          <span className="inline-block w-3 h-3" style={{ backgroundColor: accentColor }} />
          <span>{chart.primaryLabel}</span>
        </div>
        {chart.secondaryLabel && (
          <div className="flex items-center gap-2">
            <span className="inline-block w-3 h-3 bg-[#64748B]" />
            <span>{chart.secondaryLabel}</span>
          </div>
        )}
      </div>

      <p className="mt-3 text-xs italic text-slate-500 no-indent leading-relaxed">
        {chart.sourceNote}
      </p>
    </figure>
  );
};
