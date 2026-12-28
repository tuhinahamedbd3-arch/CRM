import type { OfflineFormSlot } from '../../../types/crm.ts';

export const CURRENT_DOCX_PARSER_VERSION = 5;

export interface UniversityFormMeta {
  formTitle?: string;
  universityName?: string;
  fileName?: string;
}

export interface UniversityTemplateProfile {
  id: string;
  name: string;
  matchesMeta: (metaText: string) => boolean;
  matchesSlots?: (slots: OfflineFormSlot[]) => boolean;
  isStaleSlots: (slots: OfflineFormSlot[], fillPrompt?: string) => boolean;
  healSlot?: (slot: OfflineFormSlot) => OfflineFormSlot;
}
