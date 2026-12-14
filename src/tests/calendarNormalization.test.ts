import { describe, expect, it } from 'vitest';
import {
  extractCompanionRefsFromText,
  normalizeAnyCalendarDate,
  normalizeStudyDurationCalendar,
} from '../server/calendarNormalization.ts';
import { normalizeFlexibleCompletionDate } from '../server/educationDuration.ts';
import { runFieldResolutionEngine } from '../server/fieldResolutionEngine.ts';
import type { DocumentInputPayload, IMultimodalExtractor } from '../server/llmProvider.ts';
import { normalizeIsoDate } from '../server/mrz.ts';
import type { DocumentType } from '../types/crm.ts';
import {
  formatIsoDateFromParts,
  parseIsoDateParts,
  toAsciiDigits,
} from '../utils/dateParts.ts';

describe('Strict Date Normalization & Calendar Conversion Engine', () => {
  it('converts Ethiopian Calendar (E.C.) months and full dates accurately to Gregorian AD', () => {
    const augEc = normalizeAnyCalendarDate('AUG 2018 E.C.');
    expect(augEc.calendar).toBe('ethiopian');
    expect(augEc.convertedFromLocal).toBe(true);
    expect(augEc.gregorianValue).toBe('2026-08');
    expect(augEc.originalDateNote).toContain('AUG 2018 E.C. converted to Gregorian 2026-08');

    const tikimtEc = normalizeAnyCalendarDate('TIKIMT 2019 E.C.');
    expect(tikimtEc.calendar).toBe('ethiopian');
    expect(tikimtEc.gregorianValue).toBe('2026-10');

    const meskeremDay = normalizeAnyCalendarDate('1 MESKEREM 2018 E.C.');
    expect(meskeremDay.isoDate).toBe('2025-09-11');

    const tikimtDay = normalizeAnyCalendarDate('1 TIKIMT 2019 E.C.');
    expect(tikimtDay.isoDate).toBe('2026-10-11');
  });

  it('converts Nepali Bikram Sambat (B.S.), Thai Buddhist Era (B.E.), Islamic Hijri (A.H.), and Bengali dates accurately', () => {
    // Nepali BS (>= 1950)
    const nepYear = normalizeAnyCalendarDate('2081 B.S.');
    expect(nepYear.calendar).toBe('nepali_bs');
    expect(nepYear.gregorianValue).toBe('2024');
    const nepDay = normalizeAnyCalendarDate('1 Baishakh 2081 B.S.');
    expect(nepDay.isoDate).toBe('2024-04-14');

    // Thai Buddhist Era (BE = AD + 543)
    const thaiYear = normalizeAnyCalendarDate('2567 B.E.');
    expect(thaiYear.calendar).toBe('thai_be');
    expect(thaiYear.gregorianValue).toBe('2024');
    expect(normalizeIsoDate('13 OCT 2546 B.E.')).toBe('2003-10-13');
    expect(normalizeIsoDate('13 OCT 2546')).toBe('2003-10-13');

    // Islamic Hijri (AH)
    const hijriDay = normalizeAnyCalendarDate('1 Muharram 1446 A.H.');
    expect(hijriDay.calendar).toBe('islamic_ah');
    expect(hijriDay.isoDate).toBe('2024-07-07');
    expect(normalizeIsoDate('1446-01-01 A.H.')).toBe('2024-07-07');

    // Bengali Calendar (with Bengali numerals and English/Bengali B.S.)
    const benEn = normalizeAnyCalendarDate('1 Boishakh 1431 B.S.');
    expect(benEn.calendar).toBe('bengali');
    expect(benEn.isoDate).toBe('2024-04-14');
    const benBn = normalizeAnyCalendarDate('১ বৈশাখ ১৪৩১ বাংলা সন');
    expect(benBn.calendar).toBe('bengali');
    expect(benBn.isoDate).toBe('2024-04-14');
  });

  it('extracts dual-calendar companion references and normalizes study durations', () => {
    const refs = extractCompanionRefsFromText('Leaving Certificate issued on 2026 (2018 E.C.)', 'leaving.pdf');
    expect(refs).toHaveLength(1);
    expect(refs[0].calendar).toBe('ethiopian');
    expect(refs[0].localYear).toBe(2018);
    expect(refs[0].gregorianYear).toBe(2026);

    const dur = normalizeStudyDurationCalendar('2015 E.C. TO 2018 E.C.');
    expect(dur.duration).toBe('2022 TO 2026');
    expect(dur.notes.length).toBeGreaterThanOrEqual(2);

    expect(normalizeFlexibleCompletionDate('AUG 2018 E.C.')).toBe('2026-08-01');
  });

  it('uses cross-document companion verification so local transcript years never leak into Gregorian portfolio fields', async () => {
    const docs: DocumentInputPayload[] = [
      {
        tempId: 'd1',
        fileName: 'passport.jpg',
        mimeType: 'image/jpeg',
        buffer: Buffer.from('pass'),
        requestedType: 'Passport',
      },
      {
        tempId: 'd2',
        fileName: 'transcript.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('tr'),
        requestedType: 'Transcript',
      },
      {
        tempId: 'd3',
        fileName: 'leaving_certificate.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('cert'),
        requestedType: 'Certificate',
      },
      {
        tempId: 'd4',
        fileName: 'medical.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('med'),
        requestedType: 'Other',
      },
      {
        tempId: 'd5',
        fileName: 'student@example.com.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from(''),
        requestedType: 'Other',
      },
    ];

    const extractor: IMultimodalExtractor = {
      async classifyDocument() {
        return 'Other';
      },
      async extractPrimaryDocument(doc, resolvedType: DocumentType) {
        if (resolvedType === 'Passport') {
          return {
            passportNumber: 'EP9988776',
            surname: 'TESFAYE',
            givenName: 'ABEBЕ',
            nationality: 'ETHIOPIAN',
            country: 'ETHIOPIA',
            placeOfBirth: 'ADDIS ABABA',
            dateOfBirth: '2004-05-12',
            passportIssueDate: '2022-03-01',
            passportExpiryDate: '2027-02-28',
          };
        }
        if (doc.fileName === 'transcript.pdf') {
          return {
            institutionName: 'BOLE PREPARATORY SCHOOL',
            educationLevel: 'senior_high',
            // Simulates raw E.C. year extracted from transcript before conversion
            graduationOrEndDate: '2018',
            contextSnippets: {
              graduationOrEndDate: 'Completion Date: AUG 2018 E.C.',
            },
          };
        }
        if (doc.fileName === 'leaving_certificate.pdf') {
          return {
            institutionName: 'BOLE PREPARATORY SCHOOL',
            educationLevel: 'senior_high',
            graduationOrEndDate: '2026 (2018 E.C.)',
            contextSnippets: {
              graduationOrEndDate: 'Graduated in 2026 (2018 E.C.)',
            },
          };
        }
        if (doc.fileName === 'medical.pdf') {
          return {
            docCategory: 'medical',
            issueDate: '1 TIKIMT 2019 E.C.',
            contextSnippets: {
              issueDate: 'Examined on 1 TIKIMT 2019 E.C.',
            },
          };
        }
        return {};
      },
      async extractGapFields() {
        return [];
      },
    };

    const result = await runFieldResolutionEngine(docs, extractor, {
      referenceDateIso: '2026-11-01',
    });

    // Main duration & graduation fields must reflect Gregorian 2026, never raw 2018
    expect(result.fields.duration.value).toBeTruthy();
    expect(result.fields.duration.value).toContain('2026');
    expect(result.fields.duration.value).not.toContain('2018');
    expect(result.fields.duration.originalDateNote).toContain('2018 E.C.');
    expect(result.fields.duration.originalDateNote).toContain('2026');

    const seniorRow = result.portfolioProfile.educationHistory[0];
    expect(seniorRow.studyDuration).toContain('2026');
    expect(seniorRow.studyDuration).not.toContain('2018');

    // Medical doc "1 TIKIMT 2019 E.C." -> Gregorian "2026-10-11"
    const medMeta = result.otherMetadata.find((m) => m.fileName === 'medical.pdf');
    expect(medMeta?.issueDate).toBe('2026-10-11');
    expect(medMeta?.original_date_note).toContain('1 TIKIMT 2019 E.C. converted to Gregorian 2026-10-11');

    // Portfolio preserves audit trail
    expect(result.portfolioProfile.original_date_note).toContain('2018 E.C.');
    expect(result.portfolioProfile.original_date_note).toContain('2026-10-11');
  });

  it('converts unmarked Ethiopian transcript year when only companion certificate links 2026 (2018 E.C.)', async () => {
    const docs: DocumentInputPayload[] = [
      {
        tempId: 't1',
        fileName: 'transcript_only_raw_ec.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('tr'),
        requestedType: 'Transcript',
      },
      {
        tempId: 'c1',
        fileName: 'leaving_cert_dual.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('cert'),
        requestedType: 'Certificate',
      },
      {
        tempId: 'p1',
        fileName: 'passport.jpg',
        mimeType: 'image/jpeg',
        buffer: Buffer.from('p'),
        requestedType: 'Passport',
      },
    ];

    const extractor: IMultimodalExtractor = {
      async classifyDocument() {
        return 'Other';
      },
      async extractPrimaryDocument(doc, resolvedType: DocumentType) {
        if (resolvedType === 'Passport') {
          return {
            passportNumber: 'ET1234567',
            surname: 'BEKELE',
            givenName: 'SELAM',
            nationality: 'ETHIOPIAN',
            country: 'ETHIOPIA',
            dateOfBirth: '2007-04-10',
            passportIssueDate: '2024-01-10',
            passportExpiryDate: '2029-01-09',
          };
        }
        if (doc.fileName === 'transcript_only_raw_ec.pdf') {
          return {
            institutionName: 'HAWASSA SECONDARY SCHOOL',
            educationLevel: 'senior_high',
            // Unmarked 2018 on transcript while leaving cert proves 2026 (2018 E.C.)
            graduationOrEndDate: '2018',
          };
        }
        if (doc.fileName === 'leaving_cert_dual.pdf') {
          return {
            institutionName: 'HAWASSA SECONDARY SCHOOL',
            educationLevel: 'senior_high',
            graduationOrEndDate: '2026 (2018 E.C.)',
          };
        }
        return {};
      },
      async extractGapFields() {
        return [];
      },
    };

    const result = await runFieldResolutionEngine(docs, extractor);
    expect(result.fields.duration.value).toContain('2026');
    expect(result.fields.duration.value).not.toContain('2018');
  });

  it('preserves full 4-digit years, partial-year edit state, and Unicode digits in SplitDateBoxes helpers', () => {
    expect(toAsciiDigits('২০২৪-০২-২১')).toBe('2024-02-21');
    expect(parseIsoDateParts('2024-02-21')).toEqual({
      year: '2024',
      month: '02',
      day: '21',
    });
    expect(parseIsoDateParts('২০২৪-০২-২১')).toEqual({
      year: '2024',
      month: '02',
      day: '21',
    });
    // Mid-edit partial year should preserve month and day instead of wiping them
    expect(parseIsoDateParts('202-02-21')).toEqual({
      year: '202',
      month: '02',
      day: '21',
    });
    expect(parseIsoDateParts('--02-21')).toEqual({
      year: '',
      month: '02',
      day: '21',
    });
    expect(formatIsoDateFromParts('2024', '2', '21', true)).toBe('2024-02-21');
    expect(formatIsoDateFromParts('২০২৫', '09', '01', true)).toBe('2025-09-01');
  });
});
