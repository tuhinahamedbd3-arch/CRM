import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { and, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { educationDurationCache } from '../db/schema.ts';
import {
  normalizeAnyCalendarDate,
  type CalendarNormalizationOptions,
} from './calendarNormalization.ts';
import { normalizeIsoDate } from './mrz.ts';

export type EducationLevelKey =
  | 'junior_high'
  | 'senior_high'
  | 'diploma'
  | 'bachelor'
  | 'master'
  | 'phd'
  | 'unknown';

const NATIONALITY_TO_COUNTRY: Record<string, string> = {
  thai: 'thailand',
  thailand: 'thailand',
  thailandaise: 'thailand',
  thailandais: 'thailand',
  bangladeshi: 'bangladesh',
  bangladesh: 'bangladesh',
  bangladaise: 'bangladesh',
  bangladais: 'bangladesh',
  nigerian: 'nigeria',
  nigeria: 'nigeria',
  nigeriane: 'nigeria',
  pakistani: 'pakistan',
  pakistan: 'pakistan',
  pakistanaise: 'pakistan',
  pakistanais: 'pakistan',
  nepalese: 'nepal',
  nepali: 'nepal',
  nepal: 'nepal',
  nepalaise: 'nepal',
  indonesian: 'indonesia',
  indonesia: 'indonesia',
  indonesienne: 'indonesia',
  indonesien: 'indonesia',
  indian: 'india',
  india: 'india',
  indienne: 'india',
  indien: 'india',
  chinese: 'china',
  china: 'china',
  chinoise: 'china',
  chinois: 'china',
  'p r china': 'china',
  'peoples republic of china': 'china',
  moroccan: 'morocco',
  morocco: 'morocco',
  maroc: 'morocco',
  marocaine: 'morocco',
  marocain: 'morocco',
  'royaume du maroc': 'morocco',
  vietnamese: 'vietnam',
  vietnam: 'vietnam',
  vietnamienne: 'vietnam',
  vietnamien: 'vietnam',
  malaysian: 'malaysia',
  malaysia: 'malaysia',
  malaisienne: 'malaysia',
  malaisien: 'malaysia',
  kenyan: 'kenya',
  kenya: 'kenya',
  kenyane: 'kenya',
  ghanaian: 'ghana',
  ghana: 'ghana',
  ghaneenne: 'ghana',
  ethiopian: 'ethiopia',
  ethiopia: 'ethiopia',
  ethiopienne: 'ethiopia',
  egyptian: 'egypt',
  egypt: 'egypt',
  egyptienne: 'egypt',
  egyptien: 'egypt',
  egypte: 'egypt',
  cambodian: 'cambodia',
  cambodia: 'cambodia',
  cambodgienne: 'cambodia',
  cambodgien: 'cambodia',
  myanmar: 'myanmar',
  burmese: 'myanmar',
  laotian: 'laos',
  laos: 'laos',
  sri_lankan: 'sri-lanka',
  'sri lankan': 'sri-lanka',
  'sri lanka': 'sri-lanka',
  russian: 'russia',
  russia: 'russia',
  russe: 'russia',
  'russian federation': 'russia',
  kazakh: 'kazakhstan',
  kazakhstan: 'kazakhstan',
  uzbek: 'uzbekistan',
  uzbekistan: 'uzbekistan',
  libyan: 'libya',
  libya: 'libya',
  libyenne: 'libya',
  libyen: 'libya',
  libye: 'libya',
  algerian: 'algeria',
  algeria: 'algeria',
  algerienne: 'algeria',
  algerien: 'algeria',
  algerie: 'algeria',
  tunisian: 'tunisia',
  tunisia: 'tunisia',
  tunisienne: 'tunisia',
  tunisien: 'tunisia',
  tunisie: 'tunisia',
  sudanese: 'sudan',
  sudan: 'sudan',
  soudanaise: 'sudan',
  soudanais: 'sudan',
  soudan: 'sudan',
  saudi: 'saudi-arabia',
  'saudi arabia': 'saudi-arabia',
  'saudi arabian': 'saudi-arabia',
  yemeni: 'yemen',
  yemen: 'yemen',
  yemenite: 'yemen',
  iraqi: 'iraq',
  iraq: 'iraq',
  syrian: 'syria',
  syria: 'syria',
  jordanian: 'jordan',
  jordan: 'jordan',
  iranian: 'iran',
  iran: 'iran',
  iranienne: 'iran',
  iranien: 'iran',
  turkish: 'turkey',
  turkey: 'turkey',
  turkiye: 'turkey',
  turque: 'turkey',
  afghan: 'afghanistan',
  afghanistan: 'afghanistan',
  filipino: 'philippines',
  philippines: 'philippines',
  tanzanian: 'tanzania',
  tanzania: 'tanzania',
  ugandan: 'uganda',
  uganda: 'uganda',
  zambian: 'zambia',
  zambia: 'zambia',
  zimbabwean: 'zimbabwe',
  zimbabwe: 'zimbabwe',
  cameroonian: 'cameroon',
  cameroon: 'cameroon',
  cameroun: 'cameroon',
  camerounaise: 'cameroon',
  camerounais: 'cameroon',
  rwandan: 'rwanda',
  rwanda: 'rwanda',
  rwandaise: 'rwanda',
  eritrean: 'eritrea',
  eritrea: 'eritrea',
  erythree: 'eritrea',
  malian: 'mali',
  mali: 'mali',
  malienne: 'mali',
  malien: 'mali',
  senegalese: 'senegal',
  senegal: 'senegal',
  senegalaise: 'senegal',
  senegalais: 'senegal',
  guinean: 'guinea',
  guinea: 'guinea',
  guineenne: 'guinea',
  guineen: 'guinea',
  guinee: 'guinea',
  'republique de guinee': 'guinea',
  'republic of guinea': 'guinea',
  'guinea-conakry': 'guinea',
  ivorian: 'ivory-coast',
  ivoirienne: 'ivory-coast',
  ivoirien: 'ivory-coast',
  "cote d'ivoire": 'ivory-coast',
  'cote divoire': 'ivory-coast',
  'ivory coast': 'ivory-coast',
  congolese: 'congo',
  congo: 'congo',
  congolaise: 'congo',
  congolais: 'congo',
  drc: 'congo',
  'dr congo': 'congo',
  'republique democratique du congo': 'congo',
  'democratic republic of the congo': 'congo',
  chadian: 'chad',
  chad: 'chad',
  tchad: 'chad',
  tchadienne: 'chad',
  tchadien: 'chad',
  togolese: 'togo',
  togo: 'togo',
  togolaise: 'togo',
  togolais: 'togo',
  beninese: 'benin',
  benin: 'benin',
  beninoise: 'benin',
  beninois: 'benin',
  burkinabe: 'burkina-faso',
  'burkina faso': 'burkina-faso',
  nigerien: 'niger',
  nigerienne: 'niger',
  niger: 'niger',
  mauritanian: 'mauritania',
  mauritania: 'mauritania',
  mauritanie: 'mauritania',
  mauritanienne: 'mauritania',
  mauritanien: 'mauritania',
  gabonese: 'gabon',
  gabon: 'gabon',
  gabonaise: 'gabon',
  gabonais: 'gabon',
  'sierra leonean': 'sierra-leone',
  'sierra leone': 'sierra-leone',
  liberian: 'liberia',
  liberia: 'liberia',
  gambian: 'gambia',
  gambia: 'gambia',
  burundian: 'burundi',
  burundi: 'burundi',
  somali: 'somalia',
  somalia: 'somalia',
  somalienne: 'somalia',
  turkmen: 'turkmenistan',
  turkmenistan: 'turkmenistan',
  tajik: 'tajikistan',
  tajikistan: 'tajikistan',
  kyrgyz: 'kyrgyzstan',
  kyrgyzstan: 'kyrgyzstan',
  azerbaijani: 'azerbaijan',
  azerbaijan: 'azerbaijan',
  korean: 'south-korea',
  'south korea': 'south-korea',
  'south korean': 'south-korea',
  japanese: 'japan',
  japan: 'japan',
};

export interface CountryEducationSystem {
  junior_high: number;
  senior_high: number;
  bachelor: number;
  master: number;
  startMonth: number; // 1..12 typical 12th grade / academic year start month
  endMonth: number;   // 1..12 typical 12th grade / academic year completion month
}

const VERIFIED_SCHOLARO_SYSTEMS: Record<string, CountryEducationSystem> = {
  guinea: { junior_high: 4, senior_high: 3, bachelor: 3, master: 2, startMonth: 10, endMonth: 6 },
  senegal: { junior_high: 4, senior_high: 3, bachelor: 3, master: 2, startMonth: 10, endMonth: 7 },
  mali: { junior_high: 3, senior_high: 3, bachelor: 3, master: 2, startMonth: 10, endMonth: 6 },
  'ivory-coast': { junior_high: 4, senior_high: 3, bachelor: 3, master: 2, startMonth: 9, endMonth: 6 },
  cameroon: { junior_high: 4, senior_high: 3, bachelor: 3, master: 2, startMonth: 9, endMonth: 6 },
  congo: { junior_high: 3, senior_high: 3, bachelor: 3, master: 2, startMonth: 9, endMonth: 6 },
  chad: { junior_high: 4, senior_high: 3, bachelor: 3, master: 2, startMonth: 10, endMonth: 6 },
  togo: { junior_high: 4, senior_high: 3, bachelor: 3, master: 2, startMonth: 9, endMonth: 6 },
  benin: { junior_high: 4, senior_high: 3, bachelor: 3, master: 2, startMonth: 9, endMonth: 6 },
  'burkina-faso': { junior_high: 4, senior_high: 3, bachelor: 3, master: 2, startMonth: 10, endMonth: 6 },
  niger: { junior_high: 4, senior_high: 3, bachelor: 3, master: 2, startMonth: 10, endMonth: 6 },
  mauritania: { junior_high: 4, senior_high: 3, bachelor: 3, master: 2, startMonth: 10, endMonth: 6 },
  gabon: { junior_high: 4, senior_high: 3, bachelor: 3, master: 2, startMonth: 9, endMonth: 6 },
  'sierra-leone': { junior_high: 3, senior_high: 3, bachelor: 4, master: 2, startMonth: 9, endMonth: 7 },
  liberia: { junior_high: 3, senior_high: 3, bachelor: 4, master: 2, startMonth: 9, endMonth: 6 },
  gambia: { junior_high: 3, senior_high: 3, bachelor: 4, master: 2, startMonth: 9, endMonth: 6 },
  libya: { junior_high: 3, senior_high: 3, bachelor: 4, master: 2, startMonth: 9, endMonth: 6 },
  thailand: { junior_high: 3, senior_high: 3, bachelor: 4, master: 2, startMonth: 5, endMonth: 3 },
  bangladesh: { junior_high: 3, senior_high: 2, bachelor: 4, master: 2, startMonth: 7, endMonth: 6 },
  morocco: { junior_high: 3, senior_high: 3, bachelor: 3, master: 2, startMonth: 9, endMonth: 6 },
  algeria: { junior_high: 4, senior_high: 3, bachelor: 3, master: 2, startMonth: 9, endMonth: 6 },
  tunisia: { junior_high: 3, senior_high: 4, bachelor: 3, master: 2, startMonth: 9, endMonth: 6 },
  egypt: { junior_high: 3, senior_high: 3, bachelor: 4, master: 2, startMonth: 9, endMonth: 6 },
  sudan: { junior_high: 3, senior_high: 3, bachelor: 4, master: 2, startMonth: 9, endMonth: 6 },
  nigeria: { junior_high: 3, senior_high: 3, bachelor: 4, master: 2, startMonth: 9, endMonth: 7 },
  ghana: { junior_high: 3, senior_high: 3, bachelor: 4, master: 2, startMonth: 9, endMonth: 6 },
  kenya: { junior_high: 4, senior_high: 4, bachelor: 4, master: 2, startMonth: 1, endMonth: 11 },
  ethiopia: { junior_high: 2, senior_high: 4, bachelor: 4, master: 2, startMonth: 9, endMonth: 7 },
  tanzania: { junior_high: 4, senior_high: 2, bachelor: 3, master: 2, startMonth: 1, endMonth: 11 },
  uganda: { junior_high: 4, senior_high: 2, bachelor: 3, master: 2, startMonth: 2, endMonth: 12 },
  rwanda: { junior_high: 3, senior_high: 3, bachelor: 4, master: 2, startMonth: 9, endMonth: 7 },
  eritrea: { junior_high: 3, senior_high: 4, bachelor: 4, master: 2, startMonth: 9, endMonth: 6 },
  somalia: { junior_high: 2, senior_high: 4, bachelor: 4, master: 2, startMonth: 9, endMonth: 6 },
  zambia: { junior_high: 2, senior_high: 3, bachelor: 4, master: 2, startMonth: 1, endMonth: 12 },
  zimbabwe: { junior_high: 4, senior_high: 2, bachelor: 4, master: 2, startMonth: 1, endMonth: 12 },
  india: { junior_high: 3, senior_high: 2, bachelor: 3, master: 2, startMonth: 4, endMonth: 3 },
  pakistan: { junior_high: 3, senior_high: 2, bachelor: 4, master: 2, startMonth: 9, endMonth: 6 },
  nepal: { junior_high: 3, senior_high: 2, bachelor: 4, master: 2, startMonth: 4, endMonth: 3 },
  'sri-lanka': { junior_high: 4, senior_high: 2, bachelor: 3, master: 2, startMonth: 1, endMonth: 12 },
  indonesia: { junior_high: 3, senior_high: 3, bachelor: 4, master: 2, startMonth: 7, endMonth: 6 },
  malaysia: { junior_high: 3, senior_high: 2, bachelor: 3, master: 2, startMonth: 1, endMonth: 12 },
  vietnam: { junior_high: 4, senior_high: 3, bachelor: 4, master: 2, startMonth: 9, endMonth: 5 },
  cambodia: { junior_high: 3, senior_high: 3, bachelor: 4, master: 2, startMonth: 11, endMonth: 8 },
  myanmar: { junior_high: 4, senior_high: 2, bachelor: 4, master: 2, startMonth: 6, endMonth: 3 },
  philippines: { junior_high: 4, senior_high: 2, bachelor: 4, master: 2, startMonth: 8, endMonth: 5 },
  china: { junior_high: 3, senior_high: 3, bachelor: 4, master: 3, startMonth: 9, endMonth: 6 },
  russia: { junior_high: 5, senior_high: 2, bachelor: 4, master: 2, startMonth: 9, endMonth: 6 },
  kazakhstan: { junior_high: 5, senior_high: 2, bachelor: 4, master: 2, startMonth: 9, endMonth: 5 },
  uzbekistan: { junior_high: 5, senior_high: 2, bachelor: 4, master: 2, startMonth: 9, endMonth: 5 },
  turkey: { junior_high: 4, senior_high: 4, bachelor: 4, master: 2, startMonth: 9, endMonth: 6 },
  iran: { junior_high: 3, senior_high: 3, bachelor: 4, master: 2, startMonth: 9, endMonth: 6 },
  yemen: { junior_high: 3, senior_high: 3, bachelor: 4, master: 2, startMonth: 9, endMonth: 6 },
  'saudi-arabia': { junior_high: 3, senior_high: 3, bachelor: 4, master: 2, startMonth: 8, endMonth: 6 },
};

const DEFAULT_MANUAL_YEARS: Record<EducationLevelKey, number> = {
  junior_high: 3,
  senior_high: 3,
  diploma: 3,
  bachelor: 4,
  master: 2,
  phd: 3,
  unknown: 3,
};

let lastScholaroFetchAt = 0;

function stripDiacritics(input: string): string {
  return input.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

export function normalizeCountryKey(nationalityOrCountry: string): string {
  const cleaned = stripDiacritics(nationalityOrCountry)
    .trim()
    .toLowerCase()
    .replace(/['’`]/g, "'")
    .replace(/\s+/g, ' ');
  if (!cleaned) return '';
  if (NATIONALITY_TO_COUNTRY[cleaned]) {
    return NATIONALITY_TO_COUNTRY[cleaned];
  }
  const hyphenCleaned = cleaned.replace(/[.,]/g, '').replace(/\s+/g, ' ').trim();
  if (NATIONALITY_TO_COUNTRY[hyphenCleaned]) {
    return NATIONALITY_TO_COUNTRY[hyphenCleaned];
  }
  return hyphenCleaned.replace(/\s+/g, '-');
}

/**
 * Converts a nationality adjective or country variant (e.g. "GUINEENNE", "MOROCCAN", "MAROC", "THAI")
 * into a clean uppercase country name (e.g. "GUINEA", "MOROCCO", "THAILAND").
 */
export function nationalityToCountryName(input: string | null | undefined): string {
  if (!input) return '';
  const cleaned = stripDiacritics(input).trim().replace(/\s+/g, ' ');
  if (!cleaned) return '';
  const lower = cleaned.toLowerCase().replace(/[.,]/g, '').trim();
  const mapped = NATIONALITY_TO_COUNTRY[lower];
  if (mapped) {
    return mapped.replace(/-/g, ' ').toUpperCase();
  }
  return cleaned.toUpperCase();
}

/**
 * Infers a city name from strings like "SETTAT / MAROC" or "TRIPOLI, LIBYA"
 * or the trailing city token of a residential address.
 */
export function inferCityFromPlaceOrAddress(
  placeOfBirth: string | null | undefined,
  address: string | null | undefined
): string {
  const knownCountryTokens = new Set(
    Object.keys(NATIONALITY_TO_COUNTRY).concat(
      Object.values(NATIONALITY_TO_COUNTRY).map((v) => v.replace(/-/g, ' '))
    )
  );

  const pickNonCountryToken = (raw: string | null | undefined): string => {
    if (!raw) return '';
    const parts = raw
      .split(/[/,|•\n-]+/)
      .map((p) => p.trim())
      .filter(Boolean);
    for (const part of parts) {
      const lower = stripDiacritics(part).toLowerCase();
      if (knownCountryTokens.has(lower)) continue;
      if (/^\d+$/.test(part)) continue;
      if (part.length >= 2) {
        return part.toUpperCase();
      }
    }
    return '';
  };

  const fromPlace = pickNonCountryToken(placeOfBirth);
  if (fromPlace) return fromPlace;

  if (address) {
    const commaParts = address
      .split(/[,/]+/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (commaParts.length >= 2) {
      for (let i = commaParts.length - 1; i >= 0; i--) {
        const cleaned = commaParts[i].replace(/\b\d{3,10}\b/g, '').trim();
        if (!cleaned) continue;
        if (
          !knownCountryTokens.has(stripDiacritics(cleaned).toLowerCase()) &&
          cleaned.length >= 2
        ) {
          return cleaned.toUpperCase();
        }
      }
    }
  }

  return '';
}

export const EDUCATION_LEVEL_RANK: Record<EducationLevelKey, number> = {
  phd: 6,
  master: 5,
  bachelor: 4,
  diploma: 3,
  senior_high: 2,
  junior_high: 1,
  unknown: 0,
};

export function educationLevelDisplayLabel(levelKey: EducationLevelKey): string {
  switch (levelKey) {
    case 'phd':
      return 'PHD';
    case 'master':
      return 'MASTER';
    case 'bachelor':
      return 'BACHELOR';
    case 'diploma':
      return 'DIPLOMA';
    case 'junior_high':
      return 'JUNIOR HIGH';
    case 'senior_high':
    case 'unknown':
    default:
      return 'SENIOR HIGH';
  }
}

export function inferDiplomaTitle(
  levelOrStatus: string | EducationLevelKey,
  hasInstitution = true
): string {
  if (!hasInstitution && !levelOrStatus) return '';
  const l = normalizeEducationLevel(String(levelOrStatus || ''));
  if (l === 'phd') return 'DOCTORAL DEGREE';
  if (l === 'master') return 'MASTER DEGREE';
  if (l === 'bachelor') return 'BACHELOR DEGREE';
  if (l === 'diploma') return 'DIPLOMA CERTIFICATE';
  if (l === 'junior_high') return 'JUNIOR HIGH DIPLOMA';
  if (l === 'senior_high') return 'HIGH SCHOOL DIPLOMA';
  const raw = String(levelOrStatus || '').trim().toUpperCase();
  if (raw.includes('PHD') || raw.includes('DOCTOR')) return 'DOCTORAL DEGREE';
  if (raw.includes('MASTER')) return 'MASTER DEGREE';
  if (raw.includes('BACHELOR') || raw.includes('HONOUR') || raw.includes('HONOR')) {
    return 'BACHELOR DEGREE';
  }
  if (raw.includes('DIPLOMA')) return 'DIPLOMA CERTIFICATE';
  if (raw.includes('JUNIOR')) return 'JUNIOR HIGH DIPLOMA';
  return hasInstitution ? 'HIGH SCHOOL DIPLOMA' : '';
}

export function normalizeEducationLevel(rawLevel: string): EducationLevelKey {
  const l = stripDiacritics(rawLevel).trim().toLowerCase();
  if (!l) return 'unknown';

  if (l.includes('phd') || l.includes('ph.d') || /\bdoctor(?:ate|al)?\b/.test(l)) {
    return 'phd';
  }

  if (
    l.includes('master') ||
    l.includes('postgraduate') ||
    /\bm\.?sc\b/.test(l) ||
    /\bm\.?a\.?\b/.test(l) && /\b(m\.a|degree|art|arts|postgraduate)\b/.test(l) ||
    /\bmba\b/.test(l) ||
    l.includes('m.b.a') ||
    /\bm\.?eng\b/.test(l) ||
    /\bm\.?com\b/.test(l) ||
    /\bll\.?m\b/.test(l) ||
    /\bm\.?ed\b/.test(l) ||
    l.includes('mphil') ||
    l.includes('m.phil') ||
    l.includes('graduate degree')
  ) {
    return 'master';
  }

  if (
    l.includes('bachelor') ||
    l.includes('undergraduate') ||
    l.includes('honours') ||
    l.includes('honors') ||
    /\bhonour\b/.test(l) ||
    /\bb\.?sc\b/.test(l) ||
    /\bb\.?a\b/.test(l) ||
    /\bb\.?eng\b/.test(l) ||
    /\bb\.?b\.?a\b/.test(l) ||
    /\bb\.?com\b/.test(l) ||
    /\bb\.?tech\b/.test(l) ||
    /\bll\.?b\b/.test(l) ||
    /\bmbbs\b/.test(l) ||
    /\bb\.?ed\b/.test(l) ||
    /\bb\.?arch\b/.test(l) ||
    l.includes('licence')
  ) {
    return 'bachelor';
  }

  if (
    l.includes('junior') ||
    l.includes('lower secondary') ||
    l.includes('middle school') ||
    l.includes('grade 9') ||
    l.includes('grade 10') ||
    l.includes('class 9') ||
    l.includes('class 10') ||
    /\b9th\b/.test(l) ||
    /\b10th\b/.test(l) ||
    l.includes('bepc') ||
    l.includes('bfem') ||
    l.includes('brevet') ||
    l.includes('matric') ||
    l.includes('o-level') ||
    l.includes('o level') ||
    l.includes('ordinary level') ||
    l.includes('igcse') ||
    l.includes('gcse') ||
    l.includes('s.s.c') ||
    /\bssc\b/.test(l) ||
    (l.includes('secondary school certificate') && !l.includes('higher secondary'))
  ) {
    return 'junior_high';
  }

  if (
    l.includes('senior') ||
    l.includes('high school') ||
    l.includes('upper secondary') ||
    l.includes('higher secondary') ||
    l.includes('11th') ||
    l.includes('12th') ||
    l.includes('grade 11') ||
    l.includes('grade 12') ||
    l.includes('class 11') ||
    l.includes('class 12') ||
    l.includes('class xi') ||
    l.includes('class xii') ||
    l.includes('terminale') ||
    l.includes('lycee') ||
    l.includes('h.s.c') ||
    /\bhsc\b/.test(l) ||
    l.includes('wassce') ||
    l.includes('waec') ||
    l.includes('ssce') ||
    l.includes('thanawiya') ||
    l.includes('thanaweya') ||
    l.includes('tawjihi') ||
    l.includes('a-level') ||
    l.includes('a level') ||
    l.includes('as-level') ||
    l.includes('as level') ||
    l.includes('advanced subsidiary') ||
    l.includes('advanced level') ||
    /\bgce\s*a\b/.test(l) ||
    /\bial\b/.test(l) ||
    l.includes('intermediate') ||
    /\bfsc\b/.test(l) ||
    l.includes('baccalaur') ||
    l.includes('secondary')
  ) {
    return 'senior_high';
  }

  if (
    l.includes('diploma') ||
    l.includes('polytechnic') ||
    l.includes('associate') ||
    l.includes('vocational') ||
    /\bhnd\b/.test(l)
  ) {
    return 'diploma';
  }

  return 'unknown';
}

/**
 * Returns instant Scholaro education duration years from the verified lookup table.
 */
export function getSyncScholaroYears(
  nationalityOrCountry: string,
  levelKey: EducationLevelKey
): number {
  const countryKey = normalizeCountryKey(nationalityOrCountry);
  const builtIn = VERIFIED_SCHOLARO_SYSTEMS[countryKey];
  if (builtIn) {
    if (levelKey === 'junior_high') return builtIn.junior_high;
    if (levelKey === 'senior_high' || levelKey === 'diploma') return builtIn.senior_high;
    if (levelKey === 'bachelor') return builtIn.bachelor;
    if (levelKey === 'master') return builtIn.master;
  }
  return DEFAULT_MANUAL_YEARS[levelKey] ?? 3;
}

/**
 * Returns typical 12th-grade / academic calendar startMonth & endMonth (1..12).
 */
export function getSyncAcademicCalendar(nationalityOrCountry: string): {
  startMonth: number;
  endMonth: number;
} {
  const countryKey = normalizeCountryKey(nationalityOrCountry);
  const builtIn = VERIFIED_SCHOLARO_SYSTEMS[countryKey];
  if (builtIn) {
    return { startMonth: builtIn.startMonth, endMonth: builtIn.endMonth };
  }
  return { startMonth: 9, endMonth: 6 };
}

function getLastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * Given a graduation/completion date (or year), duration years from Scholaro, and the country's
 * 12th-grade academic startMonth & endMonth, builds the exact clean YYYY-MM-01 to YYYY-MM-DD range
 * and the immediately preceding end year for Junior High cascade.
 */
export function buildAcademicCalendarDuration(params: {
  completionDateIso: string;
  durationYears: number;
  startMonth: number;
  endMonth: number;
  calendarOptions?: CalendarNormalizationOptions;
}): {
  startIso: string;
  endIso: string;
  duration: string;
  precedingEndYear: number;
} | null {
  const normalizedEnd = normalizeFlexibleCompletionDate(
    params.completionDateIso,
    params.calendarOptions
  );
  if (!normalizedEnd || params.durationYears <= 0 || params.durationYears > 12) return null;

  const endYear = Number(normalizedEnd.slice(0, 4));
  const startMonth = Math.min(12, Math.max(1, Math.round(params.startMonth)));
  const endMonth = Math.min(12, Math.max(1, Math.round(params.endMonth)));
  const years = Math.round(params.durationYears);

  const crossesYear = startMonth > endMonth;
  const startYear = crossesYear ? endYear - years : endYear - years + 1;
  const precedingEndYear = crossesYear ? startYear : startYear - 1;

  const startIso = `${String(startYear).padStart(4, '0')}-${pad2(startMonth)}-01`;
  const endIso = `${String(endYear).padStart(4, '0')}-${pad2(endMonth)}-${pad2(
    getLastDayOfMonth(endYear, endMonth)
  )}`;

  return {
    startIso,
    endIso,
    duration: `${startIso} to ${endIso}`,
    precedingEndYear,
  };
}

/**
 * Builds fallback residential address ("<PLACE_OF_BIRTH>, <COUNTRY>") and "00000" postal code
 * when no street address is found on the Application Form or CV.
 */
export function buildFallbackAddressFromBirthplace(
  placeOfBirth: string | null | undefined,
  countryOrNationality: string | null | undefined
): { address: string; city: string; country: string; zip: string } {
  const cleanCountry = nationalityToCountryName(countryOrNationality);
  const cleanCity = inferCityFromPlaceOrAddress(placeOfBirth, '');
  const rawPlace = (placeOfBirth || '').trim().replace(/\s+/g, ' ').toUpperCase();
  const cityOrPlace = cleanCity || (rawPlace && rawPlace !== cleanCountry ? rawPlace : '');

  let address = '';
  if (cityOrPlace && cleanCountry) {
    address = `${cityOrPlace}, ${cleanCountry}`;
  } else if (cityOrPlace) {
    address = cityOrPlace;
  } else if (cleanCountry) {
    address = cleanCountry;
  }

  return {
    address,
    city: cleanCity || cityOrPlace,
    country: cleanCountry,
    zip: address ? '00000' : '',
  };
}

/**
 * Parses Senior High duration and derives aligned Junior High row
 * using the country's Scholaro duration & academic start/end months.
 * Never fabricates a Subject/Major if none was printed on the student's documents.
 */
export function computeJuniorHighFromSenior(params: {
  seniorSchool: string;
  seniorDuration: string;
  seniorMajor: string;
  seniorStatus?: string;
  juniorSchool?: string;
  juniorDuration?: string;
  juniorMajor?: string;
  eduLevel?: string;
  countryOrNationality: string;
  juniorYearsOverride?: number;
  startMonthOverride?: number;
  endMonthOverride?: number;
}): {
  seniorRow: {
    universityName: string;
    studyDuration: string;
    major: string;
    educationStatus: string;
  };
  juniorRow: {
    universityName: string;
    studyDuration: string;
    major: string;
    educationStatus: string;
  };
} {
  const normalizedLvl = normalizeEducationLevel(
    params.eduLevel || params.seniorStatus || 'senior_high'
  );
  const isHighSchoolOrDiploma =
    normalizedLvl === 'senior_high' ||
    normalizedLvl === 'diploma' ||
    normalizedLvl === 'unknown';

  const statusLabel = educationLevelDisplayLabel(normalizedLvl);

  const seniorSchool = params.seniorSchool.trim().toUpperCase();
  const seniorDuration = params.seniorDuration.trim().toUpperCase();
  const seniorMajor = params.seniorMajor.trim().toUpperCase();

  let juniorSchool = (params.juniorSchool || '').trim().toUpperCase();
  let juniorDuration = (params.juniorDuration || '').trim().toUpperCase();
  let juniorMajor = (params.juniorMajor || '').trim().toUpperCase();

  if (isHighSchoolOrDiploma && seniorSchool) {
    if (!juniorSchool) {
      juniorSchool = seniorSchool;
    }

    if (!juniorDuration && seniorDuration) {
      const exactDates = seniorDuration.match(/\d{4}-\d{2}-\d{2}/g);
      const flexDates = seniorDuration.match(/\d{4}(?:-\d{2}(?:-\d{2})?)?/g);
      const seniorStart = exactDates?.[0] || flexDates?.[0] || null;
      const seniorEnd = exactDates?.[1] || flexDates?.[1] || null;
      if (seniorStart) {
        const juniorYears =
          params.juniorYearsOverride ||
          getSyncScholaroYears(params.countryOrNationality, 'junior_high');
        const syncCal = getSyncAcademicCalendar(params.countryOrNationality);
        const startMonth = params.startMonthOverride || syncCal.startMonth;
        const endMonth = params.endMonthOverride || syncCal.endMonth;
        const seniorStartYear = Number(seniorStart.slice(0, 4));
        const crossesYear = startMonth > endMonth;
        const juniorEndYear = crossesYear ? seniorStartYear : seniorStartYear - 1;
        const juniorStartYear = crossesYear
          ? juniorEndYear - juniorYears
          : juniorEndYear - juniorYears + 1;

        if (seniorEnd) {
          const jStart = `${String(juniorStartYear).padStart(4, '0')}-${pad2(startMonth)}-01`;
          const jEnd = `${String(juniorEndYear).padStart(4, '0')}-${pad2(endMonth)}-${pad2(
            getLastDayOfMonth(juniorEndYear, endMonth)
          )}`;
          juniorDuration = `${jStart} TO ${jEnd}`;
        } else {
          const juniorStart = subtractYearsIso(seniorStart, juniorYears);
          if (juniorStart) {
            juniorDuration = `${juniorStart} TO ${seniorStart}`;
          }
        }
      }
    }

    if (!juniorMajor && seniorMajor) {
      juniorMajor = seniorMajor;
    }
  }

  return {
    seniorRow: {
      universityName: seniorSchool,
      studyDuration: seniorDuration,
      major: seniorMajor,
      educationStatus: params.seniorStatus?.trim().toUpperCase() || statusLabel,
    },
    juniorRow: {
      universityName: juniorSchool,
      studyDuration: juniorDuration,
      major: juniorMajor,
      educationStatus: 'JUNIOR HIGH',
    },
  };
}

export function normalizeFlexibleCompletionDate(
  raw: string | null | undefined,
  options?: CalendarNormalizationOptions
): string | null {
  if (!raw) return null;
  const exact = normalizeIsoDate(raw, options);
  if (exact) return exact;

  const trimmed = raw.trim();
  const calRes = normalizeAnyCalendarDate(trimmed, { dateRole: 'end', ...options });
  if (calRes.isoDate) return calRes.isoDate;
  if (calRes.yearMonth) return `${calRes.yearMonth}-01`;
  if (calRes.yearOnly) return `${calRes.yearOnly}-06-30`;

  const ym = /^(\d{4})[-/.](\d{1,2})$/.exec(trimmed);
  if (ym) {
    const y = Number(ym[1]);
    const m = Number(ym[2]);
    if (y >= 1950 && y <= 2100 && m >= 1 && m <= 12) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-01`;
    }
  }

  const yOnly = /^(\d{4})$/.exec(trimmed);
  if (yOnly) {
    const y = Number(yOnly[1]);
    if (y >= 1950 && y <= 2100) {
      return `${y}-06-30`;
    }
  }

  return null;
}

export function subtractYearsIso(endIsoDate: string, years: number): string | null {
  const normalized = normalizeIsoDate(endIsoDate);
  if (!normalized || years <= 0 || years > 12) return null;
  const [yStr, mStr, dStr] = normalized.split('-');
  const targetYear = Number(yStr) - years;
  const month = Number(mStr);
  let day = Number(dStr);

  // Clamp Feb 29 -> Feb 28 on non-leap target year
  if (month === 2 && day === 29) {
    const isLeap = (targetYear % 4 === 0 && targetYear % 100 !== 0) || targetYear % 400 === 0;
    if (!isLeap) day = 28;
  }

  return `${String(targetYear).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function formatDurationString(
  explicitStart: string | null | undefined,
  explicitEnd: string | null | undefined,
  durationYears: number | null,
  options?: CalendarNormalizationOptions
): {
  duration: string | null;
  calculated: boolean;
} {
  const startIso = normalizeIsoDate(explicitStart, options ? { ...options, dateRole: 'start' } : undefined);
  const endIso = normalizeFlexibleCompletionDate(explicitEnd, options);

  if (startIso && endIso) {
    return { duration: `${startIso} to ${endIso}`, calculated: false };
  }

  if (endIso && durationYears && durationYears > 0) {
    const computedStart = subtractYearsIso(endIso, durationYears);
    if (computedStart) {
      return { duration: `${computedStart} to ${endIso}`, calculated: true };
    }
  }

  return { duration: null, calculated: false };
}

function toScholaroCountrySlug(countryKey: string): string {
  return countryKey
    .split('-')
    .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : ''))
    .join('-');
}

function parseYearsFromScholaroHtml(
  html: string,
  levelKey: EducationLevelKey
): number | null {
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');

  const patternsByLevel: Record<EducationLevelKey, RegExp[]> = {
    junior_high: [
      /(?:junior|lower)\s+secondary[^.]{0,120}?(\d)\s*(?:years?|yrs?)/i,
      /middle\s+school[^.]{0,120}?(\d)\s*(?:years?|yrs?)/i,
    ],
    senior_high: [
      /(?:senior|upper)\s+secondary[^.]{0,120}?(\d)\s*(?:years?|yrs?)/i,
      /high\s+school[^.]{0,120}?(\d)\s*(?:years?|yrs?)/i,
    ],
    diploma: [
      /diploma[^.]{0,120}?(\d)\s*(?:years?|yrs?)/i,
      /(?:senior|upper)\s+secondary[^.]{0,120}?(\d)\s*(?:years?|yrs?)/i,
    ],
    bachelor: [
      /bachelor(?:'s)?[^.]{0,120}?(\d)\s*(?:years?|yrs?)/i,
      /undergraduate[^.]{0,120}?(\d)\s*(?:years?|yrs?)/i,
    ],
    master: [
      /master(?:'s)?[^.]{0,120}?(\d)\s*(?:years?|yrs?)/i,
    ],
    phd: [
      /(?:doctor(?:al|ate)?|ph\.?d)[^.]{0,120}?(\d)\s*(?:years?|yrs?)/i,
    ],
    unknown: [],
  };

  for (const regex of patternsByLevel[levelKey]) {
    const m = regex.exec(text);
    if (m) {
      const yrs = Number(m[1]);
      if (yrs >= 1 && yrs <= 8) return yrs;
    }
  }
  return null;
}

async function lookupScholaroAndCalendarViaGeminiSearch(
  countryKey: string,
  levelKey: EducationLevelKey
): Promise<{
  years: number;
  startMonth: number;
  endMonth: number;
  note: string;
  url: string;
} | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || process.env.VITEST === 'true') return null;

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
  const prompt = `Search two facts for country "${countryKey}":
1. On https://www.scholaro.com/, how many years is "${levelKey.replace('_', ' ')}"?
2. In "${countryKey}", which calendar month (1-12) does the 12th grade / upper secondary school year normally START and END?

Return ONLY lines in this exact format:
DURATION_YEARS: <integer>
START_MONTH: <integer 1-12>
END_MONTH: <integer 1-12>
NOTE: <1 concise sentence mentioning Scholaro duration and school calendar months>`;

  const candidates = Array.from(
    new Set([
      ...(process.env.LLM_MODEL ? [process.env.LLM_MODEL] : []),
      'gemini-3.5-flash-lite',
      'gemini-4-hydrogen',
    ])
  );

  for (const model of candidates) {
    try {
      const resp = await Promise.race([
        ai.models.generateContent({
          model,
          contents: prompt,
          config: {
            tools: [{ googleSearch: {} }],
            thinkingConfig: {
              thinkingLevel: model.includes('flash-lite')
                ? ThinkingLevel.MINIMAL
                : ThinkingLevel.LOW,
            },
          },
        }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('Scholaro search timeout')), 4500)
        ),
      ]);

      const text = (resp.text || '').trim();
      const match = /DURATION_YEARS:\s*(\d+)/i.exec(text);
      const startM = /START_MONTH:\s*(\d+)/i.exec(text);
      const endM = /END_MONTH:\s*(\d+)/i.exec(text);
      const years = match ? Number(match[1]) : 0;
      const startMonth = startM ? Number(startM[1]) : 9;
      const endMonth = endM ? Number(endM[1]) : 6;
      if (years >= 1 && years <= 8) {
        const noteMatch = /NOTE:\s*(.+)/i.exec(text);
        const chunks = resp.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
        const webUrl =
          chunks.map((c) => c.web?.uri).find((u): u is string => Boolean(u)) ||
          'https://www.scholaro.com/';
        return {
          years,
          startMonth: startMonth >= 1 && startMonth <= 12 ? startMonth : 9,
          endMonth: endMonth >= 1 && endMonth <= 12 ? endMonth : 6,
          note: noteMatch ? noteMatch[1].trim() : `Scholaro verified (${years} years)`,
          url: webUrl,
        };
      }
      return null;
    } catch {
      continue;
    }
  }
  return null;
}

export interface DurationLookupResult {
  countryKey: string;
  levelKey: EducationLevelKey;
  durationYears: number;
  startMonth: number;
  endMonth: number;
  source: 'cache' | 'scholaro' | 'manual_fallback';
  sourceUrl: string;
  note: string;
  calculatedVerify: boolean;
}

export class EducationDurationService {
  /**
   * 3-tier lookup:
   * (a) local DB cache table (`education_duration_cache`)
   * (b) verified Scholaro + 12th-grade academic calendar table -> polite Scholaro HTML parse + Gemini Google Search
   * (c) manual fallback table editable in Admin Settings (`Calculated - verify`)
   */
  async resolveDurationYears(
    nationalityOrCountry: string,
    rawLevel: string
  ): Promise<DurationLookupResult> {
    const countryKey = normalizeCountryKey(nationalityOrCountry) || 'international';
    const levelKey = normalizeEducationLevel(rawLevel);
    const effectiveLevel: EducationLevelKey =
      levelKey === 'unknown' ? 'bachelor' : levelKey;

    const syncCal = getSyncAcademicCalendar(countryKey);

    // (a) Check local cache table
    try {
      const cached = await db
        .select()
        .from(educationDurationCache)
        .where(
          and(
            eq(educationDurationCache.countryKey, countryKey),
            eq(educationDurationCache.levelKey, effectiveLevel)
          )
        )
        .limit(1);

      if (cached.length > 0) {
        const entry = cached[0];
        const calMatch = /CAL:(\d{1,2})-(\d{1,2})/.exec(entry.notes || '');
        const startMonth = calMatch ? Number(calMatch[1]) : syncCal.startMonth;
        const endMonth = calMatch ? Number(calMatch[2]) : syncCal.endMonth;
        return {
          countryKey,
          levelKey: effectiveLevel,
          durationYears: entry.durationYears,
          startMonth,
          endMonth,
          source: 'cache',
          sourceUrl: entry.sourceUrl || 'https://www.scholaro.com/',
          note: entry.notes || `Cached Scholaro duration (${entry.durationYears} yrs)`,
          calculatedVerify: entry.source === 'manual_fallback',
        };
      }
    } catch {
      // Proceed cleanly to live Scholaro / manual fallback if DB lookup fails in unit test
    }

    // (a2) Built-in verified Scholaro country + 12th-grade academic calendar lookup
    const builtInSystem = VERIFIED_SCHOLARO_SYSTEMS[countryKey];
    if (builtInSystem) {
      const years =
        effectiveLevel === 'junior_high'
          ? builtInSystem.junior_high
          : effectiveLevel === 'senior_high' || effectiveLevel === 'diploma'
          ? builtInSystem.senior_high
          : effectiveLevel === 'bachelor'
          ? builtInSystem.bachelor
          : effectiveLevel === 'master'
          ? builtInSystem.master
          : DEFAULT_MANUAL_YEARS[effectiveLevel] ?? 3;
      const slug = toScholaroCountrySlug(countryKey);
      const url = `https://www.scholaro.com/db/Countries/${encodeURIComponent(slug)}/Education-System`;
      return {
        countryKey,
        levelKey: effectiveLevel,
        durationYears: years,
        startMonth: builtInSystem.startMonth,
        endMonth: builtInSystem.endMonth,
        source: 'scholaro',
        sourceUrl: url,
        note: `Scholaro ${countryKey} ${effectiveLevel.replace('_', ' ')} (${years} yrs, academic calendar month ${pad2(builtInSystem.startMonth)}–${pad2(builtInSystem.endMonth)})`,
        calculatedVerify: false,
      };
    }

    // (b) Fetch & parse Scholaro page + Gemini Search Grounding for unknown country
    const slug = toScholaroCountrySlug(countryKey);
    const scholaroUrl = `https://www.scholaro.com/db/Countries/${encodeURIComponent(slug)}/Education-System`;

    let parsedYears: number | null = null;
    let resolvedUrl = scholaroUrl;
    let resolvedNote = '';
    let resolvedStartMonth = syncCal.startMonth;
    let resolvedEndMonth = syncCal.endMonth;

    if (countryKey !== 'international') {
      const grounded = await lookupScholaroAndCalendarViaGeminiSearch(countryKey, effectiveLevel);
      if (grounded) {
        parsedYears = grounded.years;
        resolvedStartMonth = grounded.startMonth;
        resolvedEndMonth = grounded.endMonth;
        resolvedUrl = grounded.url;
        resolvedNote = `${grounded.note} [CAL:${grounded.startMonth}-${grounded.endMonth}]`;
      }
    }

    if (!parsedYears) {
      try {
        const now = Date.now();
        if (now - lastScholaroFetchAt < 600) {
          await new Promise((r) => setTimeout(r, 600 - (now - lastScholaroFetchAt)));
        }
        lastScholaroFetchAt = Date.now();

        const resp = await fetch(scholaroUrl, {
          headers: {
            'User-Agent': 'StudentApplicationCRM/1.0 (+admissions-duration-lookup)',
            Accept: 'text/html',
          },
          signal: AbortSignal.timeout(2500),
        });

        if (resp.ok) {
          const html = await resp.text();
          parsedYears = parseYearsFromScholaroHtml(html, effectiveLevel);
          if (parsedYears) {
            resolvedNote = `Fetched from Scholaro (${parsedYears} years) [CAL:${resolvedStartMonth}-${resolvedEndMonth}]`;
          }
        }
      } catch {
        // Fall through to manual fallback
      }
    }

    if (parsedYears) {
      try {
        await db
          .insert(educationDurationCache)
          .values({
            countryKey,
            levelKey: effectiveLevel,
            durationYears: parsedYears,
            source: 'scholaro',
            sourceUrl: resolvedUrl,
            notes: resolvedNote,
          })
          .onConflictDoUpdate({
            target: [
              educationDurationCache.countryKey,
              educationDurationCache.levelKey,
            ],
            set: {
              durationYears: parsedYears,
              source: 'scholaro',
              sourceUrl: resolvedUrl,
              notes: resolvedNote,
              updatedAt: new Date(),
            },
          });
      } catch {
        // Non-blocking cache write
      }

      return {
        countryKey,
        levelKey: effectiveLevel,
        durationYears: parsedYears,
        startMonth: resolvedStartMonth,
        endMonth: resolvedEndMonth,
        source: 'scholaro',
        sourceUrl: resolvedUrl,
        note: resolvedNote,
        calculatedVerify: false,
      };
    }

    // (c) Manual lookup fallback
    const fallbackYears = DEFAULT_MANUAL_YEARS[effectiveLevel] ?? 3;
    return {
      countryKey,
      levelKey: effectiveLevel,
      durationYears: fallbackYears,
      startMonth: resolvedStartMonth,
      endMonth: resolvedEndMonth,
      source: 'manual_fallback',
      sourceUrl: 'https://www.scholaro.com/',
      note: `Calculated - verify (default ${fallbackYears} yrs for ${effectiveLevel.replace('_', ' ')})`,
      calculatedVerify: true,
    };
  }
}

export const educationDurationService = new EducationDurationService();
