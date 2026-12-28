import React, { useEffect, useId, useMemo, useState } from 'react';
import {
  CHINA_ADMISSION_PROGRAMMES,
  CHINA_ADMISSION_WORLD_PATHS,
  CHINA_ORIGIN_COUNTRIES,
  CHINA_ORIGIN_FLAG_COLORS,
  CHINA_ORIGIN_FLAG_SVGS,
} from '../data/chinaAdmissionMapData';

interface ChinaAdmissionHeroProps {
  active?: boolean;
  totalStudentsCount?: number | null;
}

interface ChinaUniversityHub {
  id: string;
  city: string;
  province: string;
  university: string;
  lon: number;
  lat: number;
}

const CHINA_UNIVERSITY_HUBS: ChinaUniversityHub[] = [
  { id: 'beijing', city: 'Beijing', province: 'Beijing', university: 'Tsinghua & Peking Univ.', lon: 116.4, lat: 39.9 },
  { id: 'shanghai', city: 'Shanghai', province: 'Shanghai', university: 'Fudan & SJTU', lon: 121.5, lat: 31.2 },
  { id: 'guangzhou', city: 'Guangzhou', province: 'Guangdong', university: 'Sun Yat-sen Univ.', lon: 113.3, lat: 23.1 },
  { id: 'guilin', city: 'Guilin', province: 'Guangxi', university: 'Guilin Univ. of Electronic Tech.', lon: 110.3, lat: 25.3 },
  { id: 'wuhan', city: 'Wuhan', province: 'Hubei', university: 'Wuhan Univ. & HUST', lon: 114.3, lat: 30.6 },
  { id: 'nanjing', city: 'Nanjing', province: 'Jiangsu', university: 'Nanjing Univ.', lon: 118.8, lat: 32.1 },
  { id: 'hangzhou', city: 'Hangzhou', province: 'Zhejiang', university: 'Zhejiang Univ.', lon: 120.2, lat: 30.0 },
  { id: 'chengdu', city: 'Chengdu', province: 'Sichuan', university: 'Sichuan Univ.', lon: 104.1, lat: 30.7 },
  { id: 'xian', city: "Xi'an", province: 'Shaanxi', university: "Xi'an Jiaotong Univ.", lon: 108.9, lat: 34.3 },
  { id: 'shenyang', city: 'Shenyang', province: 'Liaoning', university: 'Northeastern Univ.', lon: 123.4, lat: 41.8 },
  { id: 'jinan', city: 'Jinan', province: 'Shandong', university: 'Shandong Univ.', lon: 117.0, lat: 36.7 },
  { id: 'xiamen', city: 'Xiamen', province: 'Fujian', university: 'Xiamen Univ.', lon: 118.1, lat: 24.5 },
  { id: 'changsha', city: 'Changsha', province: 'Hunan', university: 'Central South Univ.', lon: 112.9, lat: 28.2 },
  { id: 'kunming', city: 'Kunming', province: 'Yunnan', university: 'Yunnan Univ.', lon: 102.7, lat: 25.0 },
  { id: 'lanzhou', city: 'Lanzhou', province: 'Gansu', university: 'Lanzhou Univ.', lon: 103.8, lat: 36.1 },
  { id: 'urumqi', city: 'Urumqi', province: 'Xinjiang', university: 'Xinjiang Univ.', lon: 87.6, lat: 43.8 },
  { id: 'hohhot', city: 'Hohhot', province: 'Inner Mongolia', university: 'Inner Mongolia Univ.', lon: 111.7, lat: 40.8 },
  { id: 'guiyang', city: 'Guiyang', province: 'Guizhou', university: 'Guizhou Univ.', lon: 106.7, lat: 26.6 },
];

const PROJECTED_UNIVERSITY_HUBS = CHINA_UNIVERSITY_HUBS.map((hub) => {
  const [x, y] = projectLonLat(hub.lon, hub.lat);
  return { ...hub, x, y };
});

const STUDENT_COUNTS = CHINA_ORIGIN_COUNTRIES.map((_, i) => 6 + ((i * 29) % 47));
const MAP_SHOW_FLAGS_STORAGE_KEY = 'china_admission_map_show_all_flags';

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

interface ConflictMatchup {
  id: string;
  aName: string;
  aLabel: string;
  ax: number;
  ay: number;
  bName: string;
  bLabel: string;
  bx: number;
  by: number;
  era: string;
  ongoing?: boolean;
}

