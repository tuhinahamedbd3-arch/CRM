import React, { useEffect, useRef } from 'react';

export interface DocItemSummary {
  fileName: string;
  progress: number;
  detectedType?: string;
}

export interface LiveScanField {
  key: string;
  label: string;
  value: string;
}

interface DocToTextScanStageProps {
  files: DocItemSummary[];
  liveFields?: LiveScanField[];
  liveSnippets?: string[];
  overallProgress?: number;
}

interface DocTheme {
  label: string;
  badge: string;
  paperLight: [string, string];
  paperDark: [string, string];
  accentLight: string;
  accentDark: string;
  ribbonLight: string;
  ribbonDark: string;
  shardColors: string[];
}

interface FloatingDoc {
  id: number;
  x: number;
  yNorm: number;
  vx: number;
  baseAngle: number;
  wobblePhase: number;
  flutterFreq: number;
  width: number;
  height: number;
  theme: DocTheme;
  subLabel: string;
  lastShardX: number;
}

interface ShardParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  vAngle: number;
  flutterPhase: number;
  w: number;
  h: number;
  curve: number;
  life: number;
  maxLife: number;
  kind: 'chunk' | 'strip' | 'arc' | 'glyph' | 'spark';
  char: string;
  color: string;
  paperTint: string;
}

interface StreamToken {
  label: string;
  value: string;
  accentLight: string;
  accentDark: string;
  x: number;
  width: number;
  labelLen: number;
  isLive: boolean;
}

interface StreamRow {
  tokens: StreamToken[];
  speedPx: number;
  gustPhase: number;
}

const DOC_THEMES: Record<string, DocTheme> = {
  passport: {
    label: 'Passport',
    badge: 'PASS',
    paperLight: ['#EFF6FF', '#DBEAFE'],
    paperDark: ['#172554', '#1E3A8A'],
    accentLight: '#1D4ED8',
    accentDark: '#60A5FA',
    ribbonLight: '#2563EB',
    ribbonDark: '#3B82F6',
    shardColors: ['#2563EB', '#3B82F6', '#60A5FA', '#F59E0B'],
  },
  alevel: {
    label: 'A-Level Cert',
    badge: 'A-LVL',
    paperLight: ['#ECFDF5', '#D1FAE5'],
    paperDark: ['#064E3B', '#065F46'],
    accentLight: '#047857',
    accentDark: '#34D399',
    ribbonLight: '#059669',
    ribbonDark: '#10B981',
    shardColors: ['#059669', '#10B981', '#34D399', '#FBBF24'],
  },
  olevel: {
    label: 'O-Level Cert',
    badge: 'O-LVL',
    paperLight: ['#F0FDF4', '#DCFCE7'],
    paperDark: ['#14532D', '#166534'],
    accentLight: '#15803D',
    accentDark: '#4ADE80',
    ribbonLight: '#16A34A',
    ribbonDark: '#22C55E',
    shardColors: ['#16A34A', '#22C55E', '#4ADE80', '#38BDF8'],
  },
  school: {
    label: 'School Cert',
    badge: 'CERT',
    paperLight: ['#F0FDFA', '#CCFBF1'],
    paperDark: ['#134E4A', '#115E59'],
    accentLight: '#0F766E',
    accentDark: '#2DD4BF',
    ribbonLight: '#0D9488',
    ribbonDark: '#14B8A6',
    shardColors: ['#0D9488', '#14B8A6', '#2DD4BF', '#A855F7'],
  },
  medical: {
    label: 'Medical',
    badge: 'MED',
    paperLight: ['#FFF1F2', '#FFE4E6'],
    paperDark: ['#4C0519', '#881337'],
    accentLight: '#BE123C',
    accentDark: '#FB7185',
    ribbonLight: '#E11D48',
    ribbonDark: '#F43F5E',
    shardColors: ['#E11D48', '#F43F5E', '#FB7185', '#38BDF8'],
  },
  police: {
    label: 'Police Clear',
    badge: 'POL',
    paperLight: ['#FFFBEB', '#FEF3C7'],
    paperDark: ['#451A03', '#78350F'],
    accentLight: '#B45309',
    accentDark: '#FBBF24',
    ribbonLight: '#D97706',
    ribbonDark: '#F59E0B',
    shardColors: ['#D97706', '#F59E0B', '#FBBF24', '#3B82F6'],
  },
  photo: {
    label: 'Student Photo',
    badge: 'IMG',
    paperLight: ['#F0F9FF', '#E0F2FE'],
    paperDark: ['#0C4A6E', '#075985'],
    accentLight: '#0369A1',
    accentDark: '#38BDF8',
    ribbonLight: '#0284C7',
    ribbonDark: '#0EA5E9',
    shardColors: ['#0284C7', '#0EA5E9', '#38BDF8', '#F472B6'],
  },
  parent: {
    label: 'Parent ID',
    badge: 'NID',
    paperLight: ['#F5F3FF', '#EDE9FE'],
    paperDark: ['#2E1065', '#4C1D95'],
    accentLight: '#6D28D9',
    accentDark: '#A78BFA',
    ribbonLight: '#7C3AED',
    ribbonDark: '#8B5CF6',
    shardColors: ['#7C3AED', '#8B5CF6', '#A78BFA', '#F59E0B'],
  },
  studentId: {
    label: 'Student ID',
    badge: 'ID',
    paperLight: ['#EEF2FF', '#E0E7FF'],
    paperDark: ['#1E1B4B', '#312E81'],
    accentLight: '#4338CA',
    accentDark: '#818CF8',
    ribbonLight: '#4F46E5',
    ribbonDark: '#6366F1',
    shardColors: ['#4F46E5', '#6366F1', '#818CF8', '#22D3EE'],
  },
  recommend: {
    label: 'Recommend',
    badge: 'REC',
    paperLight: ['#FAF5FF', '#F3E8FF'],
    paperDark: ['#3B0764', '#581C87'],
    accentLight: '#7E22CE',
    accentDark: '#C084FC',
    ribbonLight: '#9333EA',
    ribbonDark: '#A855F7',
    shardColors: ['#9333EA', '#A855F7', '#C084FC', '#10B981'],
  },
  visa: {
    label: 'China Visa',
    badge: 'VISA',
    paperLight: ['#FDF4FF', '#FAE8FF'],
    paperDark: ['#4A044E', '#701A75'],
    accentLight: '#A21CAF',
    accentDark: '#E879F9',
    ribbonLight: '#C026D3',
    ribbonDark: '#D946EF',
    shardColors: ['#C026D3', '#D946EF', '#E879F9', '#FBBF24'],
  },
  english: {
    label: 'English Cert',
    badge: 'ENG',
    paperLight: ['#FFF7ED', '#FFEDD5'],
    paperDark: ['#431407', '#7C2D12'],
    accentLight: '#C2410C',
    accentDark: '#FB923C',
    ribbonLight: '#EA580C',
    ribbonDark: '#F97316',
    shardColors: ['#EA580C', '#F97316', '#FB923C', '#38BDF8'],
  },
  appForm: {
    label: 'App Form',
    badge: 'FORM',
    paperLight: ['#ECFEFF', '#CFFAFE'],
    paperDark: ['#164E63', '#155E75'],
    accentLight: '#0E7490',
    accentDark: '#22D3EE',
    ribbonLight: '#0891B2',
    ribbonDark: '#06B6D4',
    shardColors: ['#0891B2', '#06B6D4', '#22D3EE', '#F43F5E'],
  },
};

