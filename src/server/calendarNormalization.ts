/**
 * Strict International Gregorian (AD) Date Normalization & Calendar Conversion Engine.
 *
 * Detects and converts non-Gregorian dates from:
 * - Ethiopian Calendar (E.C. / EC / ዓ.ም / Meskerem..Pagume)
 * - Nepali Bikram Sambat (B.S. / BS / वि.सं. / Baishakh..Chaitra, years >= 1950)
 * - Thai Buddhist Era (B.E. / BE / พ.ศ., Gregorian = BE - 543)
 * - Islamic Hijri Calendar (A.H. / AH / هـ / Muharram..Dhul Hijjah)
 * - Bengali Calendar (B.S. < 1600 / বাংলা সন / বঙ্গাব্দ / Boishakh..Choitro)
 *
 * Also extracts dual-calendar Companion References (e.g. "2026 (2018 E.C.)") across all
 * documents of the same applicant so local calendar dates in companion documents confirm exact
 * Gregorian years/months and never leak raw local years into Gregorian output fields.
 */

export type DetectedCalendarKind =
  | 'gregorian'
  | 'ethiopian'
  | 'nepali_bs'
  | 'thai_be'
  | 'islamic_ah'
  | 'bengali';

export interface CompanionCalendarRef {
  calendar: Exclude<DetectedCalendarKind, 'gregorian'>;
  localYear: number;
  localMonth?: number;
  gregorianYear: number;
  gregorianMonth?: number;
  gregorianIso?: string;
  sourceDocument?: string;
  rawText: string;
}

export interface NormalizedCalendarDateResult {
  /** Best Gregorian value: YYYY-MM-DD if day is known, else YYYY-MM if month is known, else YYYY */
  gregorianValue: string | null;
  /** Full YYYY-MM-DD only when day precision exists (or deterministically converted with day) */
  isoDate: string | null;
  /** YYYY-MM when month & year are known */
  yearMonth: string | null;
  /** YYYY */
  yearOnly: string | null;
  /** Detected source calendar (null if unparseable) */
  calendar: DetectedCalendarKind | null;
  /** True when a non-Gregorian calendar conversion occurred */
  convertedFromLocal: boolean;
  /** Raw trimmed input */
  rawText: string;
  /** Audit note preserving the original non-Gregorian text & conversion result */
  originalDateNote?: string;
}

const BENGALI_DIGITS: Record<string, string> = {
  '০': '0',
  '১': '1',
  '২': '2',
  '৩': '3',
  '৪': '4',
  '৫': '5',
  '৬': '6',
  '৭': '7',
  '৮': '8',
  '৯': '9',
};

const ARABIC_INDIC_DIGITS: Record<string, string> = {
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
};

const ETHIOPIC_DIGITS: Record<string, string> = {
  '፩': '1',
  '፪': '2',
  '፫': '3',
  '፬': '4',
  '፭': '5',
  '፮': '6',
  '፯': '7',
  '፰': '8',
  '፱': '9',
};

export function normalizeLocalizedDigits(input: string): string {
  return input
    .replace(/[০-৯]/g, (ch) => BENGALI_DIGITS[ch] ?? ch)
    .replace(/[٠-٩۰-۹]/g, (ch) => ARABIC_INDIC_DIGITS[ch] ?? ch)
    .replace(/[፩-፱]/g, (ch) => ETHIOPIC_DIGITS[ch] ?? ch);
}

function pad2(n: number): string {
  return String(Math.floor(n)).padStart(2, '0');
}

