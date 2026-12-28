import type { UniversityTemplateProfile } from './types.ts';

const RED_WARNING_RE =
  /请用电脑|do\s*not\s*use\s*handwriting|请仔细核对邮箱地址|confirm\s*if\s*your\s*e-?mail\s*address|e-jw202/i;

export const guetProfile: UniversityTemplateProfile = {
  id: 'guet',
  name: 'Guilin University of Electronic Technology (GUET / 桂林电子科技大学)',
  matchesMeta: (metaText) =>
    /\bguet\b|guilin\s*university\s*of\s*electronic\s*technology|桂林电子科技大学/i.test(metaText),
  matchesSlots: (slots) =>
    slots.some((s) =>
      /guilin\s*university\s*of\s*electronic\s*technology|桂林电子科技大学/i.test(
        `${s.detectedLabel || ''} ${s.docxLabelPrefix || ''} ${s.docxTargetText || ''}`
      )
    ),
  isStaleSlots: (slots) => {
    const hasNonYellowSlot = slots.some(
      (s) => s.highlightSource !== 'word_highlight' && s.mappedFieldKey !== 'studentPhoto'
    );
    const hasMissingPhotoSlot = !slots.some((s) => s.mappedFieldKey === 'studentPhoto');
    const hasRedWarningSlot = slots.some((s) =>
      RED_WARNING_RE.test(`${s.detectedLabel || ''} ${s.docxTargetText || ''}`)
    );
    const hasWrongPersonalInfo = slots.some(
      (s) =>
        /^p:(?:5[5-9]|6[0-6])(?::hl:\d+)?$/.test(s.docxLocator || '') &&
        (s.mappedFieldKey === 'clearMask' || s.mappedFieldKey === 'workExp1Duration')
    );
    const hasUnmappedFamilyOrDate = slots.some(
      (s) =>
        (/^(?:t:2:r:[12]:c:[234]|p:16:hl:[012]|p:83|p:85:hl:[0-3])$/.test(s.docxLocator || '') ||
          /^p:75$/.test(s.docxLocator || '')) &&
        s.mappedFieldKey === 'custom'
    );

    const hasWrongDobSplit = slots.some(
      (s) =>
        (s.docxLocator === 'p:59:hl:1' && s.mappedFieldKey !== 'dobMonth') ||
        (s.docxLocator === 'p:59:hl:2' && s.mappedFieldKey !== 'dobDay')
    );

    return (
      hasNonYellowSlot ||
      hasMissingPhotoSlot ||
      hasRedWarningSlot ||
      hasWrongPersonalInfo ||
      hasUnmappedFamilyOrDate ||
      hasWrongDobSplit
    );
  },
};
