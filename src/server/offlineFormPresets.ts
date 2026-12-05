import type { OfflineFormSlot } from '../types/crm.ts';

interface OfflineFormPreset {
  assetRelPath: string;
  fileName: string;
  universityMatch: string;
  defaultUniversityName: string;
  formTitle: string;
  slots: OfflineFormSlot[];
}

// Intentionally empty: built-in Beihang & GUET offline form presets were permanently removed
// so deleted forms never re-appear on server restarts, updates, or page reloads.
export const OFFLINE_FORM_PRESETS: OfflineFormPreset[] = [];

export async function ensureOfflineFormsSeeded(_actorUid = 'system-seed'): Promise<void> {
  // No-op: never auto-seed preset university offline forms.
}
