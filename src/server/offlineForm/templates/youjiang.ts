import type { OfflineFormSlot } from '../../../types/crm.ts';
import type { UniversityTemplateProfile } from './types.ts';

export const YOUJIANG_PERM_KEYS = [
  'addressCity',
  'addressProvince',
  'addressCountry',
  'addressZip',
  'address',
  'phone',
  'email',
] as const;

export const youjiangProfile: UniversityTemplateProfile = {
  id: 'youjiang_medical',
  name: 'Youjiang Medical University for Nationalities (右江民族医学院)',
  matchesMeta: (metaText) =>
    /youjiang\s*medical\s*university|右江民族医学院/i.test(metaText),
  matchesSlots: (slots) =>
    slots.some((s) =>
      /youjiang\s*medical\s*university|右江民族医学院/i.test(
        `${s.detectedLabel || ''} ${s.docxLabelPrefix || ''} ${s.docxTargetText || ''}`
      )
    ) ||
    slots.some(
      (s) =>
        /^t:0:r:0:c:0:p:\d+$/.test(s.docxLocator || '') &&
        /if\s*inconsistent|如不一致请写明/i.test(
          `${s.detectedLabel || ''} ${s.docxLabelPrefix || ''}`
        )
    ),
  isStaleSlots: (slots) => {
    const inconsistentSlot = slots.find((s) =>
      /if\s*inconsistent|如不一致请写明/i.test(
        `${s.detectedLabel || ''} ${s.docxLabelPrefix || ''}`
      )
    );
    if (inconsistentSlot && inconsistentSlot.mappedFieldKey !== 'clearMask') {
      return true;
    }
    const permSlots = slots.filter((s) =>
      /^permanent\s*address\s*-\s*/i.test(s.detectedLabel || '')
    );
    if (permSlots.length < 7) {
      return true;
    }
    const presentKeys = new Set(permSlots.map((s) => s.mappedFieldKey));
    return YOUJIANG_PERM_KEYS.some((k) => !presentKeys.has(k));
  },
  healSlot: (slot: OfflineFormSlot): OfflineFormSlot => {
    const labelText = `${slot.detectedLabel || ''} ${slot.docxLabelPrefix || ''}`;
    if (
      /^t:0:r:0:c:0:p:\d+$/.test(slot.docxLocator || '') &&
      /if\s*inconsistent|如不一致请写明/i.test(labelText)
    ) {
      return {
        ...slot,
        mappedFieldKey: 'clearMask',
        docxReplaceMode: 'clear',
        detectedLabel: '如不一致请写明 If inconsistent, please specify (keep empty)',
      };
    }
    return slot;
  },
};
