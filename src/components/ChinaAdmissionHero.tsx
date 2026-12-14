import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  CHINA_ADMISSION_PROGRAMMES,
  CHINA_ADMISSION_WORLD_PATHS,
  CHINA_ORIGIN_COUNTRIES,
  CHINA_ORIGIN_FLAG_COLORS,
  CHINA_ORIGIN_FLAG_SVGS,
} from '../data/chinaAdmissionMapData';

interface ChinaAdmissionHeroProps {
  active?: boolean;
}

const CHINA_LON = 116;
const CHINA_LAT = 40;
const CHINA_X = (CHINA_LON + 80) * 3.85;
const CHINA_Y = (52 - CHINA_LAT) * 4 + 8;

const STUDENT_COUNTS = CHINA_ORIGIN_COUNTRIES.map((_, i) => 6 + ((i * 29) % 47));

function projectLonLat(lon: number, lat: number): [number, number] {
  return [(lon + 80) * 3.85, (52 - lat) * 4 + 8];
}

function computeFocusScale(pathD: string): number {
  const nums = pathD.match(/-?\d+(\.\d+)?/g);
  if (!nums || nums.length < 4) return 1.25;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < nums.length - 1; i += 2) {
    const x = Number(nums[i]);
    const y = Number(nums[i + 1]);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const w = maxX - minX;
  const h = maxY - minY;
  const span = Math.max(w, h);
  if (w > 240) return 1.04;
  if (span < 18) return 1.75;
  if (span < 35) return 1.48;
  if (span < 75) return 1.28;
  return 1.14;
}