const THEME_FALLBACK_ORDER: DocTheme[] = [
  DOC_THEMES.passport,
  DOC_THEMES.school,
  DOC_THEMES.medical,
  DOC_THEMES.police,
  DOC_THEMES.alevel,
  DOC_THEMES.parent,
  DOC_THEMES.photo,
  DOC_THEMES.recommend,
  DOC_THEMES.visa,
  DOC_THEMES.appForm,
];

const SHARD_GLYPHS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789:#/';

function shortFileSubtitle(fileName: string): string {
  const clean = fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  if (!clean) return 'uploaded file';
  return clean.length > 13 ? `${clean.slice(0, 12)}…` : clean;
}

function classifyDocument(fileName: string, detectedType?: string, fallbackIdx = 0): DocTheme {
  const hay = `${detectedType || ''} ${fileName}`.toLowerCase();

  if (hay.includes('passport')) return DOC_THEMES.passport;
  if (hay.includes('a level') || hay.includes('a-level') || hay.includes('alevel')) {
    return DOC_THEMES.alevel;
  }
  if (hay.includes('o level') || hay.includes('o-level') || hay.includes('olevel')) {
    return DOC_THEMES.olevel;
  }
  if (hay.includes('medical') || hay.includes('health') || hay.includes('physical')) {
    return DOC_THEMES.medical;
  }
  if (hay.includes('police') || hay.includes('non criminal') || hay.includes('non-criminal') || hay.includes('clearance')) {
    return DOC_THEMES.police;
  }
  if (hay.includes('photo') || hay.includes('portrait') || hay.includes('headshot')) {
    return DOC_THEMES.photo;
  }
  if (hay.includes('mother') || hay.includes('father') || hay.includes('parent') || hay.includes('nid')) {
    return DOC_THEMES.parent;
  }
  if (hay.includes('student id') || hay.includes('student_id')) {
    return DOC_THEMES.studentId;
  }
  if (hay.includes('recommend') || hay.includes('reference')) {
    return DOC_THEMES.recommend;
  }
  if (hay.includes('visa') || hay.includes('jw20')) {
    return DOC_THEMES.visa;
  }
  if (hay.includes('duolingo') || hay.includes('ielts') || hay.includes('toefl') || hay.includes('english')) {
    return DOC_THEMES.english;
  }
  if (hay.includes('china') || hay.includes('application') || hay.includes('form')) {
    return DOC_THEMES.appForm;
  }
  if (hay.includes('transcript') || hay.includes('cert') || hay.includes('school') || hay.includes('diploma')) {
    return DOC_THEMES.school;
  }

  return THEME_FALLBACK_ORDER[fallbackIdx % THEME_FALLBACK_ORDER.length];
}

function formatFieldLabel(label: string): string {
  const clean = label.trim().toUpperCase();
  if (clean.includes('PASSPORT NO') || clean.includes('PASSPORT NUMBER')) return 'PASSPORT NO';
  if (clean.includes('SURNAME')) return 'SURNAME';
  if (clean.includes('GIVEN NAME')) return 'GIVEN NAME';
  if (clean.includes('NATIONALITY')) return 'NATIONALITY';
  if (clean.includes('PLACE OF BIRTH')) return 'BIRTHPLACE';
  if (clean.includes('DATE OF BIRTH') || clean === 'DOB') return 'DOB';
  if (clean.includes('ISSUE DATE')) return 'ISSUED';
  if (clean.includes('EXPIRY')) return 'EXPIRY';
  if (clean.includes('PHONE')) return 'PHONE';
  if (clean.includes('EMAIL')) return 'EMAIL';
  if (clean.includes('FATHER')) return 'FATHER';
  if (clean.includes('MOTHER')) return 'MOTHER';
  if (clean.includes('SCHOOL') || clean.includes('UNIVERSITY')) return 'SCHOOL';
  if (clean.includes('SUBJECT') || clean.includes('MAJOR')) return 'MAJOR';
  if (clean.includes('ADDRESS')) return 'ADDRESS';
  return clean.length > 14 ? `${clean.slice(0, 13)}…` : clean;
}

