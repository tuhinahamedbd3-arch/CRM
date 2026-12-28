import type { OfflineFormSlot } from '../../../types/crm.ts';
import type { UniversityTemplateProfile } from './types.ts';

const SICHUAN_EDU_SLOT_MAP: Record<
  string,
  { mappedFieldKey: string; detectedLabel: string; clearTargetText?: boolean }
> = {
  't:0:r:4:c:0:p:2': {
    mappedFieldKey: 'addressAndPhone',
    detectedLabel: '9. Mailing address & telephone number',
  },
  't:0:r:11:c:0:p:0': {
    mappedFieldKey: 'custom',
    detectedLabel: '15. The guarantor charging your case in China (header only)',
    clearTargetText: true,
  },
  't:0:r:6:c:0:p:3:hl:0': {
    mappedFieldKey: 'seniorHighSchool',
    detectedLabel: 'the latest school graduated (Senior High)',
  },
  't:0:r:6:c:0:p:3:hl:1': {
    mappedFieldKey: 'seniorHighDuration',
    detectedLabel: 'Years attended (from / to) (Senior High)',
  },
  't:0:r:6:c:0:p:3:hl:2': {
    mappedFieldKey: 'seniorHighMajor',
    detectedLabel: 'Field of study (Senior High)',
  },
  't:0:r:6:c:0:p:3:hl:3': {
    mappedFieldKey: 'seniorHighStatus',
    detectedLabel: 'Certificate obtained (Senior High)',
  },
  't:0:r:6:c:0:p:4:hl:0': {
    mappedFieldKey: 'juniorHighSchool',
    detectedLabel: 'the latest school graduated (Junior High)',
  },
  't:0:r:6:c:0:p:4:hl:1': {
    mappedFieldKey: 'juniorHighDuration',
    detectedLabel: 'Years attended (from / to) (Junior High)',
  },
  't:0:r:6:c:0:p:4:hl:2': {
    mappedFieldKey: 'juniorHighMajor',
    detectedLabel: 'Field of study (Junior High)',
  },
  't:0:r:6:c:0:p:4:hl:3': {
    mappedFieldKey: 'juniorHighStatus',
    detectedLabel: 'Certificate obtained (Junior High)',
  },
};

export const sichuanArtsScienceProfile: UniversityTemplateProfile = {
  id: 'sichuan_arts_science',
  name: 'Sichuan University of Arts and Science (四川文理学院)',
  matchesMeta: (metaText) =>
    /sichuan\s*university\s*of\s*arts\s*(?:&|and)\s*science|四川文理学院/i.test(metaText),
  matchesSlots: (slots) =>
    slots.some((s) =>
      /四川文理学院|sichuan\s*university\s*of\s*arts\s*(?:&|and)\s*science/i.test(
        `${s.detectedLabel || ''} ${s.docxLabelPrefix || ''} ${s.docxTargetText || ''}`
      )
    ) ||
    slots.some((s) => s.docxLocator === 't:0:r:6:c:0:p:3:hl:0') &&
      slots.some((s) => s.docxLocator === 't:0:r:6:c:0:p:4:hl:3'),
  isStaleSlots: (slots) => {
    for (const [loc, expected] of Object.entries(SICHUAN_EDU_SLOT_MAP)) {
      const slot = slots.find((s) => s.docxLocator === loc);
      if (slot && slot.mappedFieldKey !== expected.mappedFieldKey) {
        return true;
      }
    }
    return false;
  },
  healSlot: (slot: OfflineFormSlot): OfflineFormSlot => {
    const loc = slot.docxLocator || '';
    const fix = SICHUAN_EDU_SLOT_MAP[loc];
    if (!fix) return slot;
    return {
      ...slot,
      mappedFieldKey: fix.mappedFieldKey,
      detectedLabel: fix.detectedLabel,
      docxReplaceMode: 'auto',
      ...(fix.clearTargetText ? { docxTargetText: undefined } : {}),
    };
  },
};
