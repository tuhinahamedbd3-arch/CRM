import type { OfflineFormSlot } from '../../../types/crm.ts';
import type { UniversityTemplateProfile } from './types.ts';

const INTEGRITY_NAME_RE = /承诺人姓名|full\s*name\s*\(\s*as\s*in\s*your\s*passport\s*\)/i;
const INTEGRITY_PASSPORT_RE = /身份证件类型及号码|type\s*&\s*no\.?\s*of\s*identity\s*document/i;
const INTEGRITY_INTRO_RE = /solemnly\s*understand|本人郑重承诺/i;
const SIGNATURE_LINE_RE = /签名|signature/i;

function isIntegrityNameSlot(slot: OfflineFormSlot): boolean {
  const lbl = `${slot.detectedLabel || ''} ${slot.docxLabelPrefix || ''}`;
  return INTEGRITY_NAME_RE.test(lbl) && !SIGNATURE_LINE_RE.test(lbl);
}

function isIntegrityPassportSlot(slot: OfflineFormSlot): boolean {
  const lbl = `${slot.detectedLabel || ''} ${slot.docxLabelPrefix || ''}`;
  return INTEGRITY_PASSPORT_RE.test(lbl);
}

function isIntegrityIntroSlot(slot: OfflineFormSlot): boolean {
  const lbl = `${slot.detectedLabel || ''} ${slot.docxLabelPrefix || ''}`;
  return INTEGRITY_INTRO_RE.test(lbl);
}

function baseParagraphLocator(loc?: string): string | undefined {
  if (!loc) return undefined;
  return loc.replace(/:hl:\d+$/, '');
}