function colorForLabel(label: string): { light: string; dark: string } {
  const upper = label.toUpperCase();
  if (upper.includes('PASSPORT') || upper.includes('ISSUED') || upper.includes('EXPIRY')) {
    return { light: '#1D4ED8', dark: '#60A5FA' };
  }
  if (upper.includes('NAME') || upper.includes('NATIONAL') || upper.includes('BIRTH') || upper === 'DOB') {
    return { light: '#0D9488', dark: '#2DD4BF' };
  }
  if (upper.includes('MEDICAL')) {
    return { light: '#E11D48', dark: '#FB7185' };
  }
  if (upper.includes('POLICE') || upper.includes('CLEAR')) {
    return { light: '#D97706', dark: '#FBBF24' };
  }
  if (upper.includes('SCHOOL') || upper.includes('CERT') || upper.includes('MAJOR') || upper.includes('A-LEVEL') || upper.includes('O-LEVEL')) {
    return { light: '#059669', dark: '#34D399' };
  }
  if (upper.includes('FATHER') || upper.includes('MOTHER') || upper.includes('PARENT')) {
    return { light: '#7C3AED', dark: '#A78BFA' };
  }
  if (upper.includes('EMAIL') || upper.includes('PHONE') || upper.includes('ADDRESS')) {
    return { light: '#0284C7', dark: '#38BDF8' };
  }
  return { light: '#C026D3', dark: '#E879F9' };
}

