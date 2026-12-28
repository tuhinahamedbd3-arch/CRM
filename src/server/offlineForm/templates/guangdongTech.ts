import type { UniversityTemplateProfile } from './types.ts';

export const guangdongTechProfile: UniversityTemplateProfile = {
  id: 'guangdong_tech',
  name: 'Guangdong Technology College (广东理工学院)',
  matchesMeta: (metaText) => /guangdong\s*technology\s*college|广东理工/i.test(metaText),
  matchesSlots: (slots) =>
    slots.some(
      (s) =>
        /^t:0:r:7:c:[0-3]:p:0$/.test(s.docxLocator || '') &&
        /native\s*language|marital\s*status|highest\s*education|occupation/i.test(
          `${s.detectedLabel || ''} ${s.docxLabelPrefix || ''}`
        )
    ) ||
    slots.some(
      (s) =>
        /guarantor\s*in\s*china|在华事务担保人/i.test(
          `${s.detectedLabel || ''} ${s.docxLabelPrefix || ''}`
        )
    ),
  isStaleSlots: (slots) =>
    slots.some(
      (s) =>
        /^t:0:r:7:c:[0-3]:p:0$/.test(s.docxLocator || '') &&
        /native\s*language|marital\s*status|highest\s*education|occupation/i.test(
          `${s.detectedLabel || ''} ${s.docxLabelPrefix || ''}`
        )
    ) ||
    (slots.some((s) => s.docxLocator === 't:6:r:0:c:0' && s.mappedFieldKey === 'refereeName') &&
      slots.some(
        (s) => s.docxLocator === 't:6:r:1:c:0' && s.mappedFieldKey === 'currentOccupation'
      )) ||
    slots.some(
      (s) =>
        (s.mappedFieldKey === 'fatherContactCombined' ||
          s.mappedFieldKey === 'motherContactCombined' ||
          s.mappedFieldKey === 'custom') &&
        /(?:address\s*(?:&|and)\s*tel|联系方式[\s\S]{0,20}(?:address|tel))/i.test(
          `${s.detectedLabel || ''} ${s.docxLabelPrefix || ''}`
        )
    ) ||
    slots.some((s) =>
      /guangzhou|guangdong|广州市越秀区|mmarufbd@|510098/i.test(
        `${s.detectedLabel || ''} ${s.docxLabelPrefix || ''} ${s.docxTargetText || ''}`
      )
    ),
};