export function isValidGregorianDate(y: number, m: number, d: number): boolean {
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function gregorianToJdn(y: number, m: number, d: number): number {
  const a = Math.floor((14 - m) / 12);
  const y1 = y + 4800 - a;
  const m1 = m + 12 * a - 3;
  return (
    d +
    Math.floor((153 * m1 + 2) / 5) +
    365 * y1 +
    Math.floor(y1 / 4) -
    Math.floor(y1 / 100) +
    Math.floor(y1 / 400) -
    32045
  );
}

export function jdnToGregorian(jdn: number): { year: number; month: number; day: number } {
  const f = jdn + 1401 + Math.floor((Math.floor((4 * jdn + 274277) / 146097) * 3) / 4) - 38;
  const e = 4 * f + 3;
  const g = Math.floor((e % 1461) / 4);
  const h = 5 * g + 2;
  const day = Math.floor((h % 153) / 5) + 1;
  const month = ((Math.floor(h / 153) + 2) % 12) + 1;
  const year = Math.floor(e / 1461) - 4716 + Math.floor((12 + 2 - month) / 12);
  return { year, month, day };
}

function formatJdnIso(jdn: number): string {
  const g = jdnToGregorian(jdn);
  return `${String(g.year).padStart(4, '0')}-${pad2(g.month)}-${pad2(g.day)}`;
}

/**
 * Astronomical JDN conversion for Ethiopian Calendar (exact to the day).
 * 1 Meskerem 2018 E.C. -> 2025-09-11; 1 Meskerem 2019 E.C. -> 2026-09-11.
 */
export function ethiopianToGregorianIso(year: number, month: number, day: number): string | null {
  if (year < 1850 || year > 2100 || month < 1 || month > 13 || day < 1 || day > 30) {
    return null;
  }
  const maxDay = month === 13 ? (year % 4 === 3 ? 6 : 5) : 30;
  if (day > maxDay) return null;
  const jdn = 1724220 + 365 * (year - 1) + Math.floor(year / 4) + 30 * (month - 1) + day;
  return formatJdnIso(jdn);
}

/**
 * Tabular Islamic (Kuwaiti) Hijri to Gregorian JDN conversion.
 * 1 Muharram 1446 A.H. -> 2024-07-07.
 */
export function hijriToGregorianIso(year: number, month: number, day: number): string | null {
  if (year < 1300 || year > 1600 || month < 1 || month > 12 || day < 1 || day > 30) {
    return null;
  }
  const jdn =
    Math.floor((11 * year + 3) / 30) +
    354 * year +
    30 * month -
    Math.floor((month - 1) / 2) +
    day +
    1948439 -
    385;
  return formatJdnIso(jdn);
}

/**
 * Revised Bangla Academy calendar conversion (1 Boishakh = Apr 14 of BS + 593).
 */
export function bengaliToGregorianIso(year: number, month: number, day: number): string | null {
  if (year < 1300 || year > 1550 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const gregStartYear = year + 593;
  const nextGregYear = gregStartYear + 1;
  const isNextGregLeap =
    (nextGregYear % 4 === 0 && nextGregYear % 100 !== 0) || nextGregYear % 400 === 0;
  const monthDays = [31, 31, 31, 31, 31, 31, 30, 30, 30, 30, isNextGregLeap ? 30 : 29, 30];
  if (day > monthDays[month - 1]) return null;

  let offset = day - 1;
  for (let i = 0; i < month - 1; i += 1) {
    offset += monthDays[i];
  }
  const baseJdn = gregorianToJdn(gregStartYear, 4, 14);
  return formatJdnIso(baseJdn + offset);
}

/**
 * Nepali Bikram Sambat conversion (exact within solar anchor +/- 1 day across modern years).
 * 1 Baishakh YYYY BS falls on April 13/14 of (YYYY - 57).
 */
export function nepaliBsToGregorianIso(year: number, month: number, day: number): string | null {
  if (year < 1950 || year > 2150 || month < 1 || month > 12 || day < 1 || day > 32) {
    return null;
  }
  const gregStartYear = year - 57;
  // Standard mean solar BS month durations
  const monthDays = [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30];
  let offset = day - 1;
  for (let i = 0; i < month - 1; i += 1) {
    offset += monthDays[i];
  }
  const baseJdn = gregorianToJdn(gregStartYear, 4, 14);
  return formatJdnIso(baseJdn + offset);
}

const GREGORIAN_MONTHS: Record<string, number> = {
  JAN: 1,
  JANUARY: 1,
  FEB: 2,
  FEBRUARY: 2,
  MAR: 3,
  MARCH: 3,
  APR: 4,
  APRIL: 4,
  MAY: 5,
  JUN: 6,
  JUNE: 6,
  JUL: 7,
  JULY: 7,
  AUG: 8,
  AUGUST: 8,
  SEP: 9,
  SEPT: 9,
  SEPTEMBER: 9,
  OCT: 10,
  OCTOBER: 10,
  NOV: 11,
  NOVEMBER: 11,
  DEC: 12,
  DECEMBER: 12,
};

const ETHIOPIAN_MONTHS: Record<string, number> = {
  MESKEREM: 1,
  MASKARAM: 1,
  TIKIMT: 2,
  TEKEMT: 2,
  TIKEMT: 2,
  TEQEMT: 2,
  HIDAR: 3,
  HEDAR: 3,
  TAHSAS: 4,
  TAHISAS: 4,
  TIR: 5,
  TER: 5,
  YEKATIT: 6,
  MEGABIT: 7,
  MIAZIA: 8,
  MIYAZIA: 8,
  MIYAZIYA: 8,
  GINBOT: 9,
  GENBOT: 9,
  SENE: 10,
  HAMLE: 11,
  NEHASE: 12,
  PAGUME: 13,
  PUAGUME: 13,
  PAGUMEN: 13,
};

const NEPALI_MONTHS: Record<string, number> = {
  BAISHAKH: 1,
  BAISAKH: 1,
  VAISAKHA: 1,
  JESTHA: 2,
  JETH: 2,
  ASHADH: 3,
  ASAR: 3,
  ASHAR: 3,
  SHRAWAN: 4,
  SHRAVAN: 4,
  SAWAN: 4,
  BHADRA: 5,
  BHADAU: 5,
  ASHWIN: 6,
  ASOJ: 6,
  ASWIN: 6,
  KARTIK: 7,
  MANGSIR: 8,
  MARGA: 8,
  MARGASHIRSHA: 8,
  POUSH: 9,
  PAUSH: 9,
  PUS: 9,
  MAGH: 10,
  FALGUN: 11,
  PHALGUN: 11,
  CHAITRA: 12,
  CHAIT: 12,
};

const HIJRI_MONTHS: Record<string, number> = {
  MUHARRAM: 1,
  MOHARRAM: 1,
  SAFAR: 2,
  'RABI AL-AWWAL': 3,
  'RABI UL-AWWAL': 3,
  'RABI I': 3,
  'RABI AL-THANI': 4,
  'RABI UL-THANI': 4,
  'RABI AL-AKHIR': 4,
  'RABI II': 4,
  'JUMADA AL-AWWAL': 5,
  'JUMADA UL-AWWAL': 5,
  'JUMADA I': 5,
  'JUMADA AL-THANI': 6,
  'JUMADA AL-AKHIRA': 6,
  'JUMADA II': 6,
  RAJAB: 7,
  SHABAN: 8,
  "SHA'BAN": 8,
  RAMADAN: 9,
  RAMZAN: 9,
  SHAWWAL: 10,
  'DHUL QADAH': 11,
  'ZUL QADAH': 11,
  'DHU AL-QADAH': 11,
  'DHUL HIJJAH': 12,
  'ZUL HIJJAH': 12,
  'DHU AL-HIJJAH': 12,
};

const BENGALI_MONTHS: Record<string, number> = {
  BOISHAKH: 1,
  BAISHAKH: 1,
  BAISAKH: 1,
  বৈশাখ: 1,
  JOISHTHO: 2,
  JAISHTHA: 2,
  জ্যৈষ্ঠ: 2,
  ASHARH: 3,
  ASHAR: 3,
  আষাঢ়: 3,
  SRABON: 4,
  SHRABAN: 4,
  শ্রাবণ: 4,
  BHADRO: 5,
  BHADRA: 5,
  ভাদ্র: 5,
  ASHWIN: 6,
  আশ্বিন: 6,
  KARTIK: 7,
  কার্তিক: 7,
  OGRAHAYON: 8,
  AGRAHAYAN: 8,
  অগ্রহায়ণ: 8,
  POUSH: 9,
  পৌষ: 9,
  MAGH: 10,
  মাঘ: 10,
  FALGUN: 11,
  PHALGUN: 11,
  ফাল্গুন: 11,
  CHOITRO: 12,
  CHAITRA: 12,
  চৈত্র: 12,
};

function findMonthMatch(
  textUpper: string,
  map: Record<string, number>
): { name: string; month: number } | null {
  for (const [key, m] of Object.entries(map)) {
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = /[^\x00-\x7F]/.test(key)
      ? new RegExp(escaped, 'i')
      : new RegExp(`\\b${escaped}\\b`, 'i');
    if (re.test(textUpper)) {
      return { name: key, month: m };
    }
  }
  return null;
}

function detectExplicitCalendarMarker(
  rawNormalized: string,
  countryHint?: string
): Exclude<DetectedCalendarKind, 'gregorian'> | 'gregorian' | null {
  const upper = rawNormalized.toUpperCase();
  const cLower = (countryHint || '').toLowerCase();

  if (/\b(?:E\.?\s*C\.?|ETHIOPIAN(?:\s+CALENDAR)?)(?!\w)/i.test(upper) || /ዓ\.ም/.test(rawNormalized)) {
    return 'ethiopian';
  }
  if (findMonthMatch(upper, ETHIOPIAN_MONTHS)) {
    return 'ethiopian';
  }

  if (/\b(?:B\.?\s*E\.?|BUDDHIST\s+ERA)(?!\w)/i.test(upper) || /พ\.ศ\.?/.test(rawNormalized)) {
    return 'thai_be';
  }

  if (/\b(?:A\.?\s*H\.?|HIJRI)(?!\w)/i.test(upper) || /هـ/.test(rawNormalized) || findMonthMatch(upper, HIJRI_MONTHS)) {
    return 'islamic_ah';
  }

  const hasBengaliScriptOrTag =
    /বাংলা\s*সন|বঙ্গাব্দ|BANGABDA|BENGALI/i.test(rawNormalized) ||
    /[\u0980-\u09FF]/.test(rawNormalized);
  if (hasBengaliScriptOrTag) {
    return 'bengali';
  }

  if (/\b(?:B\.?\s*S\.?|BIKRAM\s+SAMBAT|BIKRAM\s+SAMWAT)(?!\w)/i.test(upper) || /वि\.सं\.?/.test(rawNormalized)) {
    const yrMatch = /\b(\d{4})\b/.exec(upper);
    const yr = yrMatch ? Number(yrMatch[1]) : 0;
    if (yr > 0 && yr < 1700) {
      return 'bengali';
    }
    if (yr >= 1950) {
      return 'nepali_bs';
    }
    return cLower.includes('bangladesh') ? 'bengali' : 'nepali_bs';
  }

  if (findMonthMatch(upper, NEPALI_MONTHS)) {
    const yrMatch = /\b(\d{4})\b/.exec(upper);
    const yr = yrMatch ? Number(yrMatch[1]) : 0;
    if (yr > 0 && yr < 1700) return 'bengali';
    return 'nepali_bs';
  }

  if (/\b(?:G\.?\s*C\.?|A\.?\s*D\.?|GREGORIAN)(?!\w)/i.test(upper)) {
    return 'gregorian';
  }

  return null;
}

function parsePureGregorianDate(cleaned: string): {
  gregorianValue: string | null;
  isoDate: string | null;
  yearMonth: string | null;
  yearOnly: string | null;
} {
  // 1. YYYY-MM-DD / YYYY/MM/DD / YYYY.MM.DD
  const isoMatch = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(cleaned);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (isValidGregorianDate(y, m, d)) {
      const iso = `${String(y).padStart(4, '0')}-${pad2(m)}-${pad2(d)}`;
      return { gregorianValue: iso, isoDate: iso, yearMonth: iso.slice(0, 7), yearOnly: iso.slice(0, 4) };
    }
  }

  // 2. DD/MM/YYYY or DD-MM-YYYY (with MM-DD-YYYY guard if month > 12)
  const dmyMatch = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(cleaned);
  if (dmyMatch) {
    let d = Number(dmyMatch[1]);
    let m = Number(dmyMatch[2]);
    const y = Number(dmyMatch[3]);
    if (m > 12 && d <= 12) {
      [d, m] = [m, d];
    }
    if (isValidGregorianDate(y, m, d)) {
      const iso = `${String(y).padStart(4, '0')}-${pad2(m)}-${pad2(d)}`;
      return { gregorianValue: iso, isoDate: iso, yearMonth: iso.slice(0, 7), yearOnly: iso.slice(0, 4) };
    }
  }

  // 3. "13 OCT 2003" or "13 OCTOBER 2003"
  const dMonY = /^(\d{1,2})[\s,-]+([A-Za-z]{3,9})[\s,-]+(\d{4})$/.exec(cleaned);
  if (dMonY) {
    const d = Number(dMonY[1]);
    const m = GREGORIAN_MONTHS[dMonY[2].toUpperCase()];
    const y = Number(dMonY[3]);
    if (m && isValidGregorianDate(y, m, d)) {
      const iso = `${String(y).padStart(4, '0')}-${pad2(m)}-${pad2(d)}`;
      return { gregorianValue: iso, isoDate: iso, yearMonth: iso.slice(0, 7), yearOnly: iso.slice(0, 4) };
    }
  }

  // 4. "OCT 13, 2003"
  const monDY = /^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})$/.exec(cleaned);
  if (monDY) {
    const m = GREGORIAN_MONTHS[monDY[1].toUpperCase()];
    const d = Number(monDY[2]);
    const y = Number(monDY[3]);
    if (m && isValidGregorianDate(y, m, d)) {
      const iso = `${String(y).padStart(4, '0')}-${pad2(m)}-${pad2(d)}`;
      return { gregorianValue: iso, isoDate: iso, yearMonth: iso.slice(0, 7), yearOnly: iso.slice(0, 4) };
    }
  }

  // 5. YYYY-MM / YYYY/MM / YYYY.MM
  const ym = /^(\d{4})[-/.](\d{1,2})$/.exec(cleaned);
  if (ym) {
    const y = Number(ym[1]);
    const m = Number(ym[2]);
    if (y >= 1900 && y <= 2100 && m >= 1 && m <= 12) {
      const val = `${String(y).padStart(4, '0')}-${pad2(m)}`;
      return { gregorianValue: val, isoDate: null, yearMonth: val, yearOnly: String(y).padStart(4, '0') };
    }
  }

  // 6. "AUG 2026" / "June 2024" / "AUG, 2026"
  const monY = /^([A-Za-z]{3,9}),?\s+(\d{4})$/.exec(cleaned);
  if (monY) {
    const m = GREGORIAN_MONTHS[monY[1].toUpperCase()];
    const y = Number(monY[2]);
    if (m && y >= 1900 && y <= 2100) {
      const val = `${String(y).padStart(4, '0')}-${pad2(m)}`;
      return { gregorianValue: val, isoDate: null, yearMonth: val, yearOnly: String(y).padStart(4, '0') };
    }
  }

  // 7. Year only "2026"
  const yOnly = /^(\d{4})$/.exec(cleaned);
  if (yOnly) {
    const y = Number(yOnly[1]);
    if (y >= 1900 && y <= 2100) {
      const val = String(y).padStart(4, '0');
      return { gregorianValue: val, isoDate: null, yearMonth: null, yearOnly: val };
    }
  }

  return { gregorianValue: null, isoDate: null, yearMonth: null, yearOnly: null };
}

