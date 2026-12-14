export interface FlagCountryCatalogItem {
  code: string;
  name: string;
  colors: [string, string, string];
  layout:
    | 'bangladesh'
    | 'china'
    | 'h3'
    | 'h2'
    | 'v3'
    | 'ethiopia'
    | 'pakistan'
    | 'morocco'
    | 'india'
    | 'malaysia'
    | 'thailand'
    | 'ghana'
    | 'egypt'
    | 'uzbekistan'
    | 'kazakhstan'
    | 'kenya'
    | 'vietnam'
    | 'nepal'
    | 'sudan'
    | 'turkey'
    | 'saudi'
    | 'uae'
    | 'uk'
    | 'us';
}

export const HERO_FLAG_CATALOG: FlagCountryCatalogItem[] = [
  { code: 'BD', name: 'Bangladesh', colors: ['#006A4E', '#F42A41', '#006A4E'], layout: 'bangladesh' },
  { code: 'CN', name: 'China', colors: ['#DE2910', '#FFDE00', '#DE2910'], layout: 'china' },
  { code: 'YE', name: 'Yemen', colors: ['#CE1126', '#FFFFFF', '#111111'], layout: 'h3' },
  { code: 'ET', name: 'Ethiopia', colors: ['#078930', '#FCDD09', '#DA121A'], layout: 'ethiopia' },
  { code: 'PK', name: 'Pakistan', colors: ['#01411C', '#FFFFFF', '#01411C'], layout: 'pakistan' },
  { code: 'NG', name: 'Nigeria', colors: ['#008751', '#FFFFFF', '#008751'], layout: 'v3' },
  { code: 'ID', name: 'Indonesia', colors: ['#CE1126', '#FFFFFF', '#CE1126'], layout: 'h2' },
  { code: 'MA', name: 'Morocco', colors: ['#C1272D', '#006233', '#C1272D'], layout: 'morocco' },
  { code: 'IN', name: 'India', colors: ['#FF9933', '#FFFFFF', '#138808'], layout: 'india' },
  { code: 'RU', name: 'Russia', colors: ['#FFFFFF', '#0039A6', '#D52B1E'], layout: 'h3' },
  { code: 'MY', name: 'Malaysia', colors: ['#CC0001', '#FFFFFF', '#010066'], layout: 'malaysia' },
  { code: 'TH', name: 'Thailand', colors: ['#A51931', '#F4F5F8', '#2D2A4A'], layout: 'thailand' },
  { code: 'GN', name: 'Guinea', colors: ['#CE1126', '#FCD116', '#009460'], layout: 'v3' },
  { code: 'EG', name: 'Egypt', colors: ['#CE1126', '#FFFFFF', '#111111'], layout: 'egypt' },
  { code: 'GH', name: 'Ghana', colors: ['#CE1126', '#FCD116', '#006B3F'], layout: 'ghana' },
  { code: 'UZ', name: 'Uzbekistan', colors: ['#0099B5', '#FFFFFF', '#1EB53A'], layout: 'uzbekistan' },
  { code: 'KZ', name: 'Kazakhstan', colors: ['#00AFCA', '#FEC50C', '#00AFCA'], layout: 'kazakhstan' },
  { code: 'KE', name: 'Kenya', colors: ['#111111', '#BB0000', '#006600'], layout: 'kenya' },
  { code: 'VN', name: 'Vietnam', colors: ['#DA251D', '#FFFF00', '#DA251D'], layout: 'vietnam' },
  { code: 'SD', name: 'Sudan', colors: ['#D21034', '#FFFFFF', '#111111'], layout: 'sudan' },
  { code: 'TR', name: 'Turkey', colors: ['#E30A17', '#FFFFFF', '#E30A17'], layout: 'turkey' },
  { code: 'SA', name: 'Saudi Arabia', colors: ['#006C35', '#FFFFFF', '#006C35'], layout: 'saudi' },
  { code: 'AE', name: 'UAE', colors: ['#00732F', '#FFFFFF', '#111111'], layout: 'uae' },
  { code: 'NP', name: 'Nepal', colors: ['#DC143C', '#003893', '#FFFFFF'], layout: 'nepal' },
  { code: 'GB', name: 'UK', colors: ['#012169', '#FFFFFF', '#C8102E'], layout: 'uk' },
  { code: 'US', name: 'USA', colors: ['#B22234', '#FFFFFF', '#3C3B6E'], layout: 'us' },
];

