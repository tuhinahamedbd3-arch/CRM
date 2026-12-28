import type { UniversityTemplateProfile } from './types.ts';

export const ncwuProfile: UniversityTemplateProfile = {
  id: 'ncwu',
  name: 'North China University of Water Resources and Electric Power (NCWU)',
  matchesMeta: (metaText) =>
    /(?:\bncwu\b|north\s*china\s*university\s*of\s*water|华北水利水电)/i.test(metaText),
  matchesSlots: (slots) =>
    slots.some((s) =>
      /(?:所获学历\s*\(?diploma\/obtained\)?|zip\s*code\s*and\s*contact\s*person|\(\s*country\s*code\s*\))/i.test(
        `${s.detectedLabel || ''} ${s.docxLabelPrefix || ''}`
      )
    ),
  isStaleSlots: (slots) => {
    const hasWrongDob = slots.some(
      (s) =>
        /date\s*of\s*birth/i.test(`${s.detectedLabel || ''} ${s.docxLabelPrefix || ''}`) &&
        s.mappedFieldKey === 'placeOfBirth'
    );
    const hasDuplicateReligionNationality =
      slots.some(
        (s) =>
          /religion/i.test(`${s.detectedLabel || ''} ${s.docxLabelPrefix || ''}`) &&
          s.mappedFieldKey === 'religion'
      ) &&
      slots.some(
        (s) =>
          /religion/i.test(`${s.detectedLabel || ''} ${s.docxLabelPrefix || ''}`) &&
          s.mappedFieldKey === 'nationality'
      );
    const hasCommonLanguageInSameCell = slots.some(
      (s) =>
        /(?:common\s*language|通用语言)/i.test(
          `${s.detectedLabel || ''} ${s.docxLabelPrefix || ''}`
        ) &&
        s.mappedFieldKey === 'nativeLanguage' &&
        /:p:\d+$/.test(s.docxLocator || '')
    );
    const missingCountryCodeSplit =
      slots.some((s) =>
        /(?:cell-?phone|\(\s*country\s*code\s*\))/i.test(
          `${s.detectedLabel || ''} ${s.docxLabelPrefix || ''} ${s.docxTargetText || ''}`
        )
      ) && !slots.some((s) => s.mappedFieldKey === 'phoneCountryCode');
    const hasZipOnlyAddress = slots.some(
      (s) =>
        /zip\s*code\s*and\s*contact\s*person/i.test(
          `${s.detectedLabel || ''} ${s.docxLabelPrefix || ''}`
        ) && s.mappedFieldKey === 'addressZip'
    );
    const hasNonAscEducation = slots.some(
      (s) =>
        /所获学历\s*\(?diploma\/obtained\)?/i.test(
          `${s.detectedLabel || ''} ${s.docxLabelPrefix || ''}`
        ) && !s.mappedFieldKey.startsWith('eduAsc')
    );

    return (
      hasWrongDob ||
      hasDuplicateReligionNationality ||
      hasCommonLanguageInSameCell ||
      missingCountryCodeSplit ||
      hasZipOnlyAddress ||
      hasNonAscEducation
    );
  },
};
