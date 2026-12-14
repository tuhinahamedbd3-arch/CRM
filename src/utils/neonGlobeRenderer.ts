import { geoCentroid, geoDistance, geoGraticule10, geoOrthographic, geoPath, type GeoProjection } from 'd3-geo';
import { feature, mesh } from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import countriesAtlasRaw from 'world-atlas/countries-110m.json';
import { normalizeFlagCountryCode } from './flagBallRenderer';

export interface GlobeProjectedPoint {
  x: number;
  y: number;
  z: number;
  visible: boolean;
}

export interface CountryGeoNode {
  code: string;
  lat: number;
  lon: number;
  neonColor: string;
  numericId?: string;
}

const ALPHA2_TO_NUMERIC_ID: Record<string, string> = {
  BD: '050',
  CN: '156',
  YE: '887',
  ET: '231',
  PK: '586',
  NG: '566',
  ID: '360',
  MA: '504',
  IN: '356',
  RU: '643',
  MY: '458',
  TH: '764',
  GN: '324',
  EG: '818',
  GH: '288',
  UZ: '860',
  KZ: '398',
  KE: '404',
  VN: '704',
  SD: '729',
  TR: '792',
  SA: '682',
  AE: '784',
  NP: '524',
  GB: '826',
  US: '840',
  AF: '004',
  AU: '036',
  BR: '076',
  CA: '124',
  DE: '276',
  DZ: '012',
  ES: '724',
  FR: '250',
  IQ: '368',
  IR: '364',
  IT: '380',
  JO: '400',
  JP: '392',
  KH: '116',
  KR: '410',
  LA: '418',
  LK: '144',
  LY: '434',
  MM: '104',
  MX: '484',
  OM: '512',
  PH: '608',
  PL: '616',
  QA: '634',
  SE: '752',
  SO: '706',
  SY: '760',
  TJ: '762',
  TM: '795',
  TN: '788',
  TZ: '834',
  UA: '804',
  UG: '800',
  ZA: '710',
  ZW: '716',
};

const COUNTRY_GEO_COORDS: Record<string, { lat: number; lon: number; color: string }> = {
  BD: { lat: 23.7, lon: 90.4, color: '#00F5D4' },
  CN: { lat: 35.8, lon: 104.2, color: '#38BDF8' },
  YE: { lat: 15.5, lon: 48.5, color: '#FACC15' },
  ET: { lat: 9.1, lon: 40.5, color: '#34D399' },
  PK: { lat: 30.3, lon: 69.3, color: '#22D3EE' },
  NG: { lat: 9.0, lon: 8.6, color: '#2DD4BF' },
  ID: { lat: -2.5, lon: 118.0, color: '#60A5FA' },
  MA: { lat: 31.8, lon: -7.1, color: '#FBBF24' },
  IN: { lat: 20.6, lon: 78.9, color: '#00F0FF' },
  RU: { lat: 61.5, lon: 95.0, color: '#7DD3FC' },
  MY: { lat: 4.2, lon: 101.9, color: '#34D399' },
  TH: { lat: 15.8, lon: 100.9, color: '#38BDF8' },
  GN: { lat: 9.9, lon: -9.7, color: '#4ADE80' },
  EG: { lat: 26.8, lon: 30.8, color: '#FDE047' },
  GH: { lat: 7.9, lon: -1.0, color: '#34D399' },
  UZ: { lat: 41.3, lon: 64.5, color: '#22D3EE' },
  KZ: { lat: 48.0, lon: 66.9, color: '#38BDF8' },
  KE: { lat: -0.02, lon: 37.9, color: '#2DD4BF' },
  VN: { lat: 14.0, lon: 108.2, color: '#FACC15' },
  SD: { lat: 12.8, lon: 30.2, color: '#67E8F9' },
  TR: { lat: 38.9, lon: 35.2, color: '#60A5FA' },
  SA: { lat: 23.8, lon: 45.0, color: '#34D399' },
  AE: { lat: 24.4, lon: 54.4, color: '#22D3EE' },
  NP: { lat: 28.4, lon: 84.1, color: '#38BDF8' },
  GB: { lat: 54.0, lon: -2.0, color: '#7DD3FC' },
  US: { lat: 38.0, lon: -97.0, color: '#60A5FA' },
};