export function DocToTextScanStage({
  files,
  liveFields = [],
  liveSnippets = [],
  overallProgress = 0,
}: DocToTextScanStageProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const filesRef = useRef<DocItemSummary[]>(files);
  const fieldsRef = useRef<LiveScanField[]>(liveFields);
  const snippetsRef = useRef<string[]>(liveSnippets);
  const progressRef = useRef<number>(overallProgress);

  const seenFieldValuesRef = useRef<Map<string, string>>(new Map());
  const priorityQueueRef = useRef<Array<{ label: string; value: string; isLive: boolean }>>([]);

  useEffect(() => {
    filesRef.current = files;
  }, [files]);

  useEffect(() => {
    fieldsRef.current = liveFields;
    for (const f of liveFields) {
      if (!f.value) continue;
      const prevVal = seenFieldValuesRef.current.get(f.key);
      if (prevVal !== f.value) {
        seenFieldValuesRef.current.set(f.key, f.value);
        priorityQueueRef.current.push({
          label: formatFieldLabel(f.label || f.key),
          value: f.value.trim(),
          isLive: true,
        });
      }
    }
  }, [liveFields]);

  useEffect(() => {
    snippetsRef.current = liveSnippets;
  }, [liveSnippets]);

  useEffect(() => {
    progressRef.current = overallProgress;
  }, [overallProgress]);

  useEffect(() => {
    const containerEl = containerRef.current;
    const canvasEl = canvasRef.current;
    if (!containerEl || !canvasEl) return;

    const ctx = canvasEl.getContext('2d');
    if (!ctx) return;

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let W = 920;
    let H = 430;
    let dpr = 1;

    const syncSize = () => {
      const rect = containerEl.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = Math.max(360, rect.width);
      H = Math.max(320, rect.height);
      const nextW = Math.round(W * dpr);
      const nextH = Math.round(H * dpr);
      if (canvasEl.width !== nextW || canvasEl.height !== nextH) {
        canvasEl.width = nextW;
        canvasEl.height = nextH;
      }
    };

    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(containerEl);

    const lineXRatio = 0.41;

    // Measure monospace glyph width once for crisp per-character wind physics
    ctx.save();
    ctx.font = '700 11.5px "IBM Plex Mono", ui-monospace, monospace';
    const CHAR_W = ctx.measureText('M').width || 7;
    ctx.restore();

    let ambientCursor = 0;
    const buildNextTokenSpec = (): { label: string; value: string; isLive: boolean } => {
      if (priorityQueueRef.current.length > 0) {
        return priorityQueueRef.current.shift()!;
      }

      const livePool = fieldsRef.current.filter((f) => Boolean(f.value));
      const filePool = filesRef.current;

      const ambientSpecs: Array<{ label: string; value: string; isLive: boolean }> = [];

      for (const lf of livePool) {
        ambientSpecs.push({
          label: formatFieldLabel(lf.label || lf.key),
          value: lf.value.trim(),
          isLive: true,
        });
      }

      for (let i = 0; i < filePool.length; i += 1) {
        const f = filePool[i];
        const theme = classifyDocument(f.fileName, f.detectedType, i);
        const pct = Math.min(100, Math.max(0, Math.round(f.progress)));
        ambientSpecs.push({
          label: theme.label.toUpperCase(),
          value: pct >= 100 ? 'PARSED OK' : `${shortFileSubtitle(f.fileName)} · ${pct}%`,
          isLive: false,
        });
      }

      if (ambientSpecs.length === 0) {
        ambientSpecs.push(
          { label: 'PASSPORT', value: 'READING MRZ…', isLive: false },
          { label: 'SCHOOL CERT', value: 'PARSING GRADES…', isLive: false },
          { label: 'MEDICAL', value: 'CHECKING VALIDITY…', isLive: false },
          { label: 'POLICE CLEAR', value: 'VERIFYING SEAL…', isLive: false },
          { label: 'STUDENT PHOTO', value: 'CHECKING RATIO…', isLive: false },
          { label: 'PARENT ID', value: 'EXTRACTING NID…', isLive: false }
        );
      } else if (livePool.length === 0 && snippetsRef.current.length > 0) {
        for (const snip of snippetsRef.current) {
          const [k, ...rest] = snip.split(':');
          if (k && rest.length > 0) {
            ambientSpecs.push({
              label: formatFieldLabel(k),
              value: rest.join(':').trim(),
              isLive: true,
            });
          }
        }
      }

      const pick = ambientSpecs[ambientCursor % ambientSpecs.length];
      ambientCursor += 1;
      return pick;
    };

    const makeStreamToken = (x: number): StreamToken => {
      const spec = buildNextTokenSpec();
      const colors = colorForLabel(spec.label);
      const labelText = `${spec.label}: `;
      const valueText = spec.value.length > 26 ? `${spec.value.slice(0, 25)}…` : spec.value;
      const totalChars = labelText.length + valueText.length;

      return {
        label: labelText,
        value: valueText,
        accentLight: colors.light,
        accentDark: colors.dark,
        x,
        width: totalChars * CHAR_W + 16,
        labelLen: labelText.length,
        isLive: spec.isLive,
      };
    };

    const ROW_COUNT = 10;
    const streamRows: StreamRow[] = Array.from({ length: ROW_COUNT }, (_, r) => {
      const row: StreamRow = {
        tokens: [],
        speedPx: 46 + (r % 4) * 9,
        gustPhase: r * 1.15,
      };
      const startX = W * lineXRatio + 28 + (r % 3) * 18;
      let cursorX = startX;
      while (cursorX < W + 160) {
        const tok = makeStreamToken(cursorX);
        row.tokens.push(tok);
        cursorX += tok.width + 22;
      }
      return row;
    });

    // Cover the ENTIRE height from top (0.11) to bottom (0.86) so the whole machine shreds documents!
    const lanes = [0.11, 0.23, 0.36, 0.49, 0.62, 0.74, 0.85, 0.18, 0.56, 0.79];
    let nextDocId = 1;
    let fileCursor = 0;

    const createDoc = (initialX: number, laneIdx: number): FloatingDoc => {
      const list = filesRef.current;
      const item = list.length > 0 ? list[fileCursor % list.length] : null;
      const theme = item
        ? classifyDocument(item.fileName, item.detectedType, fileCursor)
        : THEME_FALLBACK_ORDER[fileCursor % THEME_FALLBACK_ORDER.length];
      fileCursor += 1;

      const tiltPool = [-0.26, 0.16, -0.11, 0.23, -0.19, 0.12, -0.15, 0.2];
      return {
        id: nextDocId++,
        x: initialX,
        yNorm: lanes[laneIdx % lanes.length],
        vx: 56 + (laneIdx % 3) * 10,
        baseAngle: tiltPool[laneIdx % tiltPool.length],
        wobblePhase: laneIdx * 1.37 + Math.random() * 0.7,
        flutterFreq: 3.1 + (laneIdx % 3) * 0.6,
        width: 82,
        height: 68,
        theme,
        subLabel: item ? shortFileSubtitle(item.fileName) : theme.badge,
        lastShardX: -999,
      };
    };

    const docs: FloatingDoc[] = [
      createDoc(W * 0.08, 0),
      createDoc(W * 0.24, 1),
      createDoc(W * 0.14, 2),
      createDoc(W * 0.30, 3),
      createDoc(W * 0.05, 4),
      createDoc(W * 0.21, 5),
      createDoc(W * 0.28, 6),
      createDoc(W * 0.12, 7),
    ];

    const shards: ShardParticle[] = [];

    const spawnShredBurst = (
      x: number,
      yCenter: number,
      spreadY: number,
      count: number,
      palette: string[],
      paperTint: string
    ) => {
      for (let i = 0; i < count; i += 1) {
        if (shards.length > 360) shards.shift();
        const rKind = Math.random();
        const kind: ShardParticle['kind'] =
          rKind < 0.34
            ? 'chunk'
            : rKind < 0.64
            ? 'strip'
            : rKind < 0.8
            ? 'arc'
            : rKind < 0.92
            ? 'glyph'
            : 'spark';
        // Strong industrial wind blast shooting shredded paper pieces rightward across the stage
        shards.push({
          x: x + Math.random() * 10,
          y: yCenter + (Math.random() - 0.5) * spreadY,
          vx: 115 + Math.random() * 195,
          vy: (Math.random() - 0.5) * 120,
          angle: Math.random() * Math.PI * 2,
          vAngle: (Math.random() - 0.5) * 18,
          flutterPhase: Math.random() * Math.PI * 2,
          w: 6 + Math.random() * 11,
          h: 3 + Math.random() * 6,
          curve: (Math.random() - 0.5) * 9,
          life: 0,
          maxLife: 0.72 + Math.random() * 0.85,
          kind,
          char: SHARD_GLYPHS[Math.floor(Math.random() * SHARD_GLYPHS.length)],
          color: palette[Math.floor(Math.random() * palette.length)],
          paperTint,
        });
      }
    };

    // Pre-seed full-height wind-blown shreds from top to bottom on mount
    const seedLineX = W * lineXRatio;
    for (let k = 0; k < 8; k += 1) {
      const th = THEME_FALLBACK_ORDER[k % THEME_FALLBACK_ORDER.length];
      spawnShredBurst(
        seedLineX + Math.random() * 80,
        H * (0.1 + k * 0.1),
        48,
        14,
        th.shardColors,
        th.paperLight[0]
      );
    }

    const drawWindBlownPaper = (
      doc: FloatingDoc,
      yCenter: number,
      angle: number,
      timeSec: number,
      lineX: number,
      isDark: boolean
    ) => {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, lineX, H);
      ctx.clip();

      const hw = doc.width / 2;
      const hh = doc.height / 2;
      const fold = 12;

      const waveA = Math.sin(timeSec * doc.flutterFreq + doc.wobblePhase);
      const waveB = Math.cos(timeSec * (doc.flutterFreq * 0.82) + doc.wobblePhase * 1.3);
      const pitchY = 0.87 + 0.13 * Math.cos(timeSec * 2.1 + doc.wobblePhase);
      const airLift = 5 + Math.max(0, waveA) * 5;

      ctx.translate(doc.x, yCenter);
      ctx.rotate(angle);
      ctx.scale(1, pitchY);

      const traceFlutterSheet = (offsetX = 0, offsetY = 0) => {
        const tlX = -hw + offsetX + waveB * 2.0;
        const tlY = -hh + offsetY + waveA * 2.4;
        const trFoldX = hw - fold + offsetX;
        const trFoldY = -hh + offsetY - waveB * 1.8;
        const trSideX = hw + offsetX + waveA * 2.2;
        const trSideY = -hh + fold + offsetY;
        const brX = hw + offsetX - waveB * 2.0;
        const brY = hh + offsetY + waveA * 2.8;
        const blX = -hw + offsetX + waveA * 1.6;
        const blY = hh + offsetY - waveB * 2.2;

        ctx.beginPath();
        ctx.moveTo(tlX, tlY);
        ctx.quadraticCurveTo(offsetX, -hh + offsetY - waveA * 4.8, trFoldX, trFoldY);
        ctx.lineTo(trSideX, trSideY);
        ctx.quadraticCurveTo(hw + offsetX + waveB * 4.6, offsetY, brX, brY);
        ctx.quadraticCurveTo(offsetX, hh + offsetY + waveA * 5.0, blX, blY);
        ctx.quadraticCurveTo(-hw + offsetX - waveB * 4.0, offsetY, tlX, tlY);
        ctx.closePath();

        return { trFoldX, trFoldY, trSideX, trSideY };
      };

      // Airborne shadow
      ctx.save();
      traceFlutterSheet(airLift * 0.85, airLift * 1.25);
      ctx.fillStyle = isDark ? 'rgba(0, 0, 0, 0.36)' : 'rgba(15, 23, 42, 0.14)';
      ctx.fill();
      ctx.restore();

      const corners = traceFlutterSheet(0, 0);
      const [p0, p1] = isDark ? doc.theme.paperDark : doc.theme.paperLight;
      const paperGrad = ctx.createLinearGradient(-hw, -hh, hw, hh);
      paperGrad.addColorStop(0, p0);
      paperGrad.addColorStop(1, p1);
      ctx.fillStyle = paperGrad;
      ctx.fill();

      const accent = isDark ? doc.theme.accentDark : doc.theme.accentLight;
      const ribbon = isDark ? doc.theme.ribbonDark : doc.theme.ribbonLight;

      ctx.lineWidth = 1.65;
      ctx.strokeStyle = ribbon;
      ctx.stroke();

      ctx.save();
      traceFlutterSheet(0, 0);
      ctx.clip();
      ctx.fillStyle = ribbon;
      ctx.beginPath();
      ctx.moveTo(-hw - 4, -hh - 4);
      ctx.lineTo(hw + 4, -hh - 4);
      ctx.lineTo(hw + 4, -hh + 15);
      ctx.quadraticCurveTo(0, -hh + 15 - waveA * 2.5, -hw - 4, -hh + 15);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#FFFFFF';
      ctx.font = '800 7.5px "IBM Plex Mono", monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(doc.theme.badge, -hw + 7, -hh + 7.5);

      ctx.beginPath();
      ctx.moveTo(corners.trFoldX, corners.trFoldY);
      ctx.lineTo(corners.trFoldX + 1.5, corners.trSideY - 1.5);
      ctx.lineTo(corners.trSideX, corners.trSideY);
      ctx.closePath();
      ctx.fillStyle = isDark ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.86)';
      ctx.fill();
      ctx.strokeStyle = ribbon;
      ctx.lineWidth = 1.1;
      ctx.stroke();

      ctx.strokeStyle = isDark ? 'rgba(255,255,255,0.22)' : `${ribbon}44`;
      ctx.lineWidth = 1.35;
      ctx.lineCap = 'round';
      for (let ln = 0; ln < 2; ln += 1) {
        const ly = 14 + ln * 7;
        ctx.beginPath();
        ctx.moveTo(-hw + 8, ly);
        ctx.quadraticCurveTo(0, ly + waveA * 2.0, hw - 18, ly);
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.arc(hw - 11, hh - 11, 5.2, 0, Math.PI * 2);
      ctx.strokeStyle = `${ribbon}99`;
      ctx.lineWidth = 1.3;
      ctx.stroke();

      ctx.fillStyle = isDark ? '#FFFFFF' : '#0F172A';
      ctx.font = '700 10.5px "Plus Jakarta Sans", Inter, system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(doc.theme.label, -hw + 7, -2);

      ctx.fillStyle = accent;
      ctx.font = '600 7.5px "IBM Plex Mono", monospace';
      ctx.fillText(doc.subLabel, -hw + 7, 25);

      ctx.restore();
      ctx.restore();
    };

    let rafId = 0;
    let lastMs = performance.now();
    let spawnCooldown = 0;
    let ambientShredTimer = 0;
    let themeCycleIdx = 0;

    const renderFrame = (now: number) => {
      const dt = Math.min(0.04, Math.max(0.008, (now - lastMs) / 1000));
      lastMs = now;
      const timeSec = now / 1000;
      const isDark = document.documentElement.classList.contains('dark');
      const lineX = Math.round(W * lineXRatio);
      const lineTop = 14;
      const lineBottom = H - 36;

      if (!reducedMotion) {
        // Keep feeding wind-blown documents across all top-to-bottom lanes
        spawnCooldown -= dt;
        if (spawnCooldown <= 0 && docs.length < 9) {
          const laneIdx = nextDocId % lanes.length;
          docs.push(createDoc(-54, laneIdx));
          spawnCooldown = 0.42;
        }

        for (let i = docs.length - 1; i >= 0; i -= 1) {
          const d = docs[i];
          const windSurge = 1 + 0.22 * Math.sin(timeSec * 1.65 + d.wobblePhase);
          d.x += d.vx * windSurge * dt;

          const yCenter =
            d.yNorm * (H - 36) +
            10 +
            Math.sin(timeSec * 1.55 + d.wobblePhase) * 16 +
            Math.cos(timeSec * 0.9 + d.id) * 6;
          const halfDiag = Math.hypot(d.width / 2, d.height / 2);

          // Intense shredding burst as each document slices into the machine beam
          if (d.x + halfDiag * 0.8 >= lineX && d.x - halfDiag * 0.78 <= lineX) {
            if (d.x - d.lastShardX > 5.5) {
              d.lastShardX = d.x;
              const paperTint = isDark ? d.theme.paperDark[0] : d.theme.paperLight[0];
              spawnShredBurst(lineX, yCenter, 68, 7, d.theme.shardColors, paperTint);
            }
          }

          if (d.x - halfDiag > lineX + 6) {
            docs.splice(i, 1);
          }
        }

        // Continuous full-height shredding stream from top to bottom of the tall machine line
        ambientShredTimer += dt;
        if (ambientShredTimer >= 0.032) {
          ambientShredTimer = 0;
          const list = filesRef.current;
          const fileObj = list.length > 0 ? list[themeCycleIdx % list.length] : null;
          const th = fileObj
            ? classifyDocument(fileObj.fileName, fileObj.detectedType, themeCycleIdx)
            : THEME_FALLBACK_ORDER[themeCycleIdx % THEME_FALLBACK_ORDER.length];
          themeCycleIdx += 1;

          // Distribute shreds across top, upper-mid, lower-mid, and bottom of the machine line
          const bandY =
            lineTop + 14 + Math.random() * Math.max(40, lineBottom - lineTop - 28);
          const paperTint = isDark ? th.paperDark[0] : th.paperLight[0];
          spawnShredBurst(lineX, bandY, 36, 4, th.shardColors, paperTint);
        }

        // High-speed turbulent wind-blown shred physics
        const maxShardX = lineX + Math.min(235, Math.max(130, (W - lineX) * 0.42));
        for (let i = shards.length - 1; i >= 0; i -= 1) {
          const s = shards[i];
          s.life += dt;
          if (s.life >= s.maxLife || s.x > maxShardX) {
            shards.splice(i, 1);
            continue;
          }
          // Strong horizontal wind gust + swirling vertical eddies
          const gust = 1 + 0.35 * Math.sin(timeSec * 6.5 + s.y * 0.025 + s.flutterPhase);
          const swirlY =
            Math.sin(timeSec * 9.5 + s.flutterPhase + s.x * 0.03) * 135 +
            Math.cos(timeSec * 5.2 + s.y * 0.04) * 55;

          s.x += s.vx * gust * dt;
          s.y += (s.vy + swirlY) * dt;
          s.vy *= 0.965;
          s.angle += s.vAngle * dt;
        }

        // Advance streaming text tokens smoothly rightward
        const textSpawnX = lineX + 20;
        const textExitX = W + 28;
        for (let r = 0; r < streamRows.length; r += 1) {
          const row = streamRows[r];
          for (let t = row.tokens.length - 1; t >= 0; t -= 1) {
            row.tokens[t].x += row.speedPx * dt;
            if (row.tokens[t].x > textExitX) {
              row.tokens.splice(t, 1);
            }
          }
          let minX = Infinity;
          for (let t = 0; t < row.tokens.length; t += 1) {
            if (row.tokens[t].x < minX) minX = row.tokens[t].x;
          }
          if (minX === Infinity) {
            row.tokens.push(makeStreamToken(textSpawnX));
          } else if (minX > textSpawnX + 18) {
            const nextTok = makeStreamToken(0);
            nextTok.x = minX - 22 - nextTok.width;
            row.tokens.unshift(nextTok);
          }
        }
      }

      // Render frame
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      // Pure solid backdrop handled by container surface
      // Full-canvas fast wind stream trails (left intake -> right gale blast)
      ctx.save();
      ctx.lineWidth = 1.2;
      for (let wIdx = 0; wIdx < 7; wIdx += 1) {
        const baseY = 26 + ((H - 68) * wIdx) / 6;
        const speed = wIdx % 2 === 0 ? 190 : 145;
        const shift = ((timeSec * speed + wIdx * 110) % (W + 180)) - 90;
        const isRightBlast = shift > lineX;
        ctx.strokeStyle = isDark
          ? isRightBlast
            ? 'rgba(125, 211, 252, 0.16)'
            : 'rgba(147, 197, 253, 0.12)'
          : isRightBlast
          ? 'rgba(59, 130, 246, 0.15)'
          : 'rgba(59, 130, 246, 0.11)';
        ctx.beginPath();
        ctx.moveTo(shift - 95, baseY);
        ctx.bezierCurveTo(
          shift - 30,
          baseY - 16 * Math.sin(timeSec * 2.4 + wIdx),
          shift + 35,
          baseY + 16 * Math.cos(timeSec * 2.1 + wIdx),
          shift + 110,
          baseY + 4 * Math.sin(timeSec * 3.1 + wIdx)
        );
        ctx.stroke();
      }
      ctx.restore();

      // 1. Wind-blown colorful documents entering from top to bottom on the left
      for (let i = 0; i < docs.length; i += 1) {
        const d = docs[i];
        const yCenter =
          d.yNorm * (H - 36) +
          10 +
          Math.sin(timeSec * 1.55 + d.wobblePhase) * 16 +
          Math.cos(timeSec * 0.9 + d.id) * 6;
        const angle = d.baseAngle + Math.sin(timeSec * 1.75 + d.wobblePhase) * 0.14;
        drawWindBlownPaper(d, yCenter, angle, timeSec, lineX, isDark);
      }

      // 2. Extracted words: turbulent near the shredder beam, smoothly settling into crisp stable lines
      const textClipLeft = lineX + 16;
      const textEndX = W - 14;
      const settleDist = Math.max(110, Math.min(195, (textEndX - textClipLeft) * 0.37));
      const topMargin = 24;
      const bottomMargin = 48;
      const usableH = Math.max(120, H - topMargin - bottomMargin);

      ctx.save();
      ctx.beginPath();
      ctx.rect(textClipLeft, 10, Math.max(24, textEndX - textClipLeft), H - 44);
      ctx.clip();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      for (let r = 0; r < streamRows.length; r += 1) {
        const row = streamRows[r];
        const rowY = topMargin + (r / Math.max(1, streamRows.length - 1)) * usableH;

        for (let t = 0; t < row.tokens.length; t += 1) {
          const tok = row.tokens[t];
          if (tok.x + tok.width < textClipLeft || tok.x > textEndX) continue;

          const distFromBeam = Math.max(0, tok.x + tok.width * 0.35 - textClipLeft);
          const emergeAlpha = Math.min(1, Math.max(0.24, distFromBeam / 56));
          const rightDist = textEndX - (tok.x + tok.width * 0.5);
          const rightFade = rightDist < 34 ? Math.max(0, rightDist / 34) : 1;
          const baseAlpha = Math.min(1, emergeAlpha * rightFade);
          if (baseAlpha <= 0.02) continue;

          const fullStr = `${tok.label}${tok.value}`;

          // Subtle background pill that levels out smoothly after the shredder blast zone
          if (tok.isLive) {
            const pillDist = Math.max(0, tok.x + tok.width * 0.5 - textClipLeft);
            const pillTurb = Math.pow(Math.max(0, 1 - pillDist / settleDist), 1.8);
            const pillSwayY =
              pillTurb > 0.005
                ? Math.sin(timeSec * 4.8 - tok.x * 0.025 + r * 1.4) * 2.4 * pillTurb
                : 0;
            ctx.save();
            ctx.globalAlpha = baseAlpha * 0.9;
            ctx.fillStyle = isDark
              ? 'rgba(255, 255, 255, 0.07)'
              : 'rgba(241, 245, 249, 0.92)';
            ctx.beginPath();
            ctx.roundRect(tok.x - 4, rowY + pillSwayY - 9.5, tok.width - 6, 19, 5);
            ctx.fill();
            ctx.restore();
          }

          // Render letter-by-letter near the beam for shred emergence, then completely stable & crisp after settleDist
          for (let c = 0; c < fullStr.length; c += 1) {
            const ch = fullStr[c];
            if (ch === ' ') continue;
            const charX = tok.x + c * CHAR_W + CHAR_W * 0.5;
            if (charX < textClipLeft - 4 || charX > textEndX + 4) continue;

            const charDist = Math.max(0, charX - textClipLeft);
            const rawDecay = Math.max(0, 1 - charDist / settleDist);
            // Smooth quadratic-ease decay to exact 0 turbulence at settleDist
            const turb = rawDecay * rawDecay;

            const isLabelChar = c < tok.labelLen;
            ctx.save();
            if (turb > 0.004) {
              const windWave = Math.sin(timeSec * 6.0 - charX * 0.04 + r * 1.7 + c * 0.36);
              const microGust = Math.cos(timeSec * 9.5 + c * 1.2 + r * 2.1);

              const swayY = (windWave * 5.2 + microGust * 1.6) * turb;
              const swayX = Math.sin(timeSec * 7.5 + c * 0.85 + r) * 2.2 * turb;
              const charTilt = (windWave * 0.18 + microGust * 0.04) * turb;
              const charAlpha = baseAlpha * (1 - 0.16 * turb + 0.16 * turb * Math.sin(timeSec * 8.5 + c * 0.7 + r));

              ctx.translate(charX + swayX, rowY + swayY);
              ctx.rotate(charTilt);
              ctx.globalAlpha = Math.max(0.08, Math.min(1, charAlpha));
            } else {
              // Completely stabilized, crisp, level text inside & beyond the marked zone
              ctx.translate(charX, rowY);
              ctx.globalAlpha = baseAlpha;
            }

            if (isLabelChar) {
              ctx.font = '700 11.5px "IBM Plex Mono", ui-monospace, monospace';
              ctx.fillStyle = isDark ? tok.accentDark : tok.accentLight;
            } else {
              ctx.font = tok.isLive
                ? '700 11.5px "IBM Plex Mono", ui-monospace, monospace'
                : '600 11.5px "IBM Plex Mono", ui-monospace, monospace';
              ctx.fillStyle = isDark ? '#F8FAFC' : '#0F172A';
            }
            ctx.fillText(ch, 0, 0);
            ctx.restore();
          }
        }
      }
      ctx.restore();

      // 3. Full-height wind-blasted torn paper chunks & shreds ("tukra tukra" top-to-bottom)
      ctx.save();
      ctx.beginPath();
      ctx.rect(lineX - 4, 8, W - lineX, H - 40);
      ctx.clip();

      for (let i = 0; i < shards.length; i += 1) {
        const s = shards[i];
        const lifeT = s.life / s.maxLife;
        const fadeOut = lifeT < 0.18 ? lifeT / 0.18 : Math.max(0, 1 - (lifeT - 0.18) / 0.82);
        const alpha = fadeOut * 0.95;
        if (alpha <= 0.02) continue;

        // 3D paper flutter foreshortening as shreds tumble in high wind
        const flutterScaleY = 0.38 + 0.62 * Math.abs(Math.cos(timeSec * 14 + s.flutterPhase));

        ctx.save();
        ctx.translate(s.x, s.y);
        ctx.rotate(s.angle);
        ctx.scale(1, s.kind === 'glyph' || s.kind === 'spark' ? 1 : flutterScaleY);
        ctx.globalAlpha = alpha;

        if (s.kind === 'chunk') {
          // Torn jagged paper fragment with paper body + colored ink edge
          const hw = s.w * 0.5;
          const hh = s.h * 0.5;
          ctx.beginPath();
          ctx.moveTo(-hw, -hh);
          ctx.lineTo(hw * 0.6, -hh * 0.85);
          ctx.lineTo(hw, hh * 0.45);
          ctx.lineTo(-hw * 0.35, hh);
          ctx.closePath();
          ctx.fillStyle = s.paperTint;
          ctx.fill();
          ctx.lineWidth = 1.35;
          ctx.strokeStyle = s.color;
          ctx.stroke();
        } else if (s.kind === 'strip') {
          // Twisted shredded paper ribbon flying in the gale
          ctx.fillStyle = s.color;
          ctx.beginPath();
          ctx.moveTo(-s.w * 0.65, -1.7);
          ctx.quadraticCurveTo(0, s.curve * 0.7, s.w * 0.65, -1.1);
          ctx.lineTo(s.w * 0.5, 2.2);
          ctx.quadraticCurveTo(0, s.curve * 0.7 + 2.5, -s.w * 0.55, 1.8);
          ctx.closePath();
          ctx.fill();
        } else if (s.kind === 'glyph') {
          ctx.fillStyle = s.color;
          ctx.font = '700 9.5px "IBM Plex Mono", monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(s.char, 0, 0);
        } else if (s.kind === 'spark') {
          ctx.fillStyle = s.color;
          ctx.beginPath();
          ctx.arc(0, 0, 2.1, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.strokeStyle = s.color;
          ctx.lineWidth = 1.6;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(-s.w * 0.5, 0);
          ctx.quadraticCurveTo(0, s.curve, s.w * 0.5, 0);
          ctx.stroke();
        }
        ctx.restore();
      }
      ctx.restore();

      // 4. Giant tall vertical shredder / optical laser machine line ("lomba line" top-to-bottom)
      const haloGrad = ctx.createLinearGradient(lineX - 20, 0, lineX + 26, 0);
      haloGrad.addColorStop(0, 'rgba(37, 99, 235, 0)');
      haloGrad.addColorStop(0.42, isDark ? 'rgba(56, 189, 248, 0.3)' : 'rgba(59, 130, 246, 0.22)');
      haloGrad.addColorStop(0.62, isDark ? 'rgba(232, 121, 249, 0.24)' : 'rgba(236, 72, 153, 0.18)');
      haloGrad.addColorStop(1, 'rgba(236, 72, 153, 0)');
      ctx.fillStyle = haloGrad;
      ctx.fillRect(lineX - 20, lineTop, 46, lineBottom - lineTop);

      // Subtle animated machine cutter notches along the vertical shredder blade
      ctx.save();
      const notchSpacing = 22;
      const notchShift = (timeSec * 72) % notchSpacing;
      ctx.strokeStyle = isDark ? 'rgba(255, 255, 255, 0.24)' : 'rgba(15, 23, 42, 0.16)';
      ctx.lineWidth = 1.2;
      for (let ny = lineTop + notchShift; ny < lineBottom; ny += notchSpacing) {
        ctx.beginPath();
        ctx.moveTo(lineX - 5, ny);
        ctx.lineTo(lineX + 5, ny + 3);
        ctx.stroke();
      }
      ctx.restore();

      const beamGrad = ctx.createLinearGradient(0, lineTop, 0, lineBottom);
      beamGrad.addColorStop(0, '#06B6D4');
      beamGrad.addColorStop(0.32, '#3B82F6');
      beamGrad.addColorStop(0.68, '#EC4899');
      beamGrad.addColorStop(1, '#F59E0B');

      ctx.beginPath();
      ctx.moveTo(lineX, lineTop);
      ctx.lineTo(lineX, lineBottom);
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.strokeStyle = beamGrad;
      ctx.stroke();

      // Dual opposing optical scan pulses sweeping top-to-bottom on the machine blade
      const pulseY1 =
        lineTop + ((Math.sin(timeSec * 2.5) * 0.5 + 0.5) * (lineBottom - lineTop));
      const pulseY2 =
        lineTop + ((Math.cos(timeSec * 1.9) * 0.5 + 0.5) * (lineBottom - lineTop));
      for (const py of [pulseY1, pulseY2]) {
        const pulseGrad = ctx.createRadialGradient(lineX, py, 1, lineX, py, 18);
        pulseGrad.addColorStop(0, '#FFFFFF');
        pulseGrad.addColorStop(0.45, 'rgba(56, 189, 248, 0.72)');
        pulseGrad.addColorStop(1, 'rgba(56, 189, 248, 0)');
        ctx.fillStyle = pulseGrad;
        ctx.beginPath();
        ctx.arc(lineX, py, 18, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();

      if (!reducedMotion) {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };

    rafId = window.requestAnimationFrame(renderFrame);

    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, []);

  const capturedCount = liveFields.filter((f) => Boolean(f.value)).length;

  return (
    <div
      ref={containerRef}
      aria-label="Wind-blown documents shredded from top to bottom inside scanner machine and converted into wind-fluttered extracted text"
      className="relative h-[390px] w-full overflow-hidden rounded-2xl border border-slate-200/90 bg-white sm:h-[450px] lg:h-[480px] dark:border-pink-400/20 dark:bg-[#190B16]"
    >
      <canvas ref={canvasRef} className="block h-full w-full" />
      <div className="pointer-events-none absolute bottom-2.5 left-4 right-4 flex items-center justify-between text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]/90 dark:text-[#E3AFC6]/90">
        <span>Uploaded Docs ({files.length})</span>
        <span className="bg-gradient-to-r from-[#06B6D4] via-[#3B82F6] to-[#EC4899] bg-clip-text font-extrabold text-transparent">
          OCR Shredder Beam · {overallProgress}%
        </span>
        <span>Live Extracted Data ({capturedCount})</span>
      </div>
    </div>
  );
}