export const beihangProfile: UniversityTemplateProfile = {
  id: 'beihang_university',
  name: 'Beihang University (北京航空航天大学)',
  matchesMeta: (metaText) => /\bbeihang\b|北航|北京航空航天大学|integrity\s*commitment\s*letter|诚信承诺书/i.test(metaText),
  matchesSlots: (slots) => {
    const isScholarship =
      slots.some((s) => s.docxLocator === 't:0:r:14:c:1' && /awards\s*in\s*high\s*school|高中期间/i.test(s.detectedLabel || '')) ||
      slots.some((s) => s.docxLocator === 't:0:r:12:c:3' && /gpa\s*in\s*high\s*school|高中总成绩平均分/i.test(s.detectedLabel || '')) ||
      slots.some((s) => /my\s*educational\s*journey\s*at/i.test(s.detectedLabel || ''));
    const isIntegrity =
      slots.some((s) => isIntegrityNameSlot(s)) ||
      (slots.some((s) => isIntegrityPassportSlot(s)) &&
        slots.some((s) => /^(?:p:\d+)/.test(s.docxLocator || '')));
    return isScholarship || isIntegrity;
  },
  isStaleSlots: (slots) => {
    const isScholarship =
      slots.some((s) => s.docxLocator === 't:0:r:14:c:1' || s.docxLocator === 't:0:r:12:c:3') &&
      slots.some((s) => s.docxLocator === 't:0:r:13:c:5' || /awards\s*in\s*high\s*school|gpa\s*in\s*high\s*school/i.test(s.detectedLabel || ''));
    if (isScholarship) {
      const awardsSlot = slots.find((s) => s.docxLocator === 't:0:r:14:c:1');
      if (awardsSlot && awardsSlot.mappedFieldKey === 'seniorHighSchool') return true;
      const gpaSlot = slots.find((s) => s.docxLocator === 't:0:r:12:c:3');
      if (gpaSlot && gpaSlot.mappedFieldKey === 'seniorHighSchool') return true;
      const psSlot = slots.find((s) => s.docxLocator === 't:0:r:16:c:1');
      if (psSlot && psSlot.mappedFieldKey !== 'seniorHighSchool') return true;
      const hasMajor = slots.some((s) => s.docxLocator === 't:0:r:10:c:3' && s.mappedFieldKey === 'targetMajor');
      const hasStudyStart = slots.some((s) => (s.docxLocator || '').startsWith('t:0:r:11:c:3') && s.mappedFieldKey === 'studyStartYear');
      const hasStudyEnd = slots.some((s) => (s.docxLocator || '').startsWith('t:0:r:11:c:3') && s.mappedFieldKey === 'studyEndYear');
      if (!hasMajor || !hasStudyStart || !hasStudyEnd) return true;
    }

    const isIntegrity =
      slots.some((s) => isIntegrityNameSlot(s)) ||
      slots.some((s) => isIntegrityPassportSlot(s));
    if (isIntegrity) {
      const nameSlots = slots.filter((s) => isIntegrityNameSlot(s));
      // Must have a fullName slot mapped cleanly to replace_after_label with no stale target text or :hl: index
      if (nameSlots.length === 0) return true;
      if (
        nameSlots.some(
          (ns) =>
            ns.mappedFieldKey !== 'fullName' ||
            Boolean(ns.docxTargetText) ||
            /:hl:\d+$/.test(ns.docxLocator || '') ||
            ns.docxReplaceMode !== 'replace_after_label'
        )
      ) {
        return true;
      }
      const passportSlots = slots.filter((s) => isIntegrityPassportSlot(s));
      if (
        passportSlots.some(
          (ps) =>
            ps.mappedFieldKey !== 'passportNumber' ||
            Boolean(ps.docxTargetText) ||
            /:hl:\d+$/.test(ps.docxLocator || '')
        )
      ) {
        return true;
      }
      const badIntro = slots.some((s) => isIntegrityIntroSlot(s) || (s.docxLocator === 'p:11' && s.mappedFieldKey === 'addressProvince'));
      if (badIntro) return true;
    }

    return false;
  },
  healSlot: (slot: OfflineFormSlot): OfflineFormSlot => {
    const loc = slot.docxLocator || '';
    const lbl = `${slot.detectedLabel || ''} ${slot.docxLabelPrefix || ''}`;

    // Form 1: Beihang Scholarship Application
    if (loc === 't:0:r:7:c:1' && /联系地址|address/i.test(lbl)) {
      return { ...slot, mappedFieldKey: 'address', detectedLabel: '联系地址 Address' };
    }
    if (loc === 't:0:r:10:c:3' && /major\s*applied|申请专业/i.test(lbl)) {
      return { ...slot, mappedFieldKey: 'targetMajor', detectedLabel: '申请专业 Major Applied for' };
    }
    if (loc === 't:0:r:12:c:3' && /gpa|高中总成绩/i.test(lbl)) {
      return {
        ...slot,
        mappedFieldKey: 'clearMask',
        docxReplaceMode: 'clear',
        detectedLabel: '高中总成绩平均分 GPA in High School (keep blank)',
      };
    }
    if (loc === 't:0:r:14:c:1' && /awards|获奖情况/i.test(lbl)) {
      return {
        ...slot,
        mappedFieldKey: 'clearMask',
        docxReplaceMode: 'clear',
        detectedLabel: '高中期间获奖情况 Awards in High School (keep blank)',
      };
    }
    if (loc === 't:0:r:16:c:1' && /educational\s*journey|personal\s*statement/i.test(lbl)) {
      return { ...slot, mappedFieldKey: 'seniorHighSchool' };
    }

    // Form 2: Beihang Integrity Commitment Letter (match by label across ANY p:N or p:N:hl:M)
    if (isIntegrityNameSlot(slot)) {
      return {
        ...slot,
        docxLocator: baseParagraphLocator(loc),
        docxReplaceMode: 'replace_after_label',
        docxTargetText: undefined,
        mappedFieldKey: 'fullName',
        docxLabelPrefix: slot.docxLabelPrefix?.trim() || '承诺人姓名（与护照一致）：',
        detectedLabel: '承诺人姓名（与护照一致） / Full Name (As in your passport)',
      };
    }
    if (isIntegrityPassportSlot(slot)) {
      return {
        ...slot,
        docxLocator: baseParagraphLocator(loc),
        docxReplaceMode: 'replace_after_label',
        docxTargetText: undefined,
        mappedFieldKey: 'passportNumber',
        docxLabelPrefix: slot.docxLabelPrefix?.trim() || '身份证件类型及号码：',
        detectedLabel: '身份证件类型及号码 / Type & No. of Identity Document',
      };
    }
    if (isIntegrityIntroSlot(slot)) {
      return {
        ...slot,
        mappedFieldKey: 'custom',
        docxTargetText: undefined,
        detectedLabel: 'Integrity statement intro (keep printed text)',
      };
    }

    return slot;
  },
};
