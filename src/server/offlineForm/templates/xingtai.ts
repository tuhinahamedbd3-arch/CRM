import type { OfflineFormSlot } from '../../../types/crm.ts';
import type { UniversityTemplateProfile } from './types.ts';

const XINGTAI_EDU_SLOT_MAP: Record<
  string,
  { mappedFieldKey: string; detectedLabel: string }
> = {
  't:2:r:1:c:0': {
    mappedFieldKey: 'juniorHighDuration',
    detectedLabel: 'Dates of Attendance (Junior High)',
  },
  't:2:r:1:c:1': {
    mappedFieldKey: 'juniorHighSchool',
    detectedLabel: 'School Name (Junior High)',
  },
  't:2:r:1:c:2': {
    mappedFieldKey: 'juniorHighStatus',
    detectedLabel: 'Certificate or Diploma (Junior High)',
  },
  't:2:r:2:c:0': {
    mappedFieldKey: 'seniorHighDuration',
    detectedLabel: 'Dates of Attendance (Senior High)',
  },
  't:2:r:2:c:1': {
    mappedFieldKey: 'seniorHighSchool',
    detectedLabel: 'School Name (Senior High)',
  },
  't:2:r:2:c:2': {
    mappedFieldKey: 'seniorHighStatus',
    detectedLabel: 'Certificate or Diploma (Senior High)',
  },
};

const XINGTAI_UNCHECKED_PROGRAM_LOCATORS = new Set([
  't:1:r:2:c:2:p:0',
  't:1:r:2:c:2',
  't:1:r:3:c:2:p:0',
  't:1:r:3:c:2:p:1',
  't:1:r:3:c:2',
  't:1:r:4:c:2:p:0',
  't:1:r:4:c:2',
]);

export const xingtaiProfile: UniversityTemplateProfile = {
  id: 'xingtai',
  name: 'Xingtai University (邢台学院)',
  matchesMeta: (metaText) => /xingtai\s*university|邢台学院/i.test(metaText),
  matchesSlots: (slots) =>
    slots.some((s) =>
      /xingtai\s*university|邢台学院/i.test(
        `${s.detectedLabel || ''} ${s.docxLabelPrefix || ''} ${s.docxTargetText || ''}`
      )
    ) ||
    (slots.some((s) => s.docxLocator === 't:1:r:5:c:2:p:1' && /anticipated\s*major/i.test(s.detectedLabel || '')) &&
      slots.some((s) => s.docxLocator === 't:2:r:1:c:0') &&
      slots.some((s) => s.docxLocator === 't:2:r:2:c:2')),
  isStaleSlots: (slots) => {
    for (const [loc, expected] of Object.entries(XINGTAI_EDU_SLOT_MAP)) {
      const slot = slots.find((s) => s.docxLocator === loc);
      if (slot && slot.mappedFieldKey !== expected.mappedFieldKey) {
        return true;
      }
    }
    return slots.some(
      (s) =>
        s.docxLocator &&
        XINGTAI_UNCHECKED_PROGRAM_LOCATORS.has(s.docxLocator) &&
        s.mappedFieldKey !== 'custom'
    );
  },
  healSlot: (slot: OfflineFormSlot): OfflineFormSlot => {
    const loc = slot.docxLocator || '';
    const eduFix = XINGTAI_EDU_SLOT_MAP[loc];
    if (eduFix) {
      return {
        ...slot,
        mappedFieldKey: eduFix.mappedFieldKey,
        detectedLabel: eduFix.detectedLabel,
        docxReplaceMode: 'auto',
      };
    }
    if (XINGTAI_UNCHECKED_PROGRAM_LOCATORS.has(loc)) {
      return {
        ...slot,
        mappedFieldKey: 'custom',
        detectedLabel: 'Unchecked program row (leave blank unless checked)',
        docxReplaceMode: 'auto',
      };
    }
    return slot;
  },
};