const CATALOG_BY_CODE = new Map<string, FlagCountryCatalogItem>(
  HERO_FLAG_CATALOG.map((item) => [item.code, item])
);

const NAME_TO_CODE = new Map<string, string>(
  HERO_FLAG_CATALOG.map((item) => [item.name.toUpperCase(), item.code])
);

export function normalizeFlagCountryCode(raw: string): string {
  const clean = (raw || '').trim().toUpperCase();
  if (!clean) return 'BD';
  if (CATALOG_BY_CODE.has(clean)) return clean;
  if (NAME_TO_CODE.has(clean)) return NAME_TO_CODE.get(clean)!;
  for (const [name, code] of NAME_TO_CODE.entries()) {
    if (name.includes(clean) || clean.includes(name)) return code;
  }
  return clean.slice(0, 3);
}

export function getFlagCatalogItem(rawCode: string): FlagCountryCatalogItem {
  const code = normalizeFlagCountryCode(rawCode);
  const found = CATALOG_BY_CODE.get(code);
  if (found) return found;
  const palettes: Array<[string, string, string]> = [
    ['#1D4ED8', '#FACC15', '#DC2626'],
    ['#047857', '#FFFFFF', '#0F172A'],
    ['#B91C1C', '#FFFFFF', '#1E3A8A'],
    ['#0E7490', '#FDE047', '#065F46'],
  ];
  const hash = code.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  return {
    code,
    name: code,
    colors: palettes[hash % palettes.length],
    layout: 'h3',
  };
}

function drawFivePointStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  fill: string,
  stroke?: string
) {
  ctx.beginPath();
  for (let i = 0; i < 10; i += 1) {
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 === 0 ? outerR : innerR;
    const x = cx + Math.cos(angle) * r;
    const y = cy + Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = Math.max(0.6, outerR * 0.25);
    ctx.stroke();
  }
}

