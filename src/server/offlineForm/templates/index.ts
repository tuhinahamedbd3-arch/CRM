import type { OfflineFormSlot } from '../../../types/crm.ts';
import {
  CURRENT_DOCX_PARSER_VERSION,
  type UniversityFormMeta,
  type UniversityTemplateProfile,
} from './types.ts';
import { ncwuProfile } from './ncwu.ts';
import { hznuProfile } from './hznu.ts';
import { guangdongTechProfile } from './guangdongTech.ts';
import { tongrenProfile } from './tongren.ts';
import { guetProfile } from './guet.ts';
import { sichuanArtsScienceProfile } from './sichuanArtsScience.ts';
import { jufeProfile } from './jufe.ts';
import { youjiangProfile } from './youjiang.ts';
import { beihangProfile } from './beihang.ts';
import { xingtaiProfile } from './xingtai.ts';
import { hduProfile, lnpuProfile, shandongResumeProfile } from './universityProfiles.ts';

export { CURRENT_DOCX_PARSER_VERSION, type UniversityFormMeta, type UniversityTemplateProfile };

export const UNIVERSITY_TEMPLATE_PROFILES: UniversityTemplateProfile[] = [
  ncwuProfile,
  hznuProfile,
  guangdongTechProfile,
  tongrenProfile,
  guetProfile,
  sichuanArtsScienceProfile,
  jufeProfile,
  youjiangProfile,
  beihangProfile,
  xingtaiProfile,
  hduProfile,
  shandongResumeProfile,
  lnpuProfile,
];

export function healSlotsWithTemplateProfiles(
  slot: OfflineFormSlot,
  allSlots?: OfflineFormSlot[],
  formMeta?: UniversityFormMeta
): OfflineFormSlot {
  const metaText = `${formMeta?.universityName || ''} ${formMeta?.formTitle || ''} ${formMeta?.fileName || ''}`;
  const hasContext = Array.isArray(allSlots) && allSlots.length > 0;
  let current = slot;
  for (const profile of UNIVERSITY_TEMPLATE_PROFILES) {
    if (!profile.healSlot) continue;
    const isMatched =
      (metaText.trim().length > 0 && profile.matchesMeta(metaText)) ||
      (hasContext && profile.matchesSlots ? profile.matchesSlots(allSlots) : false);
    if (!isMatched) continue;
    current = profile.healSlot(current);
  }
  return current;
}

export function shouldAutoReanalyzeDocxSlots(
  slots: OfflineFormSlot[],
  fillPrompt?: string,
  formMeta?: UniversityFormMeta
): boolean {
  if (!Array.isArray(slots) || slots.length === 0) return true;

  const metaText = `${formMeta?.universityName || ''} ${formMeta?.formTitle || ''} ${formMeta?.fileName || ''}`;

  // Fast version check: if all slots already match the current parser version and no template override needs upgrading
  const needsVersionUpgrade = slots.some(
    (s) => (s.parserVersion ?? 0) < CURRENT_DOCX_PARSER_VERSION
  );

  for (const profile of UNIVERSITY_TEMPLATE_PROFILES) {
    const matched =
      profile.matchesMeta(metaText) || (profile.matchesSlots ? profile.matchesSlots(slots) : false);
    if (matched && profile.isStaleSlots(slots, fillPrompt)) {
      return true;
    }
  }

  return needsVersionUpgrade;
}