/**
 * Extracts explicit dual-calendar cross-references like:
 * - "2026 (2018 E.C.)"
 * - "AUG 2026 / AUG 2018 E.C."
 * - "2018 E.C. (2026)"
 * - "2081 B.S. (2024)"
 * - "2567 B.E. (2024)"
 */
export function extractCompanionRefsFromText(
  rawText: string,
  sourceDocument?: string
): CompanionCalendarRef[] {
  const refs: CompanionCalendarRef[] = [];
  if (!rawText || typeof rawText !== 'string') return refs;
  const text = normalizeLocalizedDigits(rawText.trim());

  // Pattern A: Gregorian before local in parentheses/slash: "2026 (2018 E.C.)" or "2026-08 (AUG 2018 E.C.)"
  const dualForward =
    /((?:\d{4}(?:[-/.]\d{1,2}(?:[-/.]\d{1,2})?)?)|(?:[A-Za-z]{3,9}\s+\d{4}))\s*(?:\(|\/)\s*([^()/\n]{3,40}?\b(?:E\.?\s*C\.?|B\.?\s*S\.?|B\.?\s*E\.?|A\.?\s*H\.?)(?!\w)[^()/\n]*)\)?/gi;
  let m: RegExpExecArray | null;
  while ((m = dualForward.exec(text)) !== null) {
    const gregPart = m[1].trim();
    const localPart = m[2].trim();
    const gregParsed = parsePureGregorianDate(gregPart);
    const localCal = detectExplicitCalendarMarker(localPart);
    const localYrMatch = /\b(\d{4})\b/.exec(localPart);
    if (gregParsed.yearOnly && localCal && localCal !== 'gregorian' && localYrMatch) {
      const gregYear = Number(gregParsed.yearOnly);
      if (gregYear >= 1950 && gregYear <= 2050) {
        refs.push({
          calendar: localCal,
          localYear: Number(localYrMatch[1]),
          gregorianYear: gregYear,
          gregorianMonth: gregParsed.yearMonth ? Number(gregParsed.yearMonth.slice(5, 7)) : undefined,
          gregorianIso: gregParsed.isoDate || undefined,
          sourceDocument,
          rawText: m[0].trim(),
        });
      }
    }
  }

  // Pattern B: Local before Gregorian: "2018 E.C. (2026)" or "2081 B.S. (2024-07-30)"
  const dualReverse =
    /([^()/\n]{3,40}?\b(?:E\.?\s*C\.?|B\.?\s*S\.?|B\.?\s*E\.?|A\.?\s*H\.?)(?!\w)[^()/\n]*)\s*(?:\(|\/)\s*((?:\d{4}(?:[-/.]\d{1,2}(?:[-/.]\d{1,2})?)?)|(?:[A-Za-z]{3,9}\s+\d{4}))\)?/gi;
  while ((m = dualReverse.exec(text)) !== null) {
    const localPart = m[1].trim();
    const gregPart = m[2].trim();
    const gregParsed = parsePureGregorianDate(gregPart);
    const localCal = detectExplicitCalendarMarker(localPart);
    const localYrMatch = /\b(\d{4})\b/.exec(localPart);
    if (gregParsed.yearOnly && localCal && localCal !== 'gregorian' && localYrMatch) {
      const gregYear = Number(gregParsed.yearOnly);
      if (gregYear >= 1950 && gregYear <= 2050) {
        refs.push({
          calendar: localCal,
          localYear: Number(localYrMatch[1]),
          gregorianYear: gregYear,
          gregorianMonth: gregParsed.yearMonth ? Number(gregParsed.yearMonth.slice(5, 7)) : undefined,
          gregorianIso: gregParsed.isoDate || undefined,
          sourceDocument,
          rawText: m[0].trim(),
        });
      }
    }
  }

  return refs;
}