const CONFLICT_MATCHUPS: ConflictMatchup[] = [
  {
    id: 'ru-ua',
    aName: 'Russia',
    aLabel: 'Russia',
    ax: 492,
    ay: 18,
    bName: 'Ukraine',
    bLabel: 'Ukraine',
    bx: 428,
    by: 22,
    era: '2014–Present · Ongoing',
    ongoing: true,
  },
  {
    id: 'ir-il',
    aName: 'Iran',
    aLabel: 'Iran',
    ax: 515,
    ay: 86,
    bName: 'Israel',
    bLabel: 'Israel',
    bx: 443,
    by: 90,
    era: '2024–Present · Ongoing',
    ongoing: true,
  },
  {
    id: 'in-pk',
    aName: 'India',
    aLabel: 'India',
    ax: 627,
    ay: 132,
    bName: 'Pakistan',
    bLabel: 'Pakistan',
    bx: 573,
    by: 94,
    era: '1947–1999 · Historic',
  },
  {
    id: 'de-ru',
    aName: 'Germany',
    aLabel: 'Germany',
    ax: 348,
    ay: 15,
    bName: 'Russia',
    bLabel: 'Russia',
    bx: 490,
    by: 18,
    era: '1941–1945 · WWII',
  },
  {
    id: 'ir-iq',
    aName: 'Iran',
    aLabel: 'Iran',
    ax: 522,
    ay: 88,
    bName: 'Iraq',
    bLabel: 'Iraq',
    bx: 476,
    by: 83,
    era: '1980–1988 · Historic',
  },
  {
    id: 'cn-vn',
    aName: 'China',
    aLabel: 'China',
    ax: 706,
    ay: 80,
    bName: 'Vietnam',
    bLabel: 'Vietnam',
    bx: 715,
    by: 152,
    era: '1979 · Historic',
  },
  {
    id: 'sa-ye',
    aName: 'Saudi Arabia',
    aLabel: 'Saudi Arabia',
    ax: 482,
    ay: 119,
    bName: 'Yemen',
    bLabel: 'Yemen',
    bx: 495,
    by: 153,
    era: '2015–Present · Ongoing',
    ongoing: true,
  },
  {
    id: 'tr-gr',
    aName: 'Turkey',
    aLabel: 'Turkey',
    ax: 444,
    ay: 60,
    bName: 'Greece',
    bLabel: 'Greece',
    bx: 401,
    by: 63,
    era: '1919–1922 · Historic',
  },
  {
    id: 'sd-ss',
    aName: 'Sudan',
    aLabel: 'Sudan',
    ax: 424,
    ay: 154,
    bName: 'S. Sudan',
    bLabel: 'South Sudan',
    bx: 422,
    by: 185,
    era: '2011–2012 · Modern',
  },
  {
    id: 'dz-ma',
    aName: 'Algeria',
    aLabel: 'Algeria',
    ax: 314,
    ay: 104,
    bName: 'Morocco',
    bLabel: 'Morocco',
    bx: 273,
    by: 101,
    era: '1963 · Sand War',
  },
];

function clamp(val: number, min: number, max: number) {
  return Math.max(min, Math.min(max, val));
}

function buildBattleGeometry(c: ConflictMatchup) {
  const dx = c.bx - c.ax;
  const dy = c.by - c.ay;
  const dist = Math.max(18, Math.hypot(dx, dy));
  const ux = dx / dist;
  const uy = dy / dist;
  // Normal pointing roughly upward in SVG coordinates (smaller y)
  let nx = -uy;
  let ny = ux;
  if (ny > 0) {
    nx = -nx;
    ny = -ny;
  }

  const midX = (c.ax + c.bx) / 2;
  const midY = (c.ay + c.by) / 2;
  const highArch = Math.max(24, dist * 0.48);
  const midArch = Math.max(14, dist * 0.28);

  const mAbCx = midX + nx * highArch;
  const mAbCy = clamp(midY + ny * highArch, 6, 330);

  const mBaCx = midX - nx * (highArch * 0.72);
  const mBaCy = clamp(midY - ny * (highArch * 0.72), 6, 332);

  const cannonAbCx = midX + nx * midArch;
  const cannonAbCy = clamp(midY + ny * midArch, 8, 332);

  const cannonBaCx = midX - nx * (midArch * 0.85);
  const cannonBaCy = clamp(midY - ny * (midArch * 0.85), 8, 332);

  // Offset tracer lines slightly apart so two-way gunfire streams don't overlap
  const tOff = 2.4;
  const tracerAB = `M${(c.ax + nx * tOff).toFixed(1)} ${(c.ay + ny * tOff).toFixed(1)} L${(c.bx + nx * tOff).toFixed(1)} ${(c.by + ny * tOff).toFixed(1)}`;
  const tracerBA = `M${(c.bx - nx * tOff).toFixed(1)} ${(c.by - ny * tOff).toFixed(1)} L${(c.ax - nx * tOff).toFixed(1)} ${(c.ay - ny * tOff).toFixed(1)}`;

  // Steep dive-bombing paths coming from high altitude onto both countries
  const bombDropBX = clamp(c.bx - ux * 16 - 8, 12, 788);
  const bombDropBY = clamp(c.by - 36, 4, 300);
  const bombDropAX = clamp(c.ax + ux * 16 + 8, 12, 788);
  const bombDropAY = clamp(c.ay - 36, 4, 300);

  // Smart label placement pushing A & B tags outward from crossfire
  const labelAX = clamp(c.ax - ux * 26, 46, 754);
  const labelAY = clamp(c.ay + (c.ay <= c.by ? (c.ay > 38 ? -20 : 22) : 20), 14, 326);
  const labelBX = clamp(c.bx + ux * 26, 46, 754);
  const labelBY = clamp(
    c.by + (c.by >= c.ay ? (c.by < 306 ? 20 : -20) : c.by > 38 ? -20 : 22),
    14,
    326
  );

  return {
    ux,
    uy,
    missileAB: `M${c.ax} ${c.ay} Q${mAbCx.toFixed(1)} ${mAbCy.toFixed(1)} ${c.bx} ${c.by}`,
    missileBA: `M${c.bx} ${c.by} Q${mBaCx.toFixed(1)} ${mBaCy.toFixed(1)} ${c.ax} ${c.ay}`,
    cannonAB: `M${(c.ax + ux * 6).toFixed(1)} ${(c.ay + uy * 6).toFixed(1)} Q${cannonAbCx.toFixed(1)} ${cannonAbCy.toFixed(1)} ${c.bx} ${c.by}`,
    cannonBA: `M${(c.bx - ux * 6).toFixed(1)} ${(c.by - uy * 6).toFixed(1)} Q${cannonBaCx.toFixed(1)} ${cannonBaCy.toFixed(1)} ${c.ax} ${c.ay}`,
    bombB: `M${bombDropBX.toFixed(1)} ${bombDropBY.toFixed(1)} Q${((bombDropBX + c.bx) / 2).toFixed(1)} ${bombDropBY.toFixed(1)} ${c.bx} ${c.by}`,
    bombA: `M${bombDropAX.toFixed(1)} ${bombDropAY.toFixed(1)} Q${((bombDropAX + c.ax) / 2).toFixed(1)} ${bombDropAY.toFixed(1)} ${c.ax} ${c.ay}`,
    tracerAB,
    tracerBA,
    labelAX,
    labelAY,
    labelBX,
    labelBY,
    angleAdeg: (Math.atan2(dy, dx) * 180) / Math.PI,
    angleBdeg: (Math.atan2(-dy, -dx) * 180) / Math.PI,
  };
}

