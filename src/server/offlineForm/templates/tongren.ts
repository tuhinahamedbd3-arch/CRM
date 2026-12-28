import type { UniversityTemplateProfile } from './types.ts';

export const tongrenProfile: UniversityTemplateProfile = {
  id: 'tongren',
  name: 'Tongren University (铜仁学院)',
  matchesMeta: (metaText) => /tongren|铜仁学院|guardianship\s*letter|监护书/i.test(metaText),
  matchesSlots: (slots) =>
    slots.some((s) =>
      /tongren|铜仁学院|经济担保同意书|本人\s*my\s*name\s*is|金融担保|financial\s*sponsor[\u2019']?s?\s*signature/i.test(
        `${s.detectedLabel || ''} ${s.docxLabelPrefix || ''}`
      )
    ),
  isStaleSlots: (slots) => {
    const hasWrongSponsorDate = slots.some((s) => {
      const lbl = `${s.detectedLabel || ''} ${s.docxLabelPrefix || ''}`;
      return (
        /(?:date\s*\/\s*日期|签署时间\s*\(?\s*date\s*\)?)/i.test(lbl) &&
        !s.mappedFieldKey.startsWith('today')
      );
    });
    const hasWrongGuardianFatherName = slots.some(
      (s) =>
        /本人\s*my\s*name\s*is/i.test(`${s.detectedLabel || ''} ${s.docxLabelPrefix || ''}`) &&
        s.mappedFieldKey !== 'fatherName'
    );
    const hasWrongGuardianFatherPassport = slots.some((s) => {
      const lbl = `${s.detectedLabel || ''} ${s.docxLabelPrefix || ''}`;
      return (
        /(?:身份证号\s*\/\s*护照号|id\s*no\.?\s*\/\s*passport)/i.test(lbl) &&
        !/(?:student|child|applicant|留学生|学生|子女)/i.test(lbl) &&
        s.mappedFieldKey !== 'fatherIdOrPassport'
      );
    });
    const hasUnmappedTongrenFamilyStatus = slots.some(
      (s) =>
        /^t:0:r:4[34]:c:[1-4]$/.test(s.docxLocator || '') &&
        s.mappedFieldKey === 'custom'
    );

    return (
      hasWrongSponsorDate ||
      hasWrongGuardianFatherName ||
      hasWrongGuardianFatherPassport ||
      hasUnmappedTongrenFamilyStatus
    );
  },
};