function stripCalendarSuffixMarkers(text: string): string {
  return text
    .replace(/\b(?:E\.?\s*C\.?|B\.?\s*S\.?|B\.?\s*E\.?|A\.?\s*H\.?|G\.?\s*C\.?|A\.?\s*D\.?)(?!\w)/gi, '')
    .replace(/(?:ዓ\.ም|वि\.सं\.?|พ\.ศ\.?|هـ|বাংলা\s*সন|বঙ্গাব্দ)/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^[,./\s-]+|[,./\s-]+$/g, '')
    .trim();
}

export interface CalendarNormalizationOptions {
  countryHint?: string;
  companionRefs?: CompanionCalendarRef[];
  /** Explicit context snippet from the document containing local markers like "2018 E.C." even if raw was stripped */
  contextSnippet?: string;
  /** Semantic role helps resolve ambiguous year-only E.C./B.S. ranges ('start' vs 'end') */
  dateRole?: 'start' | 'end' | 'general';
}

export function normalizeAnyCalendarDate(
  raw: string | null | undefined,
  options: CalendarNormalizationOptions = {}
): NormalizedCalendarDateResult {
  const rawTrimmed = (raw || '').trim();
  if (!rawTrimmed) {
    return {
      gregorianValue: null,
      isoDate: null,
      yearMonth: null,
      yearOnly: null,
      calendar: null,
      convertedFromLocal: false,
      rawText: '',
    };
  }

  const normalizedDigits = normalizeLocalizedDigits(rawTrimmed);
  const { countryHint, companionRefs = [], contextSnippet, dateRole = 'general' } = options;

  // Step 1: Check if input itself is a dual-calendar expression e.g. "2026 (2018 E.C.)" or "AUG 2026 / AUG 2018 E.C."
  const inlineDualRefs = extractCompanionRefsFromText(normalizedDigits);
  if (inlineDualRefs.length > 0) {
    const dual = inlineDualRefs[0];
    const gregVal =
      dual.gregorianIso ||
      (dual.gregorianMonth
        ? `${String(dual.gregorianYear).padStart(4, '0')}-${pad2(dual.gregorianMonth)}`
        : String(dual.gregorianYear).padStart(4, '0'));
    return {
      gregorianValue: gregVal,
      isoDate: dual.gregorianIso || null,
      yearMonth:
        dual.gregorianIso?.slice(0, 7) ||
        (dual.gregorianMonth
          ? `${String(dual.gregorianYear).padStart(4, '0')}-${pad2(dual.gregorianMonth)}`
          : null),
      yearOnly: String(dual.gregorianYear).padStart(4, '0'),
      calendar: dual.calendar,
      convertedFromLocal: true,
      rawText: rawTrimmed,
      originalDateNote: `${rawTrimmed} converted to Gregorian ${gregVal}`,
    };
  }

  // Step 2: Determine calendar from explicit marker, snippet, or high year range
  let detectedCal = detectExplicitCalendarMarker(normalizedDigits, countryHint);

  // Check snippet for calendar marker when raw is plain digits e.g. raw="2018", snippet="Graduation: AUG 2018 E.C."
  const pureRaw = parsePureGregorianDate(normalizedDigits);
  if (!detectedCal && contextSnippet) {
    const snippetNormalized = normalizeLocalizedDigits(contextSnippet);
    const snippetCal = detectExplicitCalendarMarker(snippetNormalized, countryHint);
    if (snippetCal && snippetCal !== 'gregorian') {
      // Only treat as snippet-confirmed local calendar if the raw year appears in the snippet near the local calendar
      if (pureRaw.yearOnly && snippetNormalized.includes(pureRaw.yearOnly)) {
        // Also see if snippet itself has a Gregorian month like "AUG 2018 E.C."!
        const snippetMatchesRaw = normalizeAnyCalendarDate(contextSnippet, {
          countryHint,
          companionRefs,
          dateRole,
        });
        if (snippetMatchesRaw.gregorianValue && snippetMatchesRaw.convertedFromLocal) {
          return {
            ...snippetMatchesRaw,
            rawText: rawTrimmed,
            originalDateNote: `${contextSnippet.trim()} converted to Gregorian ${snippetMatchesRaw.gregorianValue}`,
          };
        }
        detectedCal = snippetCal;
      }
    }
  }

  // Step 3: Guard against unmarked Thai B.E. years (2450..2650) or unmarked Nepali B.S. years (2055..2120) or Bengali (<1600)
  const rawYearMatch = /\b(\d{4})\b/.exec(normalizedDigits);
  const rawYearNum = rawYearMatch ? Number(rawYearMatch[1]) : 0;

  if (!detectedCal && rawYearNum >= 2450 && rawYearNum <= 2650) {
    detectedCal = 'thai_be';
  } else if (
    !detectedCal &&
    rawYearNum >= 2050 &&
    rawYearNum <= 2120 &&
    ((countryHint || '').toLowerCase().includes('nepal') ||
      companionRefs.some((r) => r.calendar === 'nepali_bs' && r.localYear === rawYearNum))
  ) {
    detectedCal = 'nepali_bs';
  } else if (
    !detectedCal &&
    rawYearNum >= 1350 &&
    rawYearNum <= 1500 &&
    ((countryHint || '').toLowerCase().includes('bangladesh') ||
      companionRefs.some((r) => r.calendar === 'bengali' && r.localYear === rawYearNum))
  ) {
    detectedCal = 'bengali';
  } else if (
    !detectedCal &&
    rawYearNum >= 1995 &&
    rawYearNum <= 2035 &&
    companionRefs.some(
      (r) =>
        r.calendar === 'ethiopian' &&
        r.localYear === rawYearNum &&
        r.gregorianYear !== rawYearNum
    )
  ) {
    // Companion document explicitly linked this student's year (e.g. 2018 -> 2018 E.C. = 2026)
    detectedCal = 'ethiopian';
  }

  // Step 4: Pure Gregorian date
  if (!detectedCal || detectedCal === 'gregorian') {
    const cleaned = stripCalendarSuffixMarkers(normalizedDigits);
    const parsed = parsePureGregorianDate(cleaned);
    if (parsed.gregorianValue) {
      return {
        ...parsed,
        calendar: 'gregorian',
        convertedFromLocal: false,
        rawText: rawTrimmed,
      };
    }
    return {
      gregorianValue: null,
      isoDate: null,
      yearMonth: null,
      yearOnly: null,
      calendar: null,
      convertedFromLocal: false,
      rawText: rawTrimmed,
    };
  }

  // Step 5: Convert detected non-Gregorian calendar
  const body = stripCalendarSuffixMarkers(normalizedDigits);
  const yearMatch = /\b(\d{4})\b/.exec(body);
  const localYear = yearMatch ? Number(yearMatch[1]) : 0;

  if (!localYear) {
    return {
      gregorianValue: null,
      isoDate: null,
      yearMonth: null,
      yearOnly: null,
      calendar: detectedCal,
      convertedFromLocal: false,
      rawText: rawTrimmed,
    };
  }

  // Check matching companion confirmation for exact Gregorian year/month
  const companion = companionRefs.find(
    (r) => r.calendar === detectedCal && r.localYear === localYear
  );

  // --- 5A. ETHIOPIAN CALENDAR (E.C.) ---
  if (detectedCal === 'ethiopian') {
    const upper = body.toUpperCase();
    const ethMon = findMonthMatch(upper, ETHIOPIAN_MONTHS);
    const gregMon = findMonthMatch(upper, GREGORIAN_MONTHS);

    // 5A-1: Numeric YMD / DMY with E.C.
    const ymd = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(body);
    if (ymd) {
      const iso = ethiopianToGregorianIso(Number(ymd[1]), Number(ymd[2]), Number(ymd[3]));
      if (iso) {
        return {
          gregorianValue: iso,
          isoDate: iso,
          yearMonth: iso.slice(0, 7),
          yearOnly: iso.slice(0, 4),
          calendar: 'ethiopian',
          convertedFromLocal: true,
          rawText: rawTrimmed,
          originalDateNote: `${rawTrimmed} converted to Gregorian ${iso}`,
        };
      }
    }
    const dmy = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(body);
    if (dmy) {
      const iso = ethiopianToGregorianIso(Number(dmy[3]), Number(dmy[2]), Number(dmy[1]));
      if (iso) {
        return {
          gregorianValue: iso,
          isoDate: iso,
          yearMonth: iso.slice(0, 7),
          yearOnly: iso.slice(0, 4),
          calendar: 'ethiopian',
          convertedFromLocal: true,
          rawText: rawTrimmed,
          originalDateNote: `${rawTrimmed} converted to Gregorian ${iso}`,
        };
      }
    }

    // 5A-2: Ethiopian month name (+ optional day): e.g. "TIKIMT 2019 E.C." -> "2026-10", or "1 TIKIMT 2019 E.C." -> "2026-10-11"
    if (ethMon) {
      const dayMatch =
        new RegExp(`(?:^|\\s)(\\d{1,2})\\s+${ethMon.name}|${ethMon.name}\\s+(\\d{1,2})(?:,|\\s)`).exec(upper);
      const dayNum = dayMatch ? Number(dayMatch[1] || dayMatch[2]) : 0;
      if (dayNum >= 1 && dayNum <= 30) {
        const iso = ethiopianToGregorianIso(localYear, ethMon.month, dayNum);
        if (iso) {
          return {
            gregorianValue: iso,
            isoDate: iso,
            yearMonth: iso.slice(0, 7),
            yearOnly: iso.slice(0, 4),
            calendar: 'ethiopian',
            convertedFromLocal: true,
            rawText: rawTrimmed,
            originalDateNote: `${rawTrimmed} converted to Gregorian ${iso}`,
          };
        }
      }
      // Month + Year only (Meskerem 1..Tahsas 4 -> Sep..Dec of localYear + 7; Tir 5..Pagume 13 -> Jan..Sep of localYear + 8)
      const gYear = ethMon.month <= 4 ? localYear + 7 : localYear + 8;
      const gMonth = ethMon.month <= 4 ? ethMon.month + 8 : Math.min(9, ethMon.month - 4);
      const ymVal = `${String(gYear).padStart(4, '0')}-${pad2(gMonth)}`;
      return {
        gregorianValue: ymVal,
        isoDate: null,
        yearMonth: ymVal,
        yearOnly: String(gYear).padStart(4, '0'),
        calendar: 'ethiopian',
        convertedFromLocal: true,
        rawText: rawTrimmed,
        originalDateNote: `${rawTrimmed} converted to Gregorian ${ymVal}`,
      };
    }

    // 5A-3: Gregorian month name paired with E.C. year (e.g., "AUG 2018 E.C." -> "2026-08", "OCT 2019 E.C." -> "2026-10")
    if (gregMon) {
      const dayMatch =
        new RegExp(`(?:^|\\s)(\\d{1,2})\\s+${gregMon.name}|${gregMon.name}\\s+(\\d{1,2})(?:,|\\s)`).exec(upper);
      const dayNum = dayMatch ? Number(dayMatch[1] || dayMatch[2]) : 0;
      const gYear = companion?.gregorianYear ?? (gregMon.month >= 9 ? localYear + 7 : localYear + 8);
      if (dayNum >= 1 && dayNum <= 31 && isValidGregorianDate(gYear, gregMon.month, dayNum)) {
        const iso = `${String(gYear).padStart(4, '0')}-${pad2(gregMon.month)}-${pad2(dayNum)}`;
        return {
          gregorianValue: iso,
          isoDate: iso,
          yearMonth: iso.slice(0, 7),
          yearOnly: iso.slice(0, 4),
          calendar: 'ethiopian',
          convertedFromLocal: true,
          rawText: rawTrimmed,
          originalDateNote: `${rawTrimmed} converted to Gregorian ${iso}`,
        };
      }
      const ymVal = `${String(gYear).padStart(4, '0')}-${pad2(gregMon.month)}`;
      return {
        gregorianValue: ymVal,
        isoDate: null,
        yearMonth: ymVal,
        yearOnly: String(gYear).padStart(4, '0'),
        calendar: 'ethiopian',
        convertedFromLocal: true,
        rawText: rawTrimmed,
        originalDateNote: `${rawTrimmed} converted to Gregorian ${ymVal}`,
      };
    }

    // 5A-4: Numeric MM/YYYY or YYYY-MM with E.C.
    const ymNum = /^(\d{4})[-/.](\d{1,2})$/.exec(body) || /^(\d{1,2})[-/.](\d{4})$/.exec(body);
    if (ymNum) {
      const isYrFirst = ymNum[1].length === 4;
      const mVal = Number(isYrFirst ? ymNum[2] : ymNum[1]);
      if (mVal >= 1 && mVal <= 13) {
        const gYear = companion?.gregorianYear ?? (mVal <= 4 ? localYear + 7 : localYear + 8);
        const gMonth = mVal <= 4 ? mVal + 8 : Math.min(9, mVal - 4);
        const ymVal = `${String(gYear).padStart(4, '0')}-${pad2(gMonth)}`;
        return {
          gregorianValue: ymVal,
          isoDate: null,
          yearMonth: ymVal,
          yearOnly: String(gYear).padStart(4, '0'),
          calendar: 'ethiopian',
          convertedFromLocal: true,
          rawText: rawTrimmed,
          originalDateNote: `${rawTrimmed} converted to Gregorian ${ymVal}`,
        };
      }
    }

    // 5A-5: Year-only "2018 E.C." -> companion Gregorian year first, else start=EC+7 / end|general=EC+8
    const gYear =
      companion?.gregorianYear ?? (dateRole === 'start' ? localYear + 7 : localYear + 8);
    const val = companion?.gregorianIso
      ? companion.gregorianIso
      : companion?.gregorianMonth
      ? `${String(gYear).padStart(4, '0')}-${pad2(companion.gregorianMonth)}`
      : String(gYear).padStart(4, '0');
    return {
      gregorianValue: val,
      isoDate: companion?.gregorianIso || null,
      yearMonth:
        companion?.gregorianIso?.slice(0, 7) ||
        (companion?.gregorianMonth ? `${String(gYear).padStart(4, '0')}-${pad2(companion.gregorianMonth)}` : null),
      yearOnly: String(gYear).padStart(4, '0'),
      calendar: 'ethiopian',
      convertedFromLocal: true,
      rawText: rawTrimmed,
      originalDateNote: `${rawTrimmed} converted to Gregorian ${val}`,
    };
  }

  // --- 5B. THAI BUDDHIST ERA (B.E.) ---
  if (detectedCal === 'thai_be') {
    const gYear = localYear - 543;
    const replacedYearText = body.replace(String(localYear), String(gYear));
    const parsed = parsePureGregorianDate(replacedYearText);
    const finalVal = parsed.gregorianValue || String(gYear).padStart(4, '0');
    return {
      gregorianValue: finalVal,
      isoDate: parsed.isoDate,
      yearMonth: parsed.yearMonth,
      yearOnly: parsed.yearOnly || String(gYear).padStart(4, '0'),
      calendar: 'thai_be',
      convertedFromLocal: true,
      rawText: rawTrimmed,
      originalDateNote: `${rawTrimmed} converted to Gregorian ${finalVal}`,
    };
  }

  // --- 5C. NEPALI BIKRAM SAMBAT (B.S.) ---
  if (detectedCal === 'nepali_bs') {
    const upper = body.toUpperCase();
    const nepMon = findMonthMatch(upper, NEPALI_MONTHS);
    const gregMon = findMonthMatch(upper, GREGORIAN_MONTHS);

    const ymd = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(body);
    if (ymd) {
      const iso = nepaliBsToGregorianIso(Number(ymd[1]), Number(ymd[2]), Number(ymd[3]));
      if (iso) {
        return {
          gregorianValue: iso,
          isoDate: iso,
          yearMonth: iso.slice(0, 7),
          yearOnly: iso.slice(0, 4),
          calendar: 'nepali_bs',
          convertedFromLocal: true,
          rawText: rawTrimmed,
          originalDateNote: `${rawTrimmed} converted to Gregorian ${iso}`,
        };
      }
    }
    const dmy = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(body);
    if (dmy) {
      const iso = nepaliBsToGregorianIso(Number(dmy[3]), Number(dmy[2]), Number(dmy[1]));
      if (iso) {
        return {
          gregorianValue: iso,
          isoDate: iso,
          yearMonth: iso.slice(0, 7),
          yearOnly: iso.slice(0, 4),
          calendar: 'nepali_bs',
          convertedFromLocal: true,
          rawText: rawTrimmed,
          originalDateNote: `${rawTrimmed} converted to Gregorian ${iso}`,
        };
      }
    }

    if (nepMon) {
      const dayMatch =
        new RegExp(`(?:^|\\s)(\\d{1,2})\\s+${nepMon.name}|${nepMon.name}\\s+(\\d{1,2})(?:,|\\s)`).exec(upper);
      const dayNum = dayMatch ? Number(dayMatch[1] || dayMatch[2]) : 0;
      if (dayNum >= 1 && dayNum <= 32) {
        const iso = nepaliBsToGregorianIso(localYear, nepMon.month, dayNum);
        if (iso) {
          return {
            gregorianValue: iso,
            isoDate: iso,
            yearMonth: iso.slice(0, 7),
            yearOnly: iso.slice(0, 4),
            calendar: 'nepali_bs',
            convertedFromLocal: true,
            rawText: rawTrimmed,
            originalDateNote: `${rawTrimmed} converted to Gregorian ${iso}`,
          };
        }
      }
      const gYear = nepMon.month <= 9 ? localYear - 57 : localYear - 56;
      const gMonth = nepMon.month <= 9 ? nepMon.month + 3 : nepMon.month - 9;
      const ymVal = `${String(gYear).padStart(4, '0')}-${pad2(gMonth)}`;
      return {
        gregorianValue: ymVal,
        isoDate: null,
        yearMonth: ymVal,
        yearOnly: String(gYear).padStart(4, '0'),
        calendar: 'nepali_bs',
        convertedFromLocal: true,
        rawText: rawTrimmed,
        originalDateNote: `${rawTrimmed} converted to Gregorian ${ymVal}`,
      };
    }

    if (gregMon) {
      const gYear = companion?.gregorianYear ?? (gregMon.month >= 4 ? localYear - 57 : localYear - 56);
      const ymVal = `${String(gYear).padStart(4, '0')}-${pad2(gregMon.month)}`;
      return {
        gregorianValue: ymVal,
        isoDate: null,
        yearMonth: ymVal,
        yearOnly: String(gYear).padStart(4, '0'),
        calendar: 'nepali_bs',
        convertedFromLocal: true,
        rawText: rawTrimmed,
        originalDateNote: `${rawTrimmed} converted to Gregorian ${ymVal}`,
      };
    }

    const gYear = companion?.gregorianYear ?? (dateRole === 'end' ? localYear - 56 : localYear - 57);
    const val = companion?.gregorianIso || String(gYear).padStart(4, '0');
    return {
      gregorianValue: val,
      isoDate: companion?.gregorianIso || null,
      yearMonth: companion?.gregorianIso?.slice(0, 7) || null,
      yearOnly: String(gYear).padStart(4, '0'),
      calendar: 'nepali_bs',
      convertedFromLocal: true,
      rawText: rawTrimmed,
      originalDateNote: `${rawTrimmed} converted to Gregorian ${val}`,
    };
  }

  // --- 5D. ISLAMIC HIJRI (A.H.) ---
  if (detectedCal === 'islamic_ah') {
    const upper = body.toUpperCase();
    const hijriMon = findMonthMatch(upper, HIJRI_MONTHS);

    const ymd = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(body);
    if (ymd) {
      const iso = hijriToGregorianIso(Number(ymd[1]), Number(ymd[2]), Number(ymd[3]));
      if (iso) {
        return {
          gregorianValue: iso,
          isoDate: iso,
          yearMonth: iso.slice(0, 7),
          yearOnly: iso.slice(0, 4),
          calendar: 'islamic_ah',
          convertedFromLocal: true,
          rawText: rawTrimmed,
          originalDateNote: `${rawTrimmed} converted to Gregorian ${iso}`,
        };
      }
    }
    const dmy = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(body);
    if (dmy) {
      const iso = hijriToGregorianIso(Number(dmy[3]), Number(dmy[2]), Number(dmy[1]));
      if (iso) {
        return {
          gregorianValue: iso,
          isoDate: iso,
          yearMonth: iso.slice(0, 7),
          yearOnly: iso.slice(0, 4),
          calendar: 'islamic_ah',
          convertedFromLocal: true,
          rawText: rawTrimmed,
          originalDateNote: `${rawTrimmed} converted to Gregorian ${iso}`,
        };
      }
    }

    if (hijriMon) {
      const dayMatch =
        new RegExp(`(?:^|\\s)(\\d{1,2})\\s+${hijriMon.name}|${hijriMon.name}\\s+(\\d{1,2})(?:,|\\s)`).exec(upper);
      const dayNum = dayMatch ? Number(dayMatch[1] || dayMatch[2]) : 15;
      const iso = hijriToGregorianIso(localYear, hijriMon.month, Math.min(29, Math.max(1, dayNum)));
      if (iso) {
        const hasExplicitDay = Boolean(dayMatch);
        const val = hasExplicitDay ? iso : iso.slice(0, 7);
        return {
          gregorianValue: val,
          isoDate: hasExplicitDay ? iso : null,
          yearMonth: iso.slice(0, 7),
          yearOnly: iso.slice(0, 4),
          calendar: 'islamic_ah',
          convertedFromLocal: true,
          rawText: rawTrimmed,
          originalDateNote: `${rawTrimmed} converted to Gregorian ${val}`,
        };
      }
    }

    const midIso = hijriToGregorianIso(localYear, 6, 15);
    const gYear = companion?.gregorianYear ?? (midIso ? Number(midIso.slice(0, 4)) : Math.round(localYear * 0.970224 + 621.5774));
    const val = companion?.gregorianIso || String(gYear).padStart(4, '0');
    return {
      gregorianValue: val,
      isoDate: companion?.gregorianIso || null,
      yearMonth: companion?.gregorianIso?.slice(0, 7) || null,
      yearOnly: String(gYear).padStart(4, '0'),
      calendar: 'islamic_ah',
      convertedFromLocal: true,
      rawText: rawTrimmed,
      originalDateNote: `${rawTrimmed} converted to Gregorian ${val}`,
    };
  }

  // --- 5E. BENGALI CALENDAR (B.S. < 1600 / বাংলা সন) ---
  const benMon = findMonthMatch(body.toUpperCase(), BENGALI_MONTHS) || findMonthMatch(body, BENGALI_MONTHS);
  const ymdBen = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(body);
  if (ymdBen) {
    const iso = bengaliToGregorianIso(Number(ymdBen[1]), Number(ymdBen[2]), Number(ymdBen[3]));
    if (iso) {
      return {
        gregorianValue: iso,
        isoDate: iso,
        yearMonth: iso.slice(0, 7),
        yearOnly: iso.slice(0, 4),
        calendar: 'bengali',
        convertedFromLocal: true,
        rawText: rawTrimmed,
        originalDateNote: `${rawTrimmed} converted to Gregorian ${iso}`,
      };
    }
  }
  const dmyBen = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(body);
  if (dmyBen) {
    const iso = bengaliToGregorianIso(Number(dmyBen[3]), Number(dmyBen[2]), Number(dmyBen[1]));
    if (iso) {
      return {
        gregorianValue: iso,
        isoDate: iso,
        yearMonth: iso.slice(0, 7),
        yearOnly: iso.slice(0, 4),
        calendar: 'bengali',
        convertedFromLocal: true,
        rawText: rawTrimmed,
        originalDateNote: `${rawTrimmed} converted to Gregorian ${iso}`,
      };
    }
  }
  if (benMon) {
    const dayNumMatch = /(\d{1,2})/.exec(body.replace(String(localYear), ''));
    const dayNum = dayNumMatch ? Number(dayNumMatch[1]) : 0;
    if (dayNum >= 1 && dayNum <= 31) {
      const iso = bengaliToGregorianIso(localYear, benMon.month, dayNum);
      if (iso) {
        return {
          gregorianValue: iso,
          isoDate: iso,
          yearMonth: iso.slice(0, 7),
          yearOnly: iso.slice(0, 4),
          calendar: 'bengali',
          convertedFromLocal: true,
          rawText: rawTrimmed,
          originalDateNote: `${rawTrimmed} converted to Gregorian ${iso}`,
        };
      }
    }
    const midIso = bengaliToGregorianIso(localYear, benMon.month, 15);
    if (midIso) {
      const ymVal = midIso.slice(0, 7);
      return {
        gregorianValue: ymVal,
        isoDate: null,
        yearMonth: ymVal,
        yearOnly: midIso.slice(0, 4),
        calendar: 'bengali',
        convertedFromLocal: true,
        rawText: rawTrimmed,
        originalDateNote: `${rawTrimmed} converted to Gregorian ${ymVal}`,
      };
    }
  }

  const gYearBen = companion?.gregorianYear ?? (dateRole === 'end' ? localYear + 594 : localYear + 593);
  const valBen = companion?.gregorianIso || String(gYearBen).padStart(4, '0');
  return {
    gregorianValue: valBen,
    isoDate: companion?.gregorianIso || null,
    yearMonth: companion?.gregorianIso?.slice(0, 7) || null,
    yearOnly: String(gYearBen).padStart(4, '0'),
    calendar: 'bengali',
    convertedFromLocal: true,
    rawText: rawTrimmed,
    originalDateNote: `${rawTrimmed} converted to Gregorian ${valBen}`,
  };
}