export function ChinaAdmissionHero({
  active = true,
  totalStudentsCount = null,
}: ChinaAdmissionHeroProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const [showAllFlags, setShowAllFlags] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(MAP_SHOW_FLAGS_STORAGE_KEY) === 'on';
    } catch {
      return false;
    }
  });
  const [battleMode, setBattleMode] = useState(false);
  const [conflictIdx, setConflictIdx] = useState(0);
  const [battlePaused, setBattlePaused] = useState(false);
  const [hoveredIdx, setHoveredIdx] = useState(-1);
  const [hoveredHubId, setHoveredHubId] = useState<string | null>(null);
  const [hoveredCountryName, setHoveredCountryName] = useState<string | null>(null);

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
    const hubCount = PROJECTED_UNIVERSITY_HUBS.length;
    return CHINA_ORIGIN_COUNTRIES.map(([name, lon, lat], i) => {
      const [x, y] = projectLonLat(lon, lat);
      // Spread routes evenly across all major Chinese province university hubs
      const hub = PROJECTED_UNIVERSITY_HUBS[(i * 7 + 3) % hubCount];
      const dist = Math.hypot(hub.x - x, hub.y - y);
      const cx = (x + hub.x) / 2;
      const cy = Math.max(6, (y + hub.y) / 2 - dist * 0.21);
      const d = `M${x.toFixed(1)} ${y.toFixed(1)} Q${cx.toFixed(1)} ${cy.toFixed(1)} ${hub.x.toFixed(1)} ${hub.y.toFixed(1)}`;
      const colors = CHINA_ORIGIN_FLAG_COLORS[name] || ['#d62828'];
      return {
        name,
        index: i,
        x,
        y,
        dest: hub,
        d,
        primaryColor: colors[0],
        colors,
        flagSvg: CHINA_ORIGIN_FLAG_SVGS[name] || '',
      };
    });
  }, []);

  useEffect(() => {
    if (!active) return;
    setHoveredIdx(-1);
    setHoveredHubId(null);
    setHoveredCountryName(null);
  }, [active]);

  useEffect(() => {
    if (!battleMode || battlePaused) return;
    const timer = window.setInterval(() => {
      setConflictIdx((prev) => (prev + 1) % CONFLICT_MATCHUPS.length);
    }, 6500);
    return () => window.clearInterval(timer);
  }, [battleMode, battlePaused]);

  const activeConflict = CONFLICT_MATCHUPS[conflictIdx] || CONFLICT_MATCHUPS[0];
  const battleGeo = useMemo(() => buildBattleGeometry(activeConflict), [activeConflict]);

  const handleToggleAllFlags = (nextOn: boolean) => {
    setShowAllFlags(nextOn);
    try {
      window.localStorage.setItem(MAP_SHOW_FLAGS_STORAGE_KEY, nextOn ? 'on' : 'off');
    } catch {
      // ignore storage errors
    }
  };

  const handleToggleBattleMode = () => {
    setBattleMode((prev) => {
      const next = !prev;
      if (next) {
        setHoveredIdx(-1);
        setHoveredHubId(null);
        setHoveredCountryName(null);
        setBattlePaused(false);
      }
      return next;
    });
  };

  const syncPointerTarget = (e: React.PointerEvent<SVGSVGElement>) => {
    if (battleMode) return;
    const target = e.target as Element | null;
    const rawHubId = target?.getAttribute?.('data-hub');
    if (rawHubId) {
      if (rawHubId !== hoveredHubId) setHoveredHubId(rawHubId);
      if (hoveredIdx !== -1) setHoveredIdx(-1);
      if (hoveredCountryName !== 'China') setHoveredCountryName('China');
      return;
    }
    const rawIdx = target?.getAttribute?.('data-i');
    const rawCountry = target?.getAttribute?.('data-country');
    const nextIdx = rawIdx == null ? -1 : Number(rawIdx);
    const resolvedIdx = Number.isNaN(nextIdx) ? -1 : nextIdx;
    const resolvedName =
      rawCountry ||
      (resolvedIdx >= 0 ? CHINA_ORIGIN_COUNTRIES[resolvedIdx]?.[0] || null : null);

    if (hoveredHubId !== null) setHoveredHubId(null);
    if (resolvedIdx !== hoveredIdx) {
      setHoveredIdx(resolvedIdx);
    }
    if (resolvedName !== hoveredCountryName) {
      setHoveredCountryName(resolvedName);
    }
  };

  const clearHover = () => {
    setHoveredIdx(-1);
    setHoveredHubId(null);
    setHoveredCountryName(null);
  };

  const hoveredRoute = !battleMode && hoveredIdx >= 0 ? routes[hoveredIdx] : null;
  const hoveredHub = useMemo(
    () =>
      !battleMode && hoveredHubId
        ? PROJECTED_UNIVERSITY_HUBS.find((h) => h.id === hoveredHubId) || null
        : null,
    [battleMode, hoveredHubId]
  );
  const focusedCountry = useMemo(
    () =>
      !battleMode && hoveredCountryName
        ? worldCountries.find((c) => c.name === hoveredCountryName) || null
        : null,
    [battleMode, hoveredCountryName, worldCountries]
  );

  return (
    <section
      aria-label="Students admitted to China from 33 countries"
      className="ca-hero flex min-h-[56vh] w-full flex-col text-[var(--ca-ink)]"
    >
      <div className="ca-stage ca-play w-full flex-1">
        <div
          className="absolute left-3.5 top-3.5 z-[3] inline-flex items-center gap-1 rounded-xl border border-[var(--ca-line)] bg-[var(--ca-card)]/95 p-1 shadow-sm backdrop-blur-sm"
          role="group"
          aria-label="Country flags display and conflict animation toggle"
        >
          <button
            type="button"
            onClick={handleToggleBattleMode}
            aria-pressed={battleMode}
            title={battleMode ? 'Exit conflict VFX mode' : 'Play fun virtual conflict VFX mode'}
            className={`inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-bold transition-all ${
              battleMode
                ? 'bg-gradient-to-r from-red-600 to-amber-500 text-white shadow-xs'
                : 'text-[var(--ca-mut)] hover:bg-[var(--ca-land)] hover:text-[var(--ca-ink)]'
            }`}
          >
            <svg
              viewBox="0 0 16 16"
              className="h-3 w-3 shrink-0"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M13.5 2.5 8 8m0 0-3.5 3.5M8 8l-2-2m7.5-3.5-2.5.5-.5 2.5" />
              <path d="M2.5 2.5 8 8m0 0 3.5 3.5M8 8l2-2M2.5 2.5l2.5.5.5 2.5" />
              <path d="M3.5 10.5 5.5 12.5M12.5 10.5 10.5 12.5" />
            </svg>
            Flags
          </button>
          <button
            type="button"
            onClick={() => handleToggleAllFlags(true)}
            aria-pressed={showAllFlags}
            className={`cursor-pointer whitespace-nowrap shrink-0 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
              showAllFlags
                ? 'bg-[var(--ca-red)] text-white shadow-xs'
                : 'text-[var(--ca-ink)] hover:bg-[var(--ca-land)]'
            }`}
          >
            On
          </button>
          <button
            type="button"
            onClick={() => handleToggleAllFlags(false)}
            aria-pressed={!showAllFlags}
            className={`cursor-pointer whitespace-nowrap shrink-0 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
              !showAllFlags
                ? 'bg-[var(--ca-red)] text-white shadow-xs'
                : 'text-[var(--ca-ink)] hover:bg-[var(--ca-land)]'
            }`}
          >
            Off
          </button>
        </div>

        {battleMode && (
          <div className="absolute right-3.5 top-3.5 z-[3] flex items-center gap-2 rounded-xl border border-[var(--ca-line)] bg-[var(--ca-card)]/95 px-2.5 py-1.5 shadow-sm backdrop-blur-sm">
            <div className="flex flex-col">
              <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--ca-mut)]">
                <span
                  className={`inline-block h-1.5 w-1.5 rounded-full ${
                    activeConflict.ongoing ? 'animate-pulse bg-red-500' : 'bg-amber-500'
                  }`}
                />
                <span className="whitespace-nowrap">{activeConflict.era}</span>
              </div>
              <div className="flex items-center gap-1.5 text-xs font-bold whitespace-nowrap">
                <span className="inline-flex items-center gap-1 text-red-500">
                  <span className="h-2 w-2 rounded-full bg-red-500" />
                  {activeConflict.aLabel}
                </span>
                <span className="text-[10px] font-extrabold text-[var(--ca-mut)]">VS</span>
                <span className="inline-flex items-center gap-1 text-sky-500">
                  <span className="h-2 w-2 rounded-full bg-sky-500" />
                  {activeConflict.bLabel}
                </span>
              </div>
            </div>

            <div className="ml-1 flex items-center gap-1 border-l border-[var(--ca-line)] pl-2">
              <button
                type="button"
                onClick={() =>
                  setConflictIdx(
                    (prev) => (prev - 1 + CONFLICT_MATCHUPS.length) % CONFLICT_MATCHUPS.length
                  )
                }
                aria-label="Previous conflict"
                className="cursor-pointer rounded-md px-1.5 py-0.5 text-xs font-bold text-[var(--ca-ink)] hover:bg-[var(--ca-land)]"
              >
                ‹
              </button>
              <span className="min-w-[30px] text-center text-[11px] font-semibold tabular-nums text-[var(--ca-mut)]">
                {conflictIdx + 1}/{CONFLICT_MATCHUPS.length}
              </span>
              <button
                type="button"
                onClick={() => setConflictIdx((prev) => (prev + 1) % CONFLICT_MATCHUPS.length)}
                aria-label="Next conflict"
                className="cursor-pointer rounded-md px-1.5 py-0.5 text-xs font-bold text-[var(--ca-ink)] hover:bg-[var(--ca-land)]"
              >
                ›
              </button>
              <button
                type="button"
                onClick={() => setBattlePaused((p) => !p)}
                aria-label={battlePaused ? 'Resume auto cycle' : 'Pause auto cycle'}
                title={battlePaused ? 'Resume auto-switch' : 'Pause on this conflict'}
                className="cursor-pointer rounded-md px-1.5 py-0.5 text-[11px] font-semibold text-[var(--ca-mut)] hover:bg-[var(--ca-land)] hover:text-[var(--ca-ink)]"
              >
                {battlePaused ? '▶' : '❚❚'}
              </button>
              <button
                type="button"
                onClick={() => setBattleMode(false)}
                aria-label="Close battle animation"
                title="Back to student map"
                className="cursor-pointer rounded-md px-1.5 py-0.5 text-xs font-bold text-[var(--ca-mut)] hover:bg-red-500/15 hover:text-red-500"
              >
                ×
              </button>
            </div>
          </div>
        )}

        <div className={`ca-info${hoveredRoute || hoveredHub ? ' on' : ''}`}>
          {hoveredHub ? (
            <>
              <b>
                {hoveredHub.city}, {hoveredHub.province}
              </b>
              <br />
              <span style={{ color: 'var(--ca-mut)' }}>
                {hoveredHub.university} ·{' '}
                {routes.filter((r) => r.dest.id === hoveredHub.id).length} origin
                {routes.filter((r) => r.dest.id === hoveredHub.id).length === 1 ? '' : 's'}
              </span>
            </>
          ) : (
            hoveredRoute && (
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
                <br />
                <span style={{ color: 'var(--ca-mut)' }}>
                  {hoveredRoute.dest.university} · {hoveredRoute.dest.city},{' '}
                  {hoveredRoute.dest.province}
                </span>
              </>
            )
          )}
        </div>

        <svg
          viewBox="0 0 800 340"
          preserveAspectRatio="xMidYMid meet"
          aria-label={
            battleMode
              ? `Virtual battle animation between ${activeConflict.aLabel} and ${activeConflict.bLabel}`
              : 'Students from 33 countries travelling to China'
          }
          className={`my-auto h-auto max-h-[calc(100vh-16rem)] w-full${hoveredCountryName && !battleMode ? ' ca-map-dim' : ''}`}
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
                  x2={rt.dest.x}
                  y2={rt.dest.y}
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

            <radialGradient id={`ca-blast-${uid}`} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="1" />
              <stop offset="35%" stopColor="#fde047" stopOpacity="0.95" />
              <stop offset="72%" stopColor="#f97316" stopOpacity="0.7" />
              <stop offset="100%" stopColor="#ef4444" stopOpacity="0" />
            </radialGradient>
            <radialGradient id={`ca-blast-cyan-${uid}`} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="1" />
              <stop offset="35%" stopColor="#bae6fd" stopOpacity="0.95" />
              <stop offset="72%" stopColor="#0ea5e9" stopOpacity="0.68" />
              <stop offset="100%" stopColor="#0284c7" stopOpacity="0" />
            </radialGradient>
            <filter id={`ca-vfx-glow-${uid}`} x="-40%" y="-40%" width="180%" height="180%">
              <feGaussianBlur stdDeviation="2.2" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {/* Country polygons (solid, flag-filled, or conflict combatants) */}
          {worldCountries.map((country, pathIdx) => {
            const isChina = country.name === 'China';
            const isOrigin = country.originIdx !== undefined;
            const isFocused = !battleMode && hoveredCountryName === country.name;
            const isCombatA = battleMode && country.name === activeConflict.aName;
            const isCombatB = battleMode && country.name === activeConflict.bName;
            const showOriginFlag = !battleMode && showAllFlags && isOrigin;

            let fillValue = 'var(--ca-land)';
            if (battleMode) {
              if (isCombatA) fillValue = 'rgba(239, 68, 68, 0.34)';
              else if (isCombatB) fillValue = 'rgba(14, 165, 233, 0.34)';
              else if (showAllFlags && isOrigin) fillValue = `url(#ca-cg-${uid}-${country.originIdx})`;
            } else if (isChina) {
              fillValue = 'var(--ca-china)';
            } else if (showOriginFlag) {
              fillValue = `url(#ca-cg-${uid}-${country.originIdx})`;
            }

            return (
              <path
                key={`wd-${pathIdx}-${country.name}`}
                className={`ca-cty${isCombatA || isCombatB ? ' ca-battle-country' : ''}`}
                data-i={isOrigin ? country.originIdx : undefined}
                data-country={country.name}
                d={country.d}
                fill={fillValue}
                style={{
                  cursor: battleMode ? 'default' : 'pointer',
                  stroke: isCombatA
                    ? '#ef4444'
                    : isCombatB
                    ? '#0ea5e9'
                    : !battleMode && isChina
                    ? 'var(--ca-china-stroke)'
                    : showOriginFlag
                    ? routes[country.originIdx!]?.primaryColor || 'var(--ca-land-stroke)'
                    : undefined,
                  strokeWidth: isCombatA || isCombatB ? 1.35 : showOriginFlag ? 0.75 : undefined,
                  opacity: isFocused
                    ? 0
                    : battleMode && !isCombatA && !isCombatB
                    ? 0.45
                    : undefined,
                }}
              />
            );
          })}

          {/* Normal China admission routes when Battle Mode is off */}
          {!battleMode && (
            <>
              {routes.map((rt) => {
                const isHot = hoveredIdx === rt.index || hoveredHubId === rt.dest.id;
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
                      cx={rt.dest.x}
                      cy={rt.dest.y}
                      r={0}
                      fill="none"
                      stroke={rt.primaryColor}
                      strokeWidth={1.1}
                      opacity={0}
                    >
                      <animate
                        attributeName="r"
                        values="0;9;9"
                        keyTimes="0;.35;1"
                        dur="2.4s"
                        begin={`${(rt.index * 0.1 + 3.4).toFixed(1)}s`}
                        repeatCount="indefinite"
                      />
                      <animate
                        attributeName="opacity"
                        values=".85;0;0"
                        keyTimes="0;.35;1"
                        dur="2.4s"
                        begin={`${(rt.index * 0.1 + 3.4).toFixed(1)}s`}
                        repeatCount="indefinite"
                      />
                    </circle>
                  </React.Fragment>
                );
              })}

              {/* Hovered country pop-forward focus layer */}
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

              {/* China province university arrival beacons */}
              {PROJECTED_UNIVERSITY_HUBS.map((hub, hIdx) => {
                const isHubHot =
                  hoveredHubId === hub.id || hoveredRoute?.dest.id === hub.id;
                return (
                  <React.Fragment key={`hub-${hub.id}`}>
                    <circle
                      className="ca-pulse"
                      style={{ '--d': hIdx % 3 } as React.CSSProperties}
                      cx={hub.x}
                      cy={hub.y}
                      r={isHubHot ? 7 : 4.6}
                    />
                    <circle
                      cx={hub.x}
                      cy={hub.y}
                      r={isHubHot ? 4.2 : 2.9}
                      fill={isHubHot ? '#b91c1c' : '#d62828'}
                      stroke="#fff"
                      strokeWidth={0.85}
                    />
                    <circle
                      data-hub={hub.id}
                      cx={hub.x}
                      cy={hub.y}
                      r={7}
                      fill="transparent"
                      style={{ cursor: 'pointer', pointerEvents: 'all' }}
                    />
                  </React.Fragment>
                );
              })}
            </>
          )}

          {/* Virtual Battle VFX Layer (Missiles, Artillery Cannons, Bombs, Gunfire Tracers, Explosions) */}
          {battleMode && (
            <g key={`battle-${activeConflict.id}`} style={{ pointerEvents: 'none' }}>
              {/* Tactical radar reticles on both warring countries */}
              <g transform={`translate(${activeConflict.ax}, ${activeConflict.ay})`}>
                <circle
                  className="ca-battle-reticle"
                  r={13}
                  fill="none"
                  stroke="#ef4444"
                  strokeWidth={1}
                  strokeDasharray="4 3"
                  opacity={0.75}
                />
                <circle r={4} fill="#ef4444" opacity={0.9} />
                {/* Artillery cannon barrel aimed at B */}
                <g transform={`rotate(${battleGeo.angleAdeg.toFixed(1)})`}>
                  <rect x={2} y={-1.6} width={11} height={3.2} rx={1} fill="#334155" stroke="#f8fafc" strokeWidth={0.45} />
                  <circle className="ca-battle-muzzle" cx={14} cy={0} r={5} fill={`url(#ca-blast-${uid})`} />
                </g>
              </g>

              <g transform={`translate(${activeConflict.bx}, ${activeConflict.by})`}>
                <circle
                  className="ca-battle-reticle"
                  r={13}
                  fill="none"
                  stroke="#0ea5e9"
                  strokeWidth={1}
                  strokeDasharray="4 3"
                  opacity={0.75}
                />
                <circle r={4} fill="#0ea5e9" opacity={0.9} />
                {/* Artillery cannon barrel aimed at A */}
                <g transform={`rotate(${battleGeo.angleBdeg.toFixed(1)})`}>
                  <rect x={2} y={-1.6} width={11} height={3.2} rx={1} fill="#334155" stroke="#f8fafc" strokeWidth={0.45} />
                  <circle className="ca-battle-muzzle-alt" cx={14} cy={0} r={5} fill={`url(#ca-blast-cyan-${uid})`} />
                </g>
              </g>

              {/* Faint parabolic flight guide arcs */}
              <path d={battleGeo.missileAB} fill="none" stroke="rgba(239, 68, 68, 0.28)" strokeWidth={0.9} strokeDasharray="3 3" />
              <path d={battleGeo.missileBA} fill="none" stroke="rgba(14, 165, 233, 0.28)" strokeWidth={0.9} strokeDasharray="3 3" />
              <path d={battleGeo.cannonAB} fill="none" stroke="rgba(245, 158, 11, 0.24)" strokeWidth={0.75} strokeDasharray="2 3" />
              <path d={battleGeo.cannonBA} fill="none" stroke="rgba(56, 189, 248, 0.24)" strokeWidth={0.75} strokeDasharray="2 3" />

              {/* Rapid two-way gunfire / tracer streams */}
              <path d={battleGeo.tracerAB} className="ca-battle-tracer-a" />
              <path d={battleGeo.tracerBA} className="ca-battle-tracer-b" />

              {/* Ballistic Missiles A -> B (2 waves) */}
              {[0, 0.95].map((delay, idx) => (
                <g key={`m-ab-${idx}`} filter={`url(#ca-vfx-glow-${uid})`}>
                  <path d="M-9,0 L-3,-2.1 L3.5,0 L-3,2.1 Z" fill="#fef08a" stroke="#ef4444" strokeWidth={0.6}>
                    <animateMotion
                      dur="1.9s"
                      begin={`${delay}s`}
                      repeatCount="indefinite"
                      rotate="auto"
                      path={battleGeo.missileAB}
                    />
                  </path>
                  <circle cx={-7} cy={0} r={2.3} fill="#fb923c" opacity={0.9}>
                    <animateMotion
                      dur="1.9s"
                      begin={`${delay}s`}
                      repeatCount="indefinite"
                      rotate="auto"
                      path={battleGeo.missileAB}
                    />
                  </circle>
                </g>
              ))}

              {/* Ballistic Missiles B -> A (2 waves) */}
              {[0.35, 1.3].map((delay, idx) => (
                <g key={`m-ba-${idx}`} filter={`url(#ca-vfx-glow-${uid})`}>
                  <path d="M-9,0 L-3,-2.1 L3.5,0 L-3,2.1 Z" fill="#e0f2fe" stroke="#0284c7" strokeWidth={0.6}>
                    <animateMotion
                      dur="1.9s"
                      begin={`${delay}s`}
                      repeatCount="indefinite"
                      rotate="auto"
                      path={battleGeo.missileBA}
                    />
                  </path>
                  <circle cx={-7} cy={0} r={2.3} fill="#38bdf8" opacity={0.9}>
                    <animateMotion
                      dur="1.9s"
                      begin={`${delay}s`}
                      repeatCount="indefinite"
                      rotate="auto"
                      path={battleGeo.missileBA}
                    />
                  </circle>
                </g>
              ))}

              {/* Artillery Cannon Shells (A -> B and B -> A) */}
              <g filter={`url(#ca-vfx-glow-${uid})`}>
                <ellipse rx={3.4} ry={1.5} fill="#fbbf24" stroke="#ffffff" strokeWidth={0.5}>
                  <animateMotion dur="1.35s" begin="0s" repeatCount="indefinite" rotate="auto" path={battleGeo.cannonAB} />
                </ellipse>
                <ellipse rx={3.4} ry={1.5} fill="#7dd3fc" stroke="#ffffff" strokeWidth={0.5}>
                  <animateMotion dur="1.35s" begin="0.68s" repeatCount="indefinite" rotate="auto" path={battleGeo.cannonBA} />
                </ellipse>
              </g>

              {/* Aerial Bomb Drops onto both sides */}
              <g>
                <g>
                  <path d="M-4,-1.8 L2,-1.8 L4.5,0 L2,1.8 L-4,1.8 L-5.5,2.5 L-5.5,-2.5 Z" fill="#1e293b" stroke="#f97316" strokeWidth={0.65}>
                    <animateMotion dur="1.6s" begin="0.2s" repeatCount="indefinite" rotate="auto" path={battleGeo.bombB} />
                  </path>
                </g>
                <g>
                  <path d="M-4,-1.8 L2,-1.8 L4.5,0 L2,1.8 L-4,1.8 L-5.5,2.5 L-5.5,-2.5 Z" fill="#1e293b" stroke="#38bdf8" strokeWidth={0.65}>
                    <animateMotion dur="1.6s" begin="1.0s" repeatCount="indefinite" rotate="auto" path={battleGeo.bombA} />
                  </path>
                </g>
              </g>

              {/* Synchronized Impact Explosions & Shockwave Rings at Target B */}
              {[
                { dur: '1.9s', begin: '0s', maxR: 22 },
                { dur: '1.35s', begin: '0s', maxR: 15 },
                { dur: '1.6s', begin: '0.2s', maxR: 20 },
              ].map((imp, idx) => (
                <React.Fragment key={`imp-b-${idx}`}>
                  <circle cx={activeConflict.bx} cy={activeConflict.by} r={0} fill={`url(#ca-blast-${uid})`} opacity={0}>
                    <animate attributeName="r" values={`0;0;${imp.maxR};${imp.maxR + 4}`} keyTimes="0;0.74;0.84;1" dur={imp.dur} begin={imp.begin} repeatCount="indefinite" />
                    <animate attributeName="opacity" values="0;0;0.95;0" keyTimes="0;0.74;0.82;1" dur={imp.dur} begin={imp.begin} repeatCount="indefinite" />
                  </circle>
                  <circle cx={activeConflict.bx} cy={activeConflict.by} r={0} fill="none" stroke="#f97316" strokeWidth={1.6} opacity={0}>
                    <animate attributeName="r" values={`0;0;${imp.maxR + 6}`} keyTimes="0;0.75;1" dur={imp.dur} begin={imp.begin} repeatCount="indefinite" />
                    <animate attributeName="opacity" values="0;0;0.9;0" keyTimes="0;0.75;0.83;1" dur={imp.dur} begin={imp.begin} repeatCount="indefinite" />
                  </circle>
                </React.Fragment>
              ))}

              {/* Synchronized Impact Explosions & Shockwave Rings at Target A */}
              {[
                { dur: '1.9s', begin: '0.35s', maxR: 22 },
                { dur: '1.35s', begin: '0.68s', maxR: 15 },
                { dur: '1.6s', begin: '1.0s', maxR: 20 },
              ].map((imp, idx) => (
                <React.Fragment key={`imp-a-${idx}`}>
                  <circle cx={activeConflict.ax} cy={activeConflict.ay} r={0} fill={`url(#ca-blast-cyan-${uid})`} opacity={0}>
                    <animate attributeName="r" values={`0;0;${imp.maxR};${imp.maxR + 4}`} keyTimes="0;0.74;0.84;1" dur={imp.dur} begin={imp.begin} repeatCount="indefinite" />
                    <animate attributeName="opacity" values="0;0;0.95;0" keyTimes="0;0.74;0.82;1" dur={imp.dur} begin={imp.begin} repeatCount="indefinite" />
                  </circle>
                  <circle cx={activeConflict.ax} cy={activeConflict.ay} r={0} fill="none" stroke="#38bdf8" strokeWidth={1.6} opacity={0}>
                    <animate attributeName="r" values={`0;0;${imp.maxR + 6}`} keyTimes="0;0.75;1" dur={imp.dur} begin={imp.begin} repeatCount="indefinite" />
                    <animate attributeName="opacity" values="0;0;0.9;0" keyTimes="0;0.75;0.83;1" dur={imp.dur} begin={imp.begin} repeatCount="indefinite" />
                  </circle>
                </React.Fragment>
              ))}

              {/* Country Callout Labels */}
              <g transform={`translate(${battleGeo.labelAX}, ${battleGeo.labelAY})`}>
                <rect x={-36} y={-9} width={72} height={16} rx={5} fill="#0f172a" fillOpacity={0.86} stroke="#ef4444" strokeWidth={0.9} />
                <text x={0} y={2} textAnchor="middle" fill="#ffffff" fontSize="8.5" fontWeight="700">
                  {activeConflict.aLabel}
                </text>
              </g>
              <g transform={`translate(${battleGeo.labelBX}, ${battleGeo.labelBY})`}>
                <rect x={-36} y={-9} width={72} height={16} rx={5} fill="#0f172a" fillOpacity={0.86} stroke="#0ea5e9" strokeWidth={0.9} />
                <text x={0} y={2} textAnchor="middle" fill="#ffffff" fontSize="8.5" fontWeight="700">
                  {activeConflict.bLabel}
                </text>
              </g>
            </g>
          )}
        </svg>

        <div className="mt-2 mb-1 flex justify-center text-base font-semibold tabular-nums sm:text-lg">
          {battleMode ? (
            <span className="flex items-center gap-2 text-sm sm:text-base">
              <span className="font-bold text-red-500">{activeConflict.aLabel}</span>
              <span className="text-xs font-extrabold uppercase tracking-wider text-[var(--ca-mut)]">
                vs
              </span>
              <span className="font-bold text-sky-500">{activeConflict.bLabel}</span>
              <span className="text-xs font-medium text-[var(--ca-mut)]">
                ({activeConflict.era})
              </span>
            </span>
          ) : (
            <span>
              Students admitted{' '}
              <b className="text-[30px] text-[var(--ca-red)] sm:text-[36px]">
                {totalStudentsCount === null || totalStudentsCount === undefined
                  ? '—'
                  : totalStudentsCount.toLocaleString()}
              </b>
            </span>
          )}
        </div>
      </div>
    </section>
  );
}
