import type { FamilyMemberRow, FinancialSupportProfile } from '../types/crm';

export interface SplitDateParts {
  year: string;
  month: string;
  day: string;
}

export function toAsciiDigits(raw: string): string {
  return raw
    .replace(/[০-৯]/g, (ch) => String(ch.charCodeAt(0) - 0x09e6))
    .replace(/[٠-٩]/g, (ch) => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (ch) => String(ch.charCodeAt(0) - 0x06f0));
}

export function parseIsoDateParts(raw?: string | null): SplitDateParts {
  const clean = toAsciiDigits((raw || '').trim());
  if (!clean) return { year: '', month: '', day: '' };

  // Canonical YYYY-MM-DD / YYYY/MM/DD / YYYY.MM.DD
  const ymd = clean.match(/^(\d{4})[-/.](\d{1,2})(?:[-/.](\d{1,2}))?$/);
  if (ymd) {
    return {
      year: ymd[1],
      month: ymd[2].padStart(2, '0'),
      day: ymd[3] ? ymd[3].padStart(2, '0') : '',
    };
  }

  // Empty-year partial strings emitted by formatIsoDateFromParts (e.g. "--02-21", "-02")
  const noYearFull = clean.match(/^--(\d{1,2})-(\d{1,2})$/);
  if (noYearFull) {
    return {
      year: '',
      month: noYearFull[1],
      day: noYearFull[2],
    };
  }
  const noYearMonth = clean.match(/^-(\d{1,2})$/);
  if (noYearMonth) {
    return { year: '', month: noYearMonth[1], day: '' };
  }
  const noYearDay = clean.match(/^--(\d{1,2})$/);
  if (noYearDay) {
    return { year: '', month: '', day: noYearDay[1] };
  }

  // Partial YYYY-MM-DD while typing/customizing year (e.g. "202-02-21" or "2024--21")
  const partialYmd = clean.match(/^(\d{0,4})-(\d{0,2})(?:-(\d{0,2}))?$/);
  if (partialYmd && (partialYmd[1] || partialYmd[2] || partialYmd[3])) {
    return {
      year: partialYmd[1] || '',
      month: partialYmd[2] || '',
      day: partialYmd[3] || '',
    };
  }

  // DD-MM-YYYY / DD/MM/YYYY / DD.MM.YYYY
  const dmy = clean.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (dmy) {
    const first = Number(dmy[1]);
    const second = Number(dmy[2]);
    // Treat as DD-MM-YYYY unless second > 12 (MM-DD-YYYY)
    if (second > 12 && first <= 12) {
      return {
        year: dmy[3],
        month: String(first).padStart(2, '0'),
        day: String(second).padStart(2, '0'),
      };
    }
    return {
      year: dmy[3],
      month: String(second).padStart(2, '0'),
      day: String(first).padStart(2, '0'),
    };
  }

  // Compact 8-digit YYYYMMDD
  const compactYmd = clean.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (compactYmd) {
    return {
      year: compactYmd[1],
      month: compactYmd[2],
      day: compactYmd[3],
    };
  }

  // Partial or complete Year only (1-4 digits)
  const yearOnly = clean.match(/^(\d{1,4})$/);
  if (yearOnly) {
    return { year: yearOnly[1], month: '', day: '' };
  }

  return { year: '', month: '', day: '' };
}

export function formatIsoDateFromParts(
  year: string,
  month: string,
  day: string,
  pad = true
): string {
  const y = toAsciiDigits(year).replace(/\D/g, '').slice(0, 4);
  const mRaw = toAsciiDigits(month).replace(/\D/g, '').slice(0, 2);
  const dRaw = toAsciiDigits(day).replace(/\D/g, '').slice(0, 2);

  if (!y && !mRaw && !dRaw) return '';

  const m = pad && mRaw ? mRaw.padStart(2, '0') : mRaw;
  const d = pad && dRaw ? dRaw.padStart(2, '0') : dRaw;

  if (y && m && d) return `${y}-${m}-${d}`;
  if (y && m) return `${y}-${m}`;
  if (y && d) return `${y}--${d}`;
  if (y) return y;
  if (m && d) return `--${m}-${d}`;
  if (m) return `-${m}`;
  return `--${d}`;
}

export function parseStudyDurationParts(raw?: string | null): {
  start: string;
  end: string;
} {
  const clean = (raw || '').trim();
  if (!clean) return { start: '', end: '' };

  const parts = clean.split(/\s+(?:TO|to|To|~|–|—)\s+|\s+-\s+/);
  if (parts.length >= 2) {
    return {
      start: parts[0].trim(),
      end: parts.slice(1).join(' ').trim(),
    };
  }
  return { start: clean, end: '' };
}

export function formatStudyDurationFromParts(start: string, end: string): string {
  const s = start.trim();
  const e = end.trim();
  if (s && e) return `${s} TO ${e}`;
  return s || e || '';
}

export function buildUnifiedFatherSponsorProfile(
  father: Partial<FamilyMemberRow> | undefined,
  fallbackContact: { phone?: string; email?: string; address?: string }
): FinancialSupportProfile {
  return {
    supporterName: (father?.name || '').trim(),
    relation: 'FATHER',
    occupation: (father?.occupation || '').trim(),
    workUnit: (father?.organization || '').trim(),
    phone: (father?.phone || fallbackContact.phone || '').trim(),
    email: (father?.email || fallbackContact.email || '').trim(),
    address: (father?.address || fallbackContact.address || '').trim(),
  };
}