// Parse Natural Earth 110m world atlas once
const atlas = countriesAtlasRaw as unknown as Topology<{
  countries: GeometryCollection<{ name?: string }>;
  land: GeometryCollection<Record<string, never>>;
}>;

const LAND_GEO = feature(atlas, atlas.objects.land);
const COUNTRIES_GEO = feature(atlas, atlas.objects.countries);
const COUNTRY_BORDERS_MESH = mesh(
  atlas,
  atlas.objects.countries,
  (a, b) => a !== b
);
const GRATICULE_GEO = geoGraticule10();

const COUNTRY_FEATURE_BY_ID = new Map<string, (typeof COUNTRIES_GEO.features)[number]>();
const COUNTRY_FEATURE_BY_NAME = new Map<string, (typeof COUNTRIES_GEO.features)[number]>();

for (const feat of COUNTRIES_GEO.features) {
  if (feat.id !== undefined && feat.id !== null) {
    COUNTRY_FEATURE_BY_ID.set(String(feat.id).padStart(3, '0'), feat);
  }
  const cname = feat.properties?.name?.trim().toUpperCase();
  if (cname) {
    COUNTRY_FEATURE_BY_NAME.set(cname, feat);
  }
}

export function getCountryGeoNode(rawCode: string, index = 0): CountryGeoNode {
  const code = normalizeFlagCountryCode(rawCode);
  const numericId = ALPHA2_TO_NUMERIC_ID[code];
  const exact = COUNTRY_GEO_COORDS[code];
  if (exact) {
    return { code, lat: exact.lat, lon: exact.lon, neonColor: exact.color, numericId };
  }

  // Fallback: look up real centroid from Natural Earth countries if name/id matches
  const featById = numericId ? COUNTRY_FEATURE_BY_ID.get(numericId) : undefined;
  const featByName = COUNTRY_FEATURE_BY_NAME.get((rawCode || '').trim().toUpperCase());
  const feat = featById || featByName;
  const colors = ['#00F5D4', '#38BDF8', '#34D399', '#FACC15', '#67E8F9'];
  const hash = code.split('').reduce((acc, ch) => acc + ch.charCodeAt(0) * 17, index * 31);

  if (feat) {
    const [lon, lat] = geoCentroid(feat);
    if (Number.isFinite(lon) && Number.isFinite(lat)) {
      return {
        code,
        lat,
        lon,
        neonColor: colors[hash % colors.length],
        numericId: feat.id ? String(feat.id).padStart(3, '0') : numericId,
      };
    }
  }

  return {
    code,
    lat: (hash % 90) - 35,
    lon: ((hash * 7) % 240) - 90,
    neonColor: colors[hash % colors.length],
    numericId,
  };
}

export function createNeonGlobeProjection(
  cx: number,
  cy: number,
  radius: number,
  rotLonDeg: number
): GeoProjection {
  return geoOrthographic()
    .translate([cx, cy])
    .scale(radius)
    .clipAngle(90)
    .rotate([rotLonDeg, -18, 0]);
}

export function projectCountryOnGlobe(
  latDeg: number,
  lonDeg: number,
  projection: GeoProjection,
  rotLonDeg: number
): GlobeProjectedPoint {
  const viewCenter: [number, number] = [-rotLonDeg, 18];
  const angularDist = geoDistance([lonDeg, latDeg], viewCenter); // radians, [0..PI]
  const z = Math.cos(angularDist);
  const pt = projection([lonDeg, latDeg]);
  if (!pt || z < 0.04) {
    return { x: 0, y: 0, z, visible: false };
  }
  return {
    x: pt[0],
    y: pt[1],
    z,
    visible: true,
  };
}