export function ChinaAdmissionHero({ active = true }: ChinaAdmissionHeroProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const [baseAdmitted, setBaseAdmitted] = useState(0);
  const [extraAdmitted, setExtraAdmitted] = useState(0);
  const [hoveredIdx, setHoveredIdx] = useState(-1);
  const [hoveredCountryName, setHoveredCountryName] = useState<string | null>(null);
  const hoveredRef = useRef(-1);
  hoveredRef.current = hoveredIdx;

  const originIndexByName = useMemo(() => {
    const map = new Map<string, number>();
    CHINA_ORIGIN_COUNTRIES.forEach(([name], idx) => map.set(name, idx));
    return map;
  }, []);

  // Exclude Fiji whose antimeridian polygon draws a horizontal artifact across the map
  const worldCountries = useMemo(() => {
    return CHINA_ADMISSION_WORLD_PATHS.filter(([name]) => name !== 'Fiji').map(([name, d]) => ({
      name,
      d,
      originIdx: originIndexByName.get(name),
      focusScale: computeFocusScale(d),
    }));
  }, [originIndexByName]);

  const routes = useMemo(() => {
    return CHINA_ORIGIN_COUNTRIES.map(([name, lon, lat], i) => {
      const [x, y] = projectLonLat(lon, lat);
      const dist = Math.hypot(CHINA_X - x, CHINA_Y - y);
      const cx = (x + CHINA_X) / 2;
      const cy = Math.max(6, (y + CHINA_Y) / 2 - dist * 0.22);
      const d = `M${x.toFixed(1)} ${y.toFixed(1)} Q${cx.toFixed(1)} ${cy.toFixed(1)} ${CHINA_X} ${CHINA_Y}`;
      const colors = CHINA_ORIGIN_FLAG_COLORS[name] || ['#d62828'];
      return {
        name,
        index: i,
        x,
        y,
        d,
        primaryColor: colors[0],
        colors,
        flagSvg: CHINA_ORIGIN_FLAG_SVGS[name] || '',
      };
    });
  }, []);

  useEffect(() => {
    if (!active) return;

    setBaseAdmitted(0);
    setExtraAdmitted(0);
    setHoveredIdx(-1);
    setHoveredCountryName(null);

    let counterInterval: number | undefined;
    let tickInterval: number | undefined;

    const startCountersTimer = window.setTimeout(() => {
      counterInterval = window.setInterval(() => {
        setBaseAdmitted((prev) => {
          if (prev >= 1248) return prev;
          return Math.min(1248, prev + Math.ceil((1248 - prev) / 14));
        });
      }, 110);
    }, 1000);

    const startTickTimer = window.setTimeout(() => {
      setExtraAdmitted((prev) => (hoveredRef.current >= 0 ? prev : prev + 1));
      tickInterval = window.setInterval(() => {
        setExtraAdmitted((prev) => (hoveredRef.current >= 0 ? prev : prev + 1));
      }, 2600);
    }, 4500);

    return () => {
      window.clearTimeout(startCountersTimer);
      window.clearTimeout(startTickTimer);
      if (counterInterval !== undefined) window.clearInterval(counterInterval);
      if (tickInterval !== undefined) window.clearInterval(tickInterval);
    };
  }, [active]);

  const syncPointerTarget = (e: React.PointerEvent<SVGSVGElement>) => {
    const target = e.target as Element | null;
    const rawIdx = target?.getAttribute?.('data-i');
    const rawCountry = target?.getAttribute?.('data-country');
    const nextIdx = rawIdx == null ? -1 : Number(rawIdx);
    const resolvedIdx = Number.isNaN(nextIdx) ? -1 : nextIdx;
    const resolvedName =
      rawCountry ||
      (resolvedIdx >= 0 ? CHINA_ORIGIN_COUNTRIES[resolvedIdx]?.[0] || null : null);

    if (resolvedIdx !== hoveredIdx) {
      setHoveredIdx(resolvedIdx);
    }
    if (resolvedName !== hoveredCountryName) {
      setHoveredCountryName(resolvedName);
    }
  };

  const clearHover = () => {
    setHoveredIdx(-1);
    setHoveredCountryName(null);
  };

  const hoveredRoute = hoveredIdx >= 0 ? routes[hoveredIdx] : null;
  const focusedCountry = useMemo(
    () =>
      hoveredCountryName
        ? worldCountries.find((c) => c.name === hoveredCountryName) || null
        : null,
    [hoveredCountryName, worldCountries]
  );

  return (
    <section
      aria-label="Students admitted to China from 33 countries"
      className="ca-hero flex min-h-[56vh] w-full flex-col text-[var(--ca-ink)]"
    >
      <div className="ca-stage ca-play w-full flex-1">
        <div className={`ca-info${hoveredRoute ? ' on' : ''}`}>
          {hoveredRoute && (
            <>
              <img className="ca-fl" alt="" src={hoveredRoute.flagSvg} />
              <b>{hoveredRoute.name}</b>
              <span
                style={{
                  fontSize: 17,
                  fontWeight: 800,
                  color: hoveredRoute.primaryColor,
                }}
              >
                {STUDENT_COUNTS[hoveredRoute.index]}
              </span>{' '}
              students admitted
              <br />
              <span style={{ color: 'var(--ca-mut)' }}>
                Top programme:{' '}
                {CHINA_ADMISSION_PROGRAMMES[hoveredRoute.index % CHINA_ADMISSION_PROGRAMMES.length]}
              </span>
            </>
          )}
        </div>

        <svg
          viewBox="0 0 800 340"
          preserveAspectRatio="xMidYMid meet"
          aria-label="Students from 33 countries travelling to China"
          className={`my-auto h-auto max-h-[calc(100vh-16rem)] w-full${hoveredCountryName ? ' ca-map-dim' : ''}`}
          onPointerMove={syncPointerTarget}
          onPointerDown={syncPointerTarget}
          onPointerLeave={clearHover}
        >
          <defs>
            {routes.map((rt) => (
              <React.Fragment key={`defs-${rt.index}`}>
                <pattern
                  id={`ca-cg-${uid}-${rt.index}`}
                  width="1"
                  height="1"
                  viewBox="0 0 3 2"
                  preserveAspectRatio="none"
                >
                  <rect width="3" height="2" fill={rt.primaryColor} />
                  <image href={rt.flagSvg} width="3" height="2" preserveAspectRatio="none" />
                </pattern>
                <linearGradient
                  id={`ca-lg-${uid}-${rt.index}`}
                  gradientUnits="userSpaceOnUse"
                  x1={rt.x}
                  y1={rt.y}
                  x2={CHINA_X}
                  y2={CHINA_Y}
                >
                  {rt.colors.map((stopColor, j) => (
                    <stop
                      key={j}
                      offset={rt.colors.length > 1 ? j / (rt.colors.length - 1) : 0}
                      stopColor={stopColor}
                    />
                  ))}
                </linearGradient>
              </React.Fragment>
            ))}
          </defs>

          {/* Clean solid country polygons (no dot pattern) */}
          {worldCountries.map((country, pathIdx) => {
            const isChina = country.name === 'China';
            const isOrigin = country.originIdx !== undefined;
            const isFocused = hoveredCountryName === country.name;

            return (
              <path
                key={`wd-${pathIdx}-${country.name}`}
                className="ca-cty"
                data-i={isOrigin ? country.originIdx : undefined}
                data-country={country.name}
                d={country.d}
                fill={isChina ? 'var(--ca-china)' : 'var(--ca-land)'}
                style={{
                  cursor: 'pointer',
                  stroke: isChina ? 'var(--ca-china-stroke)' : undefined,
                  opacity: isFocused ? 0 : undefined,
                }}
              />
            );
          })}

          {/* Curved trajectories, origin markers, moving beads, and destination ripples */}
          {routes.map((rt) => {
            const isHot = hoveredIdx === rt.index;
            return (
              <React.Fragment key={`rt-${rt.index}`}>
                <path
                  className={`ca-rt${isHot ? ' hotr' : ''}`}
                  pathLength={1}
                  style={
                    {
                      '--d': rt.index,
                      stroke: `url(#ca-lg-${uid}-${rt.index})`,
                    } as React.CSSProperties
                  }
                  d={rt.d}
                />
                <circle
                  className="ca-od"
                  style={{ '--d': rt.index, fill: rt.primaryColor } as React.CSSProperties}
                  cx={rt.x}
                  cy={rt.y}
                  r={2.1}
                />
                <circle
                  data-i={rt.index}
                  data-country={rt.name}
                  cx={rt.x}
                  cy={rt.y}
                  r={10}
                  fill="transparent"
                  style={{ cursor: 'pointer', pointerEvents: 'all' }}
                />
                <circle r={1.9} fill={rt.primaryColor} stroke="#fff" strokeWidth={0.55}>
                  <animateMotion
                    dur="2.4s"
                    begin={`${(rt.index * 0.1 + 1).toFixed(1)}s`}
                    repeatCount="indefinite"
                    path={rt.d}
                  />
                </circle>
                <circle
                  cx={CHINA_X}
                  cy={CHINA_Y}
                  r={0}
                  fill="none"
                  stroke={rt.primaryColor}
                  strokeWidth={1.3}
                  opacity={0}
                >
                  <animate
                    attributeName="r"
                    values="0;16;16"
                    keyTimes="0;.3;1"
                    dur="2.4s"
                    begin={`${(rt.index * 0.1 + 3.4).toFixed(1)}s`}
                    repeatCount="indefinite"
                  />
                  <animate
                    attributeName="opacity"
                    values=".9;0;0"
                    keyTimes="0;.3;1"
                    dur="2.4s"
                    begin={`${(rt.index * 0.1 + 3.4).toFixed(1)}s`}
                    repeatCount="indefinite"
                  />
                </circle>
              </React.Fragment>
            );
          })}

          {/* Hovered country pop-forward focus layer (renders in front of map & trajectories) */}
          {focusedCountry && (
            <path
              key={`focus-${focusedCountry.name}`}
              className="ca-cty-focus"
              d={focusedCountry.d}
              fill={
                focusedCountry.originIdx !== undefined
                  ? `url(#ca-cg-${uid}-${focusedCountry.originIdx})`
                  : focusedCountry.name === 'China'
                  ? 'rgba(214, 40, 40, 0.38)'
                  : '#dbe4f0'
              }
              stroke={
                focusedCountry.originIdx !== undefined
                  ? routes[focusedCountry.originIdx]?.primaryColor || 'var(--ca-red)'
                  : focusedCountry.name === 'China'
                  ? 'var(--ca-red)'
                  : '#475569'
              }
              strokeWidth={1.6}
              style={
                {
                  '--ca-focus-scale': focusedCountry.focusScale,
                } as React.CSSProperties
              }
            />
          )}

          {/* China arrival beacon (no text label) */}
          <circle
            className="ca-pulse"
            style={{ '--d': 0 } as React.CSSProperties}
            cx={CHINA_X}
            cy={CHINA_Y}
            r={10}
          />
          <circle
            className="ca-pulse"
            style={{ '--d': 1 } as React.CSSProperties}
            cx={CHINA_X}
            cy={CHINA_Y}
            r={10}
          />
          <circle cx={CHINA_X} cy={CHINA_Y} r={6} fill="#d62828" />
        </svg>

        <div className="mt-2 mb-1 flex justify-center text-base font-semibold tabular-nums sm:text-lg">
          <span>
            Students admitted{' '}
            <b className="text-[30px] text-[var(--ca-red)] sm:text-[36px]">
              {(baseAdmitted + extraAdmitted).toLocaleString()}
            </b>
          </span>
        </div>
      </div>
    </section>
  );
}
