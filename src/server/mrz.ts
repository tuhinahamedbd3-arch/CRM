/**
 * ICAO 9303 TD3 Machine Readable Zone (MRZ) parser, check-digit validator,
 * ISO date normalization, and visual-vs-MRZ passport cross-validator.
 */

import {
  normalizeAnyCalendarDate,
  type CalendarNormalizationOptions,
} from './calendarNormalization.ts';

const MRZ_WEIGHTS = [7, 3, 1];

export function computeMrzCheckDigit(input: string): string {
  const upper = input.toUpperCase();
  let total = 0;
  for (let i = 0; i < upper.length; i++) {
    const ch = upper[i];
    let val = 0;
    if (ch >= '0' && ch <= '9') {
      val = ch.charCodeAt(0) - '0'.charCodeAt(0);
    } else if (ch >= 'A' && ch <= 'Z') {
      val = ch.charCodeAt(0) - 'A'.charCodeAt(0) + 10;
    } else if (ch === '<') {
      val = 0;
    } else {
      return '?';
    }
    total += val * MRZ_WEIGHTS[i % 3];
  }
  return String(total % 10);
}

export function normalizeIsoDate(
  raw: string | null | undefined,
  options?: CalendarNormalizationOptions
): string | null {
  if (!raw) return null;
  const cleaned = raw.trim();
  if (!cleaned) return null;

  // Detect non-Gregorian markers, dual-calendar expressions, localized scripts/digits,
  // Thai B.E. years (2450..2650), or companion cross-document context first.
  const hasExplicitCalendarHint =
    /\b(?:E\.?\s*C\.?|B\.?\s*S\.?|B\.?\s*E\.?|A\.?\s*H\.?|ETHIOPIAN|BUDDHIST|HIJRI|BIKRAM|BENGALI|BANGABDA)(?!\w)/i.test(
      cleaned
    ) ||
    /[^\x00-\x7F]/.test(cleaned) ||
    /\(\s*\d{4}/.test(cleaned) ||
    /\b2[456]\d{2}\b/.test(cleaned) ||
    Boolean(options?.contextSnippet) ||
    Boolean(options?.companionRefs && options.companionRefs.length > 0);

  if (hasExplicitCalendarHint) {
    const calRes = normalizeAnyCalendarDate(cleaned, options);
    if (calRes.convertedFromLocal) {
      return calRes.isoDate;
    }
    if (calRes.isoDate) {
      return calRes.isoDate;
    }
  }

  const isoMatch = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(cleaned);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (isValidCalendarDate(y, m, d)) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
    return null;
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(cleaned);
  if (dmyMatch) {
    const d = Number(dmyMatch[1]);
    const m = Number(dmyMatch[2]);
    const y = Number(dmyMatch[3]);
    if (isValidCalendarDate(y, m, d)) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
    return null;
  }

  // Month name formats like "13 OCT 2003" or "OCT 13, 2003"
  const months: Record<string, number> = {
    JAN: 1, JANUARY: 1,
    FEB: 2, FEBRUARY: 2,
    MAR: 3, MARCH: 3,
    APR: 4, APRIL: 4,
    MAY: 5,
    JUN: 6, JUNE: 6,
    JUL: 7, JULY: 7,
    AUG: 8, AUGUST: 8,
    SEP: 9, SEPT: 9, SEPTEMBER: 9,
    OCT: 10, OCTOBER: 10,
    NOV: 11, NOVEMBER: 11,
    DEC: 12, DECEMBER: 12,
  };

  const dMonY = /^(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})$/.exec(cleaned);
  if (dMonY) {
    const d = Number(dMonY[1]);
    const m = months[dMonY[2].toUpperCase()];
    const y = Number(dMonY[3]);
    if (m && isValidCalendarDate(y, m, d)) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  const monDY = /^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})$/.exec(cleaned);
  if (monDY) {
    const m = months[monDY[1].toUpperCase()];
    const d = Number(monDY[2]);
    const y = Number(monDY[3]);
    if (m && isValidCalendarDate(y, m, d)) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // Final check for named non-Gregorian months (e.g. "1 TIKIMT 2019" or "1 Muharram 1446")
  const fallbackCal = normalizeAnyCalendarDate(cleaned, options);
  if (fallbackCal.convertedFromLocal && fallbackCal.isoDate) {
    return fallbackCal.isoDate;
  }

  return null;
}

