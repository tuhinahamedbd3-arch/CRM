import { describe, expect, it } from 'vitest';
import {
  inferNativeLanguageUppercase,
  normalizeStoredNativeLanguage,
  resolveNativeLanguageInfo,
} from '../utils/nativeLanguage';
import { deriveNativeLanguage } from '../server/extensionFieldMapper';
import {
  createEmptyStudentFillContext,
  resolveOfflineFormValuesForStudent,
} from '../server/offlineFormEngine';

describe('Native Language Auto-Inference', () => {
  it('assigns exact official native language for single-official-language countries', () => {
    expect(inferNativeLanguageUppercase('BANGLADESH')).toBe('BENGALI');
    expect(inferNativeLanguageUppercase('IRAN')).toBe('PERSIAN');
    expect(inferNativeLanguageUppercase('MOROCCO')).toBe('ARABIC');
    expect(inferNativeLanguageUppercase('LIBYA')).toBe('ARABIC');
    expect(inferNativeLanguageUppercase('BRAZIL')).toBe('PORTUGUESE');
    expect(inferNativeLanguageUppercase('INDONESIA')).toBe('INDONESIAN');
    expect(inferNativeLanguageUppercase('VIETNAM')).toBe('VIETNAMESE');
    expect(inferNativeLanguageUppercase('THAILAND')).toBe('THAI');
    expect(inferNativeLanguageUppercase('TURKEY')).toBe('TURKISH');
    expect(inferNativeLanguageUppercase('RUSSIA')).toBe('RUSSIAN');
    expect(inferNativeLanguageUppercase('NEPAL')).toBe('NEPALI');
    expect(inferNativeLanguageUppercase('UZBEKISTAN')).toBe('UZBEK');
    expect(inferNativeLanguageUppercase('JAPAN')).toBe('JAPANESE');
    expect(inferNativeLanguageUppercase('SOUTH KOREA')).toBe('KOREAN');
    expect(inferNativeLanguageUppercase('NIGERIA')).toBe('ENGLISH');
    expect(inferNativeLanguageUppercase('NIGER')).toBe('FRENCH');
  });

  it('assigns the most common native language for multi-language countries', () => {
    expect(inferNativeLanguageUppercase('PAKISTAN')).toBe('URDU');
    expect(inferNativeLanguageUppercase('INDIA')).toBe('HINDI');
    expect(inferNativeLanguageUppercase('AFGHANISTAN')).toBe('PASHTO');
    expect(inferNativeLanguageUppercase('TANZANIA')).toBe('SWAHILI');
    expect(inferNativeLanguageUppercase('KENYA')).toBe('SWAHILI');
    expect(inferNativeLanguageUppercase('SRI LANKA')).toBe('SINHALA');
    expect(inferNativeLanguageUppercase('KYRGYZSTAN')).toBe('KYRGYZ');
    expect(inferNativeLanguageUppercase('KAZAKHSTAN')).toBe('KAZAKH');
    expect(inferNativeLanguageUppercase('PHILIPPINES')).toBe('FILIPINO');
    expect(inferNativeLanguageUppercase('MALAYSIA')).toBe('MALAY');
    expect(inferNativeLanguageUppercase('SINGAPORE')).toBe('ENGLISH');
    expect(inferNativeLanguageUppercase('CANADA')).toBe('ENGLISH');
    expect(inferNativeLanguageUppercase('BELGIUM')).toBe('DUTCH');
    expect(inferNativeLanguageUppercase('SWITZERLAND')).toBe('GERMAN');
    expect(inferNativeLanguageUppercase('CAMEROON')).toBe('FRENCH');
    expect(inferNativeLanguageUppercase('RWANDA')).toBe('KINYARWANDA');
    expect(inferNativeLanguageUppercase('SOUTH AFRICA')).toBe('ZULU');
  });

  it('recognizes nationality demonyms, ISO codes, and city/region fallback in order', () => {
    expect(inferNativeLanguageUppercase('IRANIAN')).toBe('PERSIAN');
    expect(inferNativeLanguageUppercase('BANGLADESHI')).toBe('BENGALI');
    expect(inferNativeLanguageUppercase('MAROCAINE')).toBe('ARABIC');
    expect(inferNativeLanguageUppercase('BRASILEIRO(A)')).toBe('PORTUGUESE');
    expect(inferNativeLanguageUppercase('BRA')).toBe('PORTUGUESE');
    // Region / place of birth fallback when nationality and country are empty
    expect(inferNativeLanguageUppercase('', '', '', 'TRIPOLI/LBY')).toBe('ARABIC');
    expect(inferNativeLanguageUppercase('', '', '', 'SARI')).toBe('PERSIAN');
    expect(inferNativeLanguageUppercase('', '', '', 'BISHKEK')).toBe('KYRGYZ');
    expect(inferNativeLanguageUppercase('', '', '', 'DHAKA')).toBe('BENGALI');
    expect(inferNativeLanguageUppercase('', '', '', 'SETTAT/MAROC')).toBe('ARABIC');
  });

  it('preserves explicit custom native language while auto-filling empty values', () => {
    expect(normalizeStoredNativeLanguage('Dari', 'AFGHAN', 'AFGHANISTAN')).toBe('DARI');
    expect(normalizeStoredNativeLanguage('', 'IRANIAN', 'IRAN')).toBe('PERSIAN');
    expect(resolveNativeLanguageInfo('Pakistan').candidates).toContain('Urdu');
    expect(deriveNativeLanguage('Kyrgyz Republic').primary).toBe('Kyrgyz');
  });

  it('uses explicit portfolio nativeLanguage in offlineFormEngine and falls back when omitted', async () => {
    const ctx = createEmptyStudentFillContext('HDU');
    ctx.nationality = 'AFGHAN';
    ctx.profileExt.country = 'AFGHANISTAN';
    ctx.profileExt.nativeLanguage = 'DARI';

    const slots = [
      {
        id: 'lang',
        page: 1,
        xPct: 0,
        yPct: 0,
        wPct: 10,
        hPct: 5,
        detectedLabel: 'Native Language',
        mappedFieldKey: 'nativeLanguage' as const,
      },
    ];

    const customVals = await resolveOfflineFormValuesForStudent(slots, ctx);
    expect(customVals.lang).toBe('DARI');

    ctx.profileExt.nativeLanguage = '';
    const autoVals = await resolveOfflineFormValuesForStudent(slots, ctx);
    expect(autoVals.lang).toBe('PASHTO');
  });
});