/**
 * Normalizes a study duration string (e.g. "2015 E.C. TO 2018 E.C." or "AUG 2014 E.C. - AUG 2018 E.C.")
 * into Gregorian AD format while returning any conversion audit notes.
 */
export function normalizeStudyDurationCalendar(
  rawDuration: string | null | undefined,
  options: Omit<CalendarNormalizationOptions, 'dateRole'> = {}
): { duration: string; notes: string[] } {
  const clean = (rawDuration || '').trim();
  if (!clean) return { duration: '', notes: [] };

  const parts = clean.split(/\s+(?:TO|to|To|~|–|—)\s+|\s+-\s+/);
  if (parts.length < 2) {
    const single = normalizeAnyCalendarDate(clean, { ...options, dateRole: 'end' });
    if (single.gregorianValue && single.convertedFromLocal) {
      return {
        duration: single.gregorianValue,
        notes: single.originalDateNote ? [single.originalDateNote] : [],
      };
    }
    return { duration: clean.replace(/\s+/g, ' ').toUpperCase(), notes: [] };
  }

  const startRes = normalizeAnyCalendarDate(parts[0], { ...options, dateRole: 'start' });
  const endRes = normalizeAnyCalendarDate(parts.slice(1).join(' '), { ...options, dateRole: 'end' });
  const notes: string[] = [];
  if (startRes.originalDateNote) notes.push(startRes.originalDateNote);
  if (endRes.originalDateNote) notes.push(endRes.originalDateNote);

  const startOut = startRes.gregorianValue || parts[0].trim().toUpperCase();
  const endOut = endRes.gregorianValue || parts.slice(1).join(' ').trim().toUpperCase();
  return {
    duration: `${startOut} TO ${endOut}`,
    notes,
  };
}