export function drawCountryFlagBall(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  countryCode: string,
  rotationRad = 0,
  alpha = 1
) {
  if (radius <= 0.6 || alpha <= 0.01) return;
  const item = getFlagCatalogItem(countryCode);
  const [c1, c2, c3] = item.colors;

  ctx.save();
  ctx.globalAlpha = alpha;

  // Soft cast drop shadow behind the flag sphere
  ctx.beginPath();
  ctx.arc(cx + radius * 0.08, cy + radius * 0.14, radius * 1.02, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.16)';
  ctx.fill();

  // Clip interior to a crisp circle so the flag wraps inside the ball
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.clip();

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rotationRad);

  const d = radius * 2.15;
  const half = d / 2;

  switch (item.layout) {
    case 'bangladesh': {
      ctx.fillStyle = c1;
      ctx.fillRect(-half, -half, d, d);
      ctx.beginPath();
      ctx.arc(-radius * 0.12, 0, radius * 0.44, 0, Math.PI * 2);
      ctx.fillStyle = c2;
      ctx.fill();
      break;
    }
    case 'china': {
      ctx.fillStyle = c1;
      ctx.fillRect(-half, -half, d, d);
      drawFivePointStar(ctx, -radius * 0.36, -radius * 0.26, radius * 0.34, radius * 0.14, c2);
      drawFivePointStar(ctx, 0.04 * radius, -radius * 0.5, radius * 0.12, radius * 0.05, c2);
      drawFivePointStar(ctx, 0.18 * radius, -radius * 0.28, radius * 0.12, radius * 0.05, c2);
      drawFivePointStar(ctx, 0.15 * radius, -radius * 0.02, radius * 0.12, radius * 0.05, c2);
      drawFivePointStar(ctx, -0.02 * radius, radius * 0.14, radius * 0.12, radius * 0.05, c2);
      break;
    }
    case 'h2': {
      ctx.fillStyle = c1;
      ctx.fillRect(-half, -half, d, half);
      ctx.fillStyle = c2;
      ctx.fillRect(-half, 0, d, half);
      break;
    }
    case 'v3': {
      const w = d / 3;
      ctx.fillStyle = c1;
      ctx.fillRect(-half, -half, w + 0.5, d);
      ctx.fillStyle = c2;
      ctx.fillRect(-half + w, -half, w + 0.5, d);
      ctx.fillStyle = c3;
      ctx.fillRect(-half + w * 2, -half, w + 0.5, d);
      break;
    }
    case 'ethiopia': {
      const h = d / 3;
      ctx.fillStyle = c1;
      ctx.fillRect(-half, -half, d, h + 0.5);
      ctx.fillStyle = c2;
      ctx.fillRect(-half, -half + h, d, h + 0.5);
      ctx.fillStyle = c3;
      ctx.fillRect(-half, -half + h * 2, d, h + 0.5);
      ctx.beginPath();
      ctx.arc(0, 0, radius * 0.36, 0, Math.PI * 2);
      ctx.fillStyle = '#0F47AF';
      ctx.fill();
      drawFivePointStar(ctx, 0, 0, radius * 0.24, radius * 0.1, '#FCDD09');
      break;
    }
    case 'pakistan': {
      ctx.fillStyle = c2;
      ctx.fillRect(-half, -half, d * 0.32, d);
      ctx.fillStyle = c1;
      ctx.fillRect(-half + d * 0.3, -half, d * 0.72, d);
      ctx.beginPath();
      ctx.arc(radius * 0.2, 0, radius * 0.36, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(radius * 0.3, -radius * 0.06, radius * 0.29, 0, Math.PI * 2);
      ctx.fillStyle = c1;
      ctx.fill();
      drawFivePointStar(ctx, radius * 0.34, -radius * 0.12, radius * 0.14, radius * 0.06, '#FFFFFF');
      break;
    }
    case 'morocco': {
      ctx.fillStyle = c1;
      ctx.fillRect(-half, -half, d, d);
      ctx.beginPath();
      for (let i = 0; i < 5; i += 1) {
        const a = -Math.PI / 2 + ((i * 2) % 5) * ((2 * Math.PI) / 5);
        const x = Math.cos(a) * radius * 0.42;
        const y = Math.sin(a) * radius * 0.42;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.strokeStyle = c2;
      ctx.lineWidth = Math.max(1.1, radius * 0.13);
      ctx.stroke();
      break;
    }
    case 'india': {
      const h = d / 3;
      ctx.fillStyle = c1;
      ctx.fillRect(-half, -half, d, h + 0.5);
      ctx.fillStyle = c2;
      ctx.fillRect(-half, -half + h, d, h + 0.5);
      ctx.fillStyle = c3;
      ctx.fillRect(-half, -half + h * 2, d, h + 0.5);
      ctx.beginPath();
      ctx.arc(0, 0, radius * 0.25, 0, Math.PI * 2);
      ctx.strokeStyle = '#000080';
      ctx.lineWidth = Math.max(0.9, radius * 0.1);
      ctx.stroke();
      break;
    }
    case 'malaysia': {
      const stripes = 8;
      const sh = d / stripes;
      for (let i = 0; i < stripes; i += 1) {
        ctx.fillStyle = i % 2 === 0 ? c1 : c2;
        ctx.fillRect(-half, -half + i * sh, d, sh + 0.4);
      }
      ctx.fillStyle = c3;
      ctx.fillRect(-half, -half, radius * 1.15, radius * 1.08);
      ctx.beginPath();
      ctx.arc(-radius * 0.44, -radius * 0.36, radius * 0.24, 0, Math.PI * 2);
      ctx.fillStyle = '#FFCC00';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(-radius * 0.35, -radius * 0.36, radius * 0.19, 0, Math.PI * 2);
      ctx.fillStyle = c3;
      ctx.fill();
      drawFivePointStar(ctx, -radius * 0.22, -radius * 0.36, radius * 0.14, radius * 0.06, '#FFCC00');
      break;
    }
    case 'thailand': {
      ctx.fillStyle = c1;
      ctx.fillRect(-half, -half, d, d * 0.17);
      ctx.fillStyle = c2;
      ctx.fillRect(-half, -half + d * 0.16, d, d * 0.17);
      ctx.fillStyle = c3;
      ctx.fillRect(-half, -half + d * 0.32, d, d * 0.36);
      ctx.fillStyle = c2;
      ctx.fillRect(-half, -half + d * 0.67, d, d * 0.17);
      ctx.fillStyle = c1;
      ctx.fillRect(-half, -half + d * 0.83, d, d * 0.18);
      break;
    }
    case 'ghana': {
      const h = d / 3;
      ctx.fillStyle = c1;
      ctx.fillRect(-half, -half, d, h + 0.5);
      ctx.fillStyle = c2;
      ctx.fillRect(-half, -half + h, d, h + 0.5);
      ctx.fillStyle = c3;
      ctx.fillRect(-half, -half + h * 2, d, h + 0.5);
      drawFivePointStar(ctx, 0, 0, radius * 0.25, radius * 0.1, '#111111');
      break;
    }
    case 'egypt': {
      const h = d / 3;
      ctx.fillStyle = c1;
      ctx.fillRect(-half, -half, d, h + 0.5);
      ctx.fillStyle = c2;
      ctx.fillRect(-half, -half + h, d, h + 0.5);
      ctx.fillStyle = c3;
      ctx.fillRect(-half, -half + h * 2, d, h + 0.5);
      ctx.fillStyle = '#C09300';
      ctx.fillRect(-radius * 0.12, -radius * 0.16, radius * 0.24, radius * 0.32);
      break;
    }
    case 'uzbekistan': {
      const h = d / 3;
      ctx.fillStyle = c1;
      ctx.fillRect(-half, -half, d, h);
      ctx.fillStyle = '#CE1126';
      ctx.fillRect(-half, -half + h - 0.8, d, d * 0.36 + 1.6);
      ctx.fillStyle = c2;
      ctx.fillRect(-half, -half + h, d, h);
      ctx.fillStyle = c3;
      ctx.fillRect(-half, -half + h * 2, d, h + 0.5);
      ctx.beginPath();
      ctx.arc(-radius * 0.38, -radius * 0.45, radius * 0.18, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(-radius * 0.31, -radius * 0.45, radius * 0.15, 0, Math.PI * 2);
      ctx.fillStyle = c1;
      ctx.fill();
      break;
    }
    case 'kazakhstan': {
      ctx.fillStyle = c1;
      ctx.fillRect(-half, -half, d, d);
      ctx.beginPath();
      ctx.arc(0, 0, radius * 0.34, 0, Math.PI * 2);
      ctx.fillStyle = c2;
      ctx.fill();
      ctx.fillStyle = c2;
      ctx.fillRect(-radius * 0.72, -half, radius * 0.14, d);
      break;
    }
    case 'kenya': {
      const h = d / 3;
      ctx.fillStyle = c1;
      ctx.fillRect(-half, -half, d, h);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(-half, -half + h - 0.8, d, h + 1.6);
      ctx.fillStyle = c2;
      ctx.fillRect(-half, -half + h + 0.5, d, h - 1);
      ctx.fillStyle = c3;
      ctx.fillRect(-half, -half + h * 2 + 0.5, d, h);
      ctx.beginPath();
      ctx.ellipse(0, 0, radius * 0.2, radius * 0.36, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#BB0000';
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = Math.max(0.7, radius * 0.08);
      ctx.stroke();
      break;
    }
    case 'vietnam': {
      ctx.fillStyle = c1;
      ctx.fillRect(-half, -half, d, d);
      drawFivePointStar(ctx, 0, 0, radius * 0.46, radius * 0.18, c2);
      break;
    }
    case 'sudan': {
      const h = d / 3;
      ctx.fillStyle = c1;
      ctx.fillRect(-half, -half, d, h + 0.5);
      ctx.fillStyle = c2;
      ctx.fillRect(-half, -half + h, d, h + 0.5);
      ctx.fillStyle = c3;
      ctx.fillRect(-half, -half + h * 2, d, h + 0.5);
      ctx.beginPath();
      ctx.moveTo(-half, -half);
      ctx.lineTo(-radius * 0.05, 0);
      ctx.lineTo(-half, half);
      ctx.closePath();
      ctx.fillStyle = '#007229';
      ctx.fill();
      break;
    }
    case 'turkey': {
      ctx.fillStyle = c1;
      ctx.fillRect(-half, -half, d, d);
      ctx.beginPath();
      ctx.arc(-radius * 0.12, 0, radius * 0.38, 0, Math.PI * 2);
      ctx.fillStyle = c2;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(-radius * 0.02, 0, radius * 0.3, 0, Math.PI * 2);
      ctx.fillStyle = c1;
      ctx.fill();
      drawFivePointStar(ctx, radius * 0.32, 0, radius * 0.18, radius * 0.075, c2);
      break;
    }
    case 'saudi': {
      ctx.fillStyle = c1;
      ctx.fillRect(-half, -half, d, d);
      ctx.fillStyle = c2;
      ctx.fillRect(-radius * 0.48, -radius * 0.14, radius * 0.96, radius * 0.16);
      ctx.fillRect(-radius * 0.42, radius * 0.16, radius * 0.84, radius * 0.09);
      break;
    }
    case 'uae': {
      const h = d / 3;
      ctx.fillStyle = c1;
      ctx.fillRect(-half, -half, d, h + 0.5);
      ctx.fillStyle = c2;
      ctx.fillRect(-half, -half + h, d, h + 0.5);
      ctx.fillStyle = c3;
      ctx.fillRect(-half, -half + h * 2, d, h + 0.5);
      ctx.fillStyle = '#FF0000';
      ctx.fillRect(-half, -half, d * 0.28, d);
      break;
    }
    case 'nepal': {
      ctx.fillStyle = c2;
      ctx.fillRect(-half, -half, d, d);
      ctx.beginPath();
      ctx.moveTo(-radius * 0.6, -radius * 0.7);
      ctx.lineTo(radius * 0.55, -radius * 0.05);
      ctx.lineTo(-radius * 0.1, -radius * 0.05);
      ctx.lineTo(radius * 0.62, radius * 0.68);
      ctx.lineTo(-radius * 0.6, radius * 0.68);
      ctx.closePath();
      ctx.fillStyle = c1;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(-radius * 0.16, radius * 0.34, radius * 0.17, 0, Math.PI * 2);
      ctx.fillStyle = c3;
      ctx.fill();
      break;
    }
    case 'uk': {
      ctx.fillStyle = c1;
      ctx.fillRect(-half, -half, d, d);
      ctx.strokeStyle = c2;
      ctx.lineWidth = radius * 0.34;
      ctx.beginPath();
      ctx.moveTo(-half, -half);
      ctx.lineTo(half, half);
      ctx.moveTo(half, -half);
      ctx.lineTo(-half, half);
      ctx.stroke();
      ctx.strokeStyle = c3;
      ctx.lineWidth = radius * 0.14;
      ctx.stroke();
      ctx.fillStyle = c2;
      ctx.fillRect(-half, -radius * 0.24, d, radius * 0.48);
      ctx.fillRect(-radius * 0.24, -half, radius * 0.48, d);
      ctx.fillStyle = c3;
      ctx.fillRect(-half, -radius * 0.14, d, radius * 0.28);
      ctx.fillRect(-radius * 0.14, -half, radius * 0.28, d);
      break;
    }
    case 'us': {
      const stripes = 7;
      const sh = d / stripes;
      for (let i = 0; i < stripes; i += 1) {
        ctx.fillStyle = i % 2 === 0 ? c1 : c2;
        ctx.fillRect(-half, -half + i * sh, d, sh + 0.4);
      }
      ctx.fillStyle = c3;
      ctx.fillRect(-half, -half, radius * 1.1, radius * 1.1);
      ctx.fillStyle = '#FFFFFF';
      for (let sx = -0.7; sx <= -0.15; sx += 0.26) {
        for (let sy = -0.68; sy <= -0.15; sy += 0.26) {
          ctx.beginPath();
          ctx.arc(sx * radius, sy * radius, Math.max(0.65, radius * 0.08), 0, Math.PI * 2);
          ctx.fill();
        }
      }
      break;
    }
    case 'h3':
    default: {
      const h = d / 3;
      ctx.fillStyle = c1;
      ctx.fillRect(-half, -half, d, h + 0.5);
      ctx.fillStyle = c2;
      ctx.fillRect(-half, -half + h, d, h + 0.5);
      ctx.fillStyle = c3;
      ctx.fillRect(-half, -half + h * 2, d, h + 0.5);
      break;
    }
  }

  ctx.restore();

  // 3D Spherical Shading Overlay (curvature edge darkening + glossy top-left specular highlight)
  const sphereShade = ctx.createRadialGradient(
    cx - radius * 0.34,
    cy - radius * 0.34,
    radius * 0.12,
    cx,
    cy,
    radius * 1.02
  );
  sphereShade.addColorStop(0, 'rgba(255, 255, 255, 0.28)');
  sphereShade.addColorStop(0.42, 'rgba(255, 255, 255, 0)');
  sphereShade.addColorStop(0.78, 'rgba(15, 23, 42, 0.24)');
  sphereShade.addColorStop(1, 'rgba(15, 23, 42, 0.54)');
  ctx.fillStyle = sphereShade;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fill();

  // Crisp glossy specular catchlight on top-left curve of the ball
  ctx.beginPath();
  ctx.ellipse(
    cx - radius * 0.34,
    cy - radius * 0.36,
    Math.max(1, radius * 0.28),
    Math.max(0.8, radius * 0.16),
    -0.55,
    0,
    Math.PI * 2
  );
  ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
  ctx.fill();

  // Subtle rim border so light-colored flags remain sharp against white canvas
  ctx.beginPath();
  ctx.arc(cx, cy, Math.max(0.5, radius - 0.35), 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.42)';
  ctx.lineWidth = 0.85;
  ctx.stroke();

  ctx.restore();
}
