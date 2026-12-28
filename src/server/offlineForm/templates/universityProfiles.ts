import type { UniversityTemplateProfile } from './types.ts';

export const hduProfile: UniversityTemplateProfile = {
  id: 'hdu',
  name: 'Hangzhou Dianzi University (HDU)',
  matchesMeta: (metaText) => /杭州电子科技大学|\bhdu\b|hangzhou\s*dianzi/i.test(metaText),
  isStaleSlots: (slots) => !slots.some((s) => s.mappedFieldKey === 'todayDate'),
};

export const shandongResumeProfile: UniversityTemplateProfile = {
  id: 'shandong_resume',
  name: 'Shandong University of Technology (Resume)',
  matchesMeta: (metaText) => /shandong|山东理工|resume|个人简历/i.test(metaText),
  matchesSlots: (slots) =>
    slots.some((s) =>
      /time\s+of\s+abtaining|abtaining\s+the\s+final\s+degree|time\s+of\s+learning\/working|name\s+of\s+the\s+school\s+or\s+the\s+company/i.test(
        `${s.detectedLabel || ''} ${s.docxLabelPrefix || ''}`
      )
    ),
  isStaleSlots: (slots) =>
    !slots.some((s) => s.mappedFieldKey === 'resume1Institution') ||
    slots.some((s) => s.mappedFieldKey === 'studentPhoto' && /:p:0$/i.test(s.docxLocator || '')),
};

export const lnpuProfile: UniversityTemplateProfile = {
  id: 'lnpu',
  name: 'Liaoning Petrochemical University (LNPU)',
  matchesMeta: (metaText) => /liaoning|petrochemical|\blnpu\b|辽宁石油化工/i.test(metaText),
  matchesSlots: (slots) =>
    slots.some((s) =>
      /study\s+at\s+liaoning|辽宁石油化工|本人正式授权/i.test(
        `${s.detectedLabel || ''} ${s.docxLabelPrefix || ''}`
      )
    ),
  isStaleSlots: (slots) => {
    const passportCount = slots.filter((s) => s.mappedFieldKey === 'passportNumber').length;
    const hasStudyStartDay = slots.some((s) => s.mappedFieldKey === 'studyStartDay');
    const hasFatherId = slots.some((s) => s.mappedFieldKey === 'fatherIdOrPassport');
    const hasTargetUni = slots.some((s) => s.mappedFieldKey === 'targetUniversity');
    return !hasStudyStartDay || !hasFatherId || hasTargetUni || passportCount >= 4;
  },
};