export function drawNeonEarthGlobe(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  projection: GeoProjection,
  activeNodes: CountryGeoNode[],
  pulsePhase: number
): void {
  const path = geoPath(projection, ctx);

  ctx.save();

  // Soft outer ambient neon cyan glow around Earth's atmosphere
  const auraGrad = ctx.createRadialGradient(cx, cy, radius * 0.78, cx, cy, radius * 1.42);
  auraGrad.addColorStop(0, 'rgba(6, 182, 212, 0.28)');
  auraGrad.addColorStop(0.55, 'rgba(34, 211, 238, 0.12)');
  auraGrad.addColorStop(1, 'rgba(14, 165, 233, 0)');
  ctx.fillStyle = auraGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, radius * 1.42, 0, Math.PI * 2);
  ctx.fill();

  // Deep ocean spherical body
  const sphereGrad = ctx.createRadialGradient(
    cx - radius * 0.28,
    cy - radius * 0.30,
    radius * 0.08,
    cx,
    cy,
    radius
  );
  sphereGrad.addColorStop(0, '#0D2954');
  sphereGrad.addColorStop(0.58, '#06152E');
  sphereGrad.addColorStop(1, '#020816');

  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fillStyle = sphereGrad;
  ctx.fill();

  // Clip map details neatly inside Earth sphere
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, Math.max(1, radius - 0.6), 0, Math.PI * 2);
  ctx.clip();

  // 1. Real spherical latitude/longitude graticule lines
  ctx.beginPath();
  path(GRATICULE_GEO);
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.15)';
  ctx.lineWidth = 0.55;
  ctx.stroke();

  // 2. Real Natural Earth landmasses fill (all continents & major islands)
  ctx.beginPath();
  path(LAND_GEO);
  ctx.fillStyle = 'rgba(6, 182, 212, 0.20)';
  ctx.fill();

  // 3. Highlight active student countries' actual territory shapes on the map
  for (let i = 0; i < activeNodes.length; i += 1) {
    const node = activeNodes[i];
    if (!node.numericId) continue;
    const feat = COUNTRY_FEATURE_BY_ID.get(node.numericId);
    if (!feat) continue;
    ctx.beginPath();
    path(feat);
    ctx.fillStyle = 'rgba(0, 245, 212, 0.22)';
    ctx.fill();
  }

  // 4. Delicate political country border lines inside landmasses
  ctx.beginPath();
  path(COUNTRY_BORDERS_MESH);
  ctx.strokeStyle = 'rgba(103, 232, 249, 0.28)';
  ctx.lineWidth = 0.45;
  ctx.stroke();

  // 5. Crisp glowing neon cyan coastlines (real Earth continents)
  ctx.save();
  ctx.shadowColor = '#00F0FF';
  ctx.shadowBlur = 7;
  ctx.beginPath();
  path(LAND_GEO);
  ctx.strokeStyle = '#22D3EE';
  ctx.lineWidth = 1.15;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.restore();

  // Razor-sharp inner neon shoreline highlight
  ctx.beginPath();
  path(LAND_GEO);
  ctx.strokeStyle = '#CFFAFE';
  ctx.lineWidth = 0.55;
  ctx.lineJoin = 'round';
  ctx.stroke();

  // Spherical Fresnel atmosphere rim
  const rimGrad = ctx.createRadialGradient(cx, cy, radius * 0.78, cx, cy, radius);
  rimGrad.addColorStop(0, 'rgba(0, 240, 255, 0)');
  rimGrad.addColorStop(0.84, 'rgba(0, 240, 255, 0.14)');
  rimGrad.addColorStop(1, 'rgba(103, 232, 249, 0.52)');
  ctx.fillStyle = rimGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();

  // Outer glowing circular Earth horizon ring
  ctx.save();
  ctx.shadowColor = '#00F0FF';
  ctx.shadowBlur = 11 + Math.sin(pulsePhase * 2.2) * 2.5;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.strokeStyle = '#38BDF8';
  ctx.lineWidth = 1.75;
  ctx.stroke();
  ctx.restore();

  ctx.restore();
}
