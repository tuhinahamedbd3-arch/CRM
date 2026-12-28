import type { OfflineFormSlot } from '../../../types/crm.ts';
import type { UniversityTemplateProfile } from './types.ts';

const JUFE_SLOT_MAP: Record<
  string,
  { mappedFieldKey: string; detectedLabel: string; docxReplaceMode?: OfflineFormSlot['docxReplaceMode']; clearTargetText?: boolean }
> = {
  'p:3': {
    mappedFieldKey: 'custom',
    detectedLabel: 'University / Type of program header (keep printed text)',
    docxReplaceMode: 'auto',
    clearTargetText: true,
  },
  't:0:r:1:c:1:p:1': {
    mappedFieldKey: 'fullName',
    detectedLabel: 'Full Name (In English)',
    docxReplaceMode: 'auto',
  },
  't:0:r:2:c:0:p:1': {
    mappedFieldKey: 'nationality',
    detectedLabel: 'Nationality (国籍)',
    docxReplaceMode: 'auto',
  },
  't:0:r:2:c:1:p:1': {
    mappedFieldKey: 'passportNumber',
    detectedLabel: 'Passport No. (护照号码)',
    docxReplaceMode: 'auto',
  },
  't:0:r:3:c:0:p:1': {
    mappedFieldKey: 'dateOfBirth',
    detectedLabel: 'Date of Birth (出生日期)',
    docxReplaceMode: 'auto',
  },
  't:0:r:3:c:1:p:1': {
    mappedFieldKey: 'placeOfBirth',
    detectedLabel: 'Place of Birth (出生地点)',
    docxReplaceMode: 'auto',
  },
  't:0:r:4:c:0:p:1': {
    mappedFieldKey: 'gender',
    detectedLabel: 'Sex / Gender (性别)',
    docxReplaceMode: 'auto',
  },
  't:0:r:4:c:1:p:1': {
    mappedFieldKey: 'targetMajor',
    detectedLabel: 'Major (专业)',
    docxReplaceMode: 'auto',
  },
  't:0:r:4:c:2:p:1': {
    mappedFieldKey: 'nativeLanguage',
    detectedLabel: 'Languages Spoken / Native Language (会何种语言)',
    docxReplaceMode: 'auto',
  },
  't:0:r:4:c:3:p:1': {
    mappedFieldKey: 'currentOccupation',
    detectedLabel: 'Profession (职业)',
    docxReplaceMode: 'auto',
  },
  't:0:r:5:c:0:p:1': {
    mappedFieldKey: 'seniorHighStatus',
    detectedLabel: 'Last Degree (最后学历)',
    docxReplaceMode: 'auto',
  },
  't:0:r:5:c:1:p:1': {
    mappedFieldKey: 'email',
    detectedLabel: 'Contact Information (Email)',
    docxReplaceMode: 'auto',
  },
  't:0:r:6:c:1:p:0': {
    mappedFieldKey: 'address',
    detectedLabel: 'Address in homeland (Full Address)',
    docxReplaceMode: 'auto',
  },
  't:0:r:6:c:1:p:1': {
    mappedFieldKey: 'addressAmpSeparator',
    detectedLabel: 'Address & Phone Separator (&)',
    docxReplaceMode: 'auto',
  },
  't:0:r:6:c:1:p:2': {
    mappedFieldKey: 'phone',
    detectedLabel: 'Home Phone Number',
    docxReplaceMode: 'auto',
  },
  't:0:r:7:c:1': {
    mappedFieldKey: 'phoneAndEmail',
    detectedLabel: 'Cell phone Number & E-mail',
    docxReplaceMode: 'auto',
  },
  't:0:r:10:c:0': {
    mappedFieldKey: 'seniorHighDuration',
    detectedLabel: 'Education Row 1 - Year and Month (Senior High)',
    docxReplaceMode: 'auto',
  },
  't:0:r:10:c:1': {
    mappedFieldKey: 'seniorHighSchool',
    detectedLabel: 'Education Row 1 - School name (Senior High)',
    docxReplaceMode: 'auto',
  },
  't:0:r:10:c:2': {
    mappedFieldKey: 'seniorHighCountry',
    detectedLabel: 'Education Row 1 - Country (Senior High)',
    docxReplaceMode: 'auto',
  },
  't:0:r:11:c:0': {
    mappedFieldKey: 'juniorHighDuration',
    detectedLabel: 'Education Row 2 - Year and Month (Junior High)',
    docxReplaceMode: 'auto',
  },
  't:0:r:11:c:1': {
    mappedFieldKey: 'juniorHighSchool',
    detectedLabel: 'Education Row 2 - School name (Junior High)',
    docxReplaceMode: 'auto',
  },
  't:0:r:11:c:2': {
    mappedFieldKey: 'juniorHighCountry',
    detectedLabel: 'Education Row 2 - Country (Junior High)',
    docxReplaceMode: 'auto',
  },
  't:0:r:22:c:2:p:1': {
    mappedFieldKey: 'todayDate',
    detectedLabel: 'Date of signature',
    docxReplaceMode: 'auto',
  },
};

export const jufeProfile: UniversityTemplateProfile = {
  id: 'jufe_resume',
  name: 'Jiangxi University of Finance and Economics (JUFE / 江西财经大学)',
  matchesMeta: (metaText) =>
    /\bjufe\b|jiangxi\s*university\s*of\s*finance\s*(?:&|and)\s*economics|江西财经大学/i.test(
      metaText
    ),
  matchesSlots: (slots) =>
    slots.some((s) => s.docxLocator === 't:0:r:4:c:2:p:1' && /languages\s*spoken/i.test(s.detectedLabel || '')) &&
    slots.some((s) => s.docxLocator === 't:0:r:6:c:1:p:0' && /address\s*in\s*homeland/i.test(s.detectedLabel || '')),
  isStaleSlots: (slots) => {
    for (const [loc, expected] of Object.entries(JUFE_SLOT_MAP)) {
      const slot = slots.find((s) => s.docxLocator === loc);
      if (slot && slot.mappedFieldKey !== expected.mappedFieldKey) {
        return true;
      }
    }
    return false;
  },
  healSlot: (slot: OfflineFormSlot): OfflineFormSlot => {
    const loc = slot.docxLocator || '';
    const lbl = `${slot.detectedLabel || ''} ${slot.docxLabelPrefix || ''}`;
    // Safety guard: never overwrite student passport name or identity document lines
    if (/(?:承诺人姓名|身份证件类型及号码|full\s*name\s*\(\s*as\s*in\s*your\s*passport\s*\)|type\s*&\s*no\.?\s*of\s*identity)/i.test(lbl)) {
      return slot;
    }
    const fix = JUFE_SLOT_MAP[loc];
    if (!fix) return slot;
    return {
      ...slot,
      mappedFieldKey: fix.mappedFieldKey,
      detectedLabel: fix.detectedLabel,
      docxReplaceMode: fix.docxReplaceMode || slot.docxReplaceMode,
      ...(fix.clearTargetText ? { docxTargetText: undefined } : {}),
    };
  },
};
