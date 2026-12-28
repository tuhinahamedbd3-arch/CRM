import type { UniversityTemplateProfile } from './types.ts';

export const hznuProfile: UniversityTemplateProfile = {
  id: 'hznu',
  name: 'Hangzhou Normal University (HZNU)',
  matchesMeta: (metaText) => /hangzhou\s*normal|\bhznu\b|杭州师范/i.test(metaText),
  matchesSlots: (slots) =>
    slots.some(
      (s) =>
        (s.mappedFieldKey === 'fatherIdOrPassport' || s.mappedFieldKey === 'motherIdOrPassport') &&
        /(?:family\s*name|given\s*name|surname|护照姓|护照名)/i.test(s.detectedLabel || '')
    ),
  isStaleSlots: (slots) =>
    slots.some(
      (s) =>
        (s.mappedFieldKey === 'fatherIdOrPassport' || s.mappedFieldKey === 'motherIdOrPassport') &&
        /(?:family\s*name|given\s*name|surname|护照姓|护照名)/i.test(s.detectedLabel || '')
    ),
  healSlot: (slot) => {
    const lbl = slot.detectedLabel || '';
    if (
      (slot.mappedFieldKey === 'fatherIdOrPassport' ||
        slot.mappedFieldKey === 'fatherName' ||
        slot.mappedFieldKey === 'motherIdOrPassport' ||
        slot.mappedFieldKey === 'motherName') &&
      /(?:given\s*name|first\s*name|护照名|(?:^|[\s/／(（])名(?:\s*\/\s*given|\s*[)）]|\s*$))/i.test(lbl) &&
      !/(?:family\s*name|surname|last\s*name|护照姓|姓名|full\s*name|passport\s*(?:or\s*id\s*)?(?:no|num|number|#)|护照号|护照或证件|身份证|证件)/i.test(
        lbl
      )
    ) {
      return { ...slot, mappedFieldKey: 'clearMask' };
    }
    if (
      (slot.mappedFieldKey === 'fatherIdOrPassport' ||
        slot.mappedFieldKey === 'motherIdOrPassport') &&
      /(?:surname|family\s*name|last\s*name|护照姓|护照姓名|护照用名|name\s*(?:as\s*)?in\s*passport|passport\s*name)/i.test(
        lbl
      ) &&
      !/(?:passport\s*(?:or\s*id\s*)?(?:no|num|number|#)|护照号|护照或证件|身份证|证件)/i.test(lbl)
    ) {
      return {
        ...slot,
        mappedFieldKey:
          slot.mappedFieldKey === 'motherIdOrPassport' ? 'motherName' : 'fatherName',
      };
    }
    return slot;
  },
};