function isValidCalendarDate(y: number, m: number, d: number): boolean {
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

function expandMrzYear(yy: string, kind: 'dob' | 'expiry'): string {
  const num = Number(yy);
  if (kind === 'expiry') {
    return String(2000 + num);
  }
  const currentTwoDigit = new Date().getUTCFullYear() % 100;
  return num > currentTwoDigit ? String(1900 + num) : String(2000 + num);
}

export interface ParsedMrzResult {
  validFormat: boolean;
  passportNumber: string | null;
  passportCheckValid: boolean;
  nationalityCode: string | null;
  surname: string | null;
  givenName: string | null;
  gender: string | null;
  dateOfBirth: string | null;
  dobCheckValid: boolean;
  expiryDate: string | null;
  expiryCheckValid: boolean;
  compositeCheckValid: boolean;
  errors: string[];
}

export function parseTd3Mrz(line1Raw: string, line2Raw: string): ParsedMrzResult {
  const l1 = line1Raw.replace(/\s+/g, '').toUpperCase().padEnd(44, '<').slice(0, 44);
  const l2 = line2Raw.replace(/\s+/g, '').toUpperCase().padEnd(44, '<').slice(0, 44);
  const errors: string[] = [];

  if (line1Raw.replace(/\s+/g, '').length < 30 || line2Raw.replace(/\s+/g, '').length < 30) {
    return {
      validFormat: false,
      passportNumber: null,
      passportCheckValid: false,
      nationalityCode: null,
      surname: null,
      givenName: null,
      gender: null,
      dateOfBirth: null,
      dobCheckValid: false,
      expiryDate: null,
      expiryCheckValid: false,
      compositeCheckValid: false,
      errors: ['MRZ lines incomplete or unreadable'],
    };
  }

  // Line 1: P<CCC SURNAME<<GIVEN<NAMES<<<<<
  const namesPart = l1.slice(5);
  const [rawSurname, ...givenParts] = namesPart.split('<<');
  const surname = rawSurname.replace(/<+/g, ' ').trim() || null;
  const givenName = givenParts.join(' ').replace(/<+/g, ' ').trim() || null;

  // Line 2:
  // 0..8: passport number (9 chars)
  // 9: check digit
  // 10..12: nationality (3 chars)
  // 13..18: DOB YYMMDD (6 chars)
  // 19: DOB check digit
  // 20: Sex
  // 21..26: Expiry YYMMDD (6 chars)
  // 27: Expiry check digit
  // 28..41: Personal number (14 chars)
  // 42: Personal number check digit
  // 43: Composite check digit (over 0..9, 13..19, 21..42)
  const rawPassport = l2.slice(0, 9);
  const passportCheck = l2[9];
  const passportCheckValid = computeMrzCheckDigit(rawPassport) === passportCheck;
  const passportNumber = rawPassport.replace(/<+$/g, '').trim() || null;
  if (!passportCheckValid) {
    errors.push('MRZ passport number check digit mismatch');
  }

  const nationalityCode = l2.slice(10, 13).replace(/</g, '').trim() || null;

  const rawDob = l2.slice(13, 19);
  const dobCheck = l2[19];
  const dobCheckValid = computeMrzCheckDigit(rawDob) === dobCheck;
  let dateOfBirth: string | null = null;
  if (/^\d{6}$/.test(rawDob)) {
    const y = expandMrzYear(rawDob.slice(0, 2), 'dob');
    dateOfBirth = normalizeIsoDate(`${y}-${rawDob.slice(2, 4)}-${rawDob.slice(4, 6)}`);
  }
  if (!dobCheckValid || !dateOfBirth) {
    errors.push('MRZ date of birth check digit or format invalid');
  }

  const rawExp = l2.slice(21, 27);
  const expCheck = l2[27];
  const expiryCheckValid = computeMrzCheckDigit(rawExp) === expCheck;
  let expiryDate: string | null = null;
  if (/^\d{6}$/.test(rawExp)) {
    const y = expandMrzYear(rawExp.slice(0, 2), 'expiry');
    expiryDate = normalizeIsoDate(`${y}-${rawExp.slice(2, 4)}-${rawExp.slice(4, 6)}`);
  }
  if (!expiryCheckValid || !expiryDate) {
    errors.push('MRZ passport expiry check digit or format invalid');
  }

  const sexChar = l2[20];
  const gender = sexChar === 'M' ? 'MALE' : sexChar === 'F' ? 'FEMALE' : null;

  const compositeInput = `${l2.slice(0, 10)}${l2.slice(13, 20)}${l2.slice(21, 43)}`;
  const compositeCheckValid = computeMrzCheckDigit(compositeInput) === l2[43];

  return {
    validFormat: true,
    passportNumber,
    passportCheckValid,
    nationalityCode,
    surname,
    givenName,
    gender,
    dateOfBirth,
    dobCheckValid,
    expiryDate,
    expiryCheckValid,
    compositeCheckValid,
    errors,
  };
}

export interface PassportVisualExtraction {
  passportNumber?: string | null;
  surname?: string | null;
  givenName?: string | null;
  gender?: string | null;
  nationality?: string | null;
  country?: string | null;
  placeOfBirth?: string | null;
  dateOfBirth?: string | null;
  passportIssueDate?: string | null;
  passportExpiryDate?: string | null;
  mrzLine1?: string | null;
  mrzLine2?: string | null;
  unreadableReasons?: Record<string, string>;
  confidences?: Record<string, number>;
  contextSnippets?: Record<string, string>;
  originalDateNotes?: Record<string, string>;
}

const NATIONALITY_ISO3_ALIASES: Record<string, string[]> = {
  THA: ['THAI', 'THAILAND'],
  BGD: ['BANGLADESHI', 'BANGLADESH'],
  NGA: ['NIGERIAN', 'NIGERIA'],
  PAK: ['PAKISTANI', 'PAKISTAN'],
  NPL: ['NEPALESE', 'NEPALI', 'NEPAL'],
  IDN: ['INDONESIAN', 'INDONESIA'],
  IND: ['INDIAN', 'INDIA'],
  CHN: ['CHINESE', 'CHINA'],
  MAR: ['MOROCCAN', 'MOROCCO'],
  VNM: ['VIETNAMESE', 'VIETNAM'],
  MYS: ['MALAYSIAN', 'MALAYSIA'],
  KEN: ['KENYAN', 'KENYA'],
  GHA: ['GHANAIAN', 'GHANA'],
  ETH: ['ETHIOPIAN', 'ETHIOPIA'],
  EGY: ['EGYPTIAN', 'EGYPT'],
};

export interface CrossValidatedPassportField {
  value: string | null;
  confidence: number;
  conflictReason?: string;
}

export function crossValidatePassportVisualAndMrz(
  visualInput?: PassportVisualExtraction | null
): Record<
  | 'passportNumber'
  | 'surname'
  | 'givenName'
  | 'nationality'
  | 'placeOfBirth'
  | 'dateOfBirth'
  | 'passportIssueDate'
  | 'passportExpiryDate',
  CrossValidatedPassportField
> {
  const visual: PassportVisualExtraction =
    visualInput && typeof visualInput === 'object' ? visualInput : {};
  const mrz =
    visual.mrzLine1 && visual.mrzLine2
      ? parseTd3Mrz(visual.mrzLine1, visual.mrzLine2)
      : null;
  const conf = visual.confidences || {};
  const reasons = visual.unreadableReasons || {};

  const normUpper = (s?: string | null) =>
    (s || '').trim().toUpperCase().replace(/\s+/g, ' ') || null;

  // 1. Passport Number
  const visPass = normUpper(visual.passportNumber)?.replace(/\s+/g, '') || null;
  const mrzPass = mrz?.validFormat && mrz.passportCheckValid ? mrz.passportNumber : null;
  let passportNumber: CrossValidatedPassportField;
  if (visPass && mrzPass && visPass !== mrzPass) {
    passportNumber = {
      value: null,
      confidence: 0,
      conflictReason: `Visual zone (${visPass}) conflicts with MRZ (${mrzPass})`,
    };
  } else if (visPass) {
    passportNumber = {
      value: visPass,
      confidence: mrzPass === visPass ? Math.max(conf.passportNumber ?? 0.9, 0.96) : (conf.passportNumber ?? 0.85),
    };
  } else if (mrzPass) {
    passportNumber = { value: mrzPass, confidence: 0.92 };
  } else {
    passportNumber = {
      value: null,
      confidence: 0,
      conflictReason: reasons.passportNumber || 'Passport number unreadable in visual zone and MRZ',
    };
  }

  // 2. Surname
  const visSur = normUpper(visual.surname);
  const mrzSur = mrz?.validFormat ? mrz.surname : null;
  let surname: CrossValidatedPassportField;
  if (visSur && mrzSur && visSur !== mrzSur && !visSur.includes(mrzSur) && !mrzSur.includes(visSur)) {
    surname = {
      value: null,
      confidence: 0,
      conflictReason: `Visual surname (${visSur}) conflicts with MRZ (${mrzSur})`,
    };
  } else if (visSur) {
    surname = { value: visSur, confidence: conf.surname ?? 0.92 };
  } else if (mrzSur) {
    surname = { value: mrzSur, confidence: 0.88 };
  } else {
    surname = { value: null, confidence: 0, conflictReason: reasons.surname || 'Surname unreadable' };
  }

  // 3. Given Name (preserve printed title like MISS KORNCHAWAN if present in visual zone)
  const visGiven = normUpper(visual.givenName);
  const mrzGiven = mrz?.validFormat ? mrz.givenName : null;
  let givenName: CrossValidatedPassportField;
  if (visGiven) {
    givenName = { value: visGiven, confidence: conf.givenName ?? 0.92 };
  } else if (mrzGiven) {
    givenName = { value: mrzGiven, confidence: 0.86 };
  } else {
    givenName = { value: null, confidence: 0, conflictReason: reasons.givenName || 'Given name unreadable' };
  }

  // 4. Nationality
  const visNat = normUpper(visual.nationality);
  let nationality: CrossValidatedPassportField;
  if (visNat && mrz?.nationalityCode) {
    const aliases = NATIONALITY_ISO3_ALIASES[mrz.nationalityCode];
    const matchesAlias = !aliases || aliases.some((a) => visNat.includes(a) || a.includes(visNat));
    if (!matchesAlias && visNat !== mrz.nationalityCode) {
      nationality = {
        value: null,
        confidence: 0,
        conflictReason: `Visual nationality (${visNat}) conflicts with MRZ code (${mrz.nationalityCode})`,
      };
    } else {
      nationality = { value: visNat, confidence: Math.max(conf.nationality ?? 0.9, 0.95) };
    }
  } else if (visNat) {
    nationality = { value: visNat, confidence: conf.nationality ?? 0.88 };
  } else if (mrz?.nationalityCode) {
    const mapped = NATIONALITY_ISO3_ALIASES[mrz.nationalityCode]?.[0] || mrz.nationalityCode;
    nationality = { value: mapped, confidence: 0.85 };
  } else {
    nationality = { value: null, confidence: 0, conflictReason: reasons.nationality || 'Nationality unreadable' };
  }

  // 5. Place of Birth
  const visPob = normUpper(visual.placeOfBirth);
  const placeOfBirth: CrossValidatedPassportField = visPob
    ? { value: visPob, confidence: conf.placeOfBirth ?? 0.88 }
    : { value: null, confidence: 0, conflictReason: reasons.placeOfBirth || 'Place of birth unreadable' };

  // 6. Date of Birth
  const countryHint = visual.country || visual.nationality || undefined;
  const visDob = normalizeIsoDate(visual.dateOfBirth, {
    countryHint,
    contextSnippet: visual.contextSnippets?.dateOfBirth,
  });
  const mrzDob = mrz?.validFormat && mrz.dobCheckValid ? mrz.dateOfBirth : null;
  let dateOfBirth: CrossValidatedPassportField;
  if (visDob && mrzDob && visDob !== mrzDob) {
    dateOfBirth = {
      value: null,
      confidence: 0,
      conflictReason: `Visual DOB (${visDob}) conflicts with MRZ DOB (${mrzDob})`,
    };
  } else if (visDob) {
    dateOfBirth = {
      value: visDob,
      confidence: mrzDob === visDob ? Math.max(conf.dateOfBirth ?? 0.9, 0.97) : (conf.dateOfBirth ?? 0.86),
    };
  } else if (mrzDob) {
    dateOfBirth = { value: mrzDob, confidence: 0.92 };
  } else {
    dateOfBirth = { value: null, confidence: 0, conflictReason: reasons.dateOfBirth || 'Date of birth unreadable' };
  }

  // 7. Issue Date (not in MRZ)
  const visIssue = normalizeIsoDate(visual.passportIssueDate, {
    countryHint,
    contextSnippet: visual.contextSnippets?.passportIssueDate,
  });
  const passportIssueDate: CrossValidatedPassportField = visIssue
    ? { value: visIssue, confidence: conf.passportIssueDate ?? 0.88 }
    : {
        value: null,
        confidence: 0,
        conflictReason: reasons.passportIssueDate || 'Passport issue date unreadable',
      };

  // 8. Expiry Date
  const visExp = normalizeIsoDate(visual.passportExpiryDate, {
    countryHint,
    contextSnippet: visual.contextSnippets?.passportExpiryDate,
  });
  const mrzExp = mrz?.validFormat && mrz.expiryCheckValid ? mrz.expiryDate : null;
  let passportExpiryDate: CrossValidatedPassportField;
  if (visExp && mrzExp && visExp !== mrzExp) {
    passportExpiryDate = {
      value: null,
      confidence: 0,
      conflictReason: `Visual expiry (${visExp}) conflicts with MRZ expiry (${mrzExp})`,
    };
  } else if (visExp) {
    passportExpiryDate = {
      value: visExp,
      confidence: mrzExp === visExp ? Math.max(conf.passportExpiryDate ?? 0.9, 0.97) : (conf.passportExpiryDate ?? 0.86),
    };
  } else if (mrzExp) {
    passportExpiryDate = { value: mrzExp, confidence: 0.92 };
  } else {
    passportExpiryDate = {
      value: null,
      confidence: 0,
      conflictReason: reasons.passportExpiryDate || 'Passport expiry date unreadable',
    };
  }

  return {
    passportNumber,
    surname,
    givenName,
    nationality,
    placeOfBirth,
    dateOfBirth,
    passportIssueDate,
    passportExpiryDate,
  };
}
