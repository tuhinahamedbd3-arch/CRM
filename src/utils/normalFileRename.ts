export type NormalDocSlotKey =
  | 'passport'
  | 'bachelor_cert'
  | 'bachelor_cert_translated'
  | 'high_school_cert'
  | 'bachelor_transcript'
  | 'bachelor_transcript_translated'
  | 'high_school_transcript'
  | 'english_proficiency'
  | 'hsk'
  | 'medical_report'
  | 'medical_report_1'
  | 'medical_report_2'
  | 'non_criminal'
  | 'bank_statement'
  | 'photo'
  | 'recommendation_letter_1'
  | 'recommendation_letter_2'
  | 'research_proposal'
  | 'work_certificate'
  | 'publication'
  | 'resume'
  | 'application_form'
  | 'cv'
  | 'award_certificate'
  | 'father_id'
  | 'mother_id'
  | 'student_id'
  | 'salary_certificate'
  | 'bank_transactions'
  | 'introduction_video'
  | 'birth_certificate'
  | 'family_record';

export type NormalSlotAssignment = NormalDocSlotKey | 'unmatched';

export interface NormalDocSlotSpec {
  key: NormalDocSlotKey;
  targetName: string;
  description: string;
}

export const NORMAL_DOC_SLOTS: NormalDocSlotSpec[] = [
  { key: 'passport', targetName: '1.Passport', description: 'Applicant passport bio-data page' },
  { key: 'bachelor_cert', targetName: '2.Bachelor Degree Certificate', description: 'Original Bachelor degree diploma / certificate' },
  { key: 'bachelor_cert_translated', targetName: '2.Bachelor Degree Translated Certificate', description: 'Translated / notarized Bachelor degree certificate' },
  { key: 'high_school_cert', targetName: '2. High School Certificate', description: 'High school graduation certificate / diploma' },
  { key: 'bachelor_transcript', targetName: '3. Bachelor Degree Transcript', description: 'Original Bachelor academic transcript / marksheet' },
  { key: 'bachelor_transcript_translated', targetName: '3.Bachelor Degree Translated Transcript', description: 'Translated / notarized Bachelor transcript' },
  { key: 'high_school_transcript', targetName: '3. High School Transcript', description: 'High school academic transcript / marksheet' },
  { key: 'english_proficiency', targetName: '4.English Proficiency Certificate', description: 'IELTS, TOEFL, Duolingo, PTE, or MOI certificate' },
  { key: 'hsk', targetName: '4.HSK', description: 'HSK Chinese proficiency certificate' },
  { key: 'medical_report', targetName: '5.Medical Report', description: 'Medical examination / physical checkup report' },
  { key: 'medical_report_1', targetName: '5.Medical Report-1', description: 'Additional medical / lab / X-ray report (1)' },
  { key: 'medical_report_2', targetName: '5.Medical Report-2', description: 'Additional medical / lab / X-ray report (2)' },
  { key: 'non_criminal', targetName: '6.Non Criminal Certificate', description: 'Police clearance / non-criminal record certificate' },
  { key: 'bank_statement', targetName: '7.Bank Statement', description: 'Bank balance statement / financial guarantee letter' },
  { key: 'photo', targetName: '8.Photo', description: 'Student portrait / ID headshot photo' },
  { key: 'recommendation_letter_1', targetName: '9.Recommendation Letter-1', description: 'First recommendation / reference letter' },
  { key: 'recommendation_letter_2', targetName: '9.Recommendation Letter-2', description: 'Second recommendation / reference letter' },
  { key: 'research_proposal', targetName: '10.Research Proposal', description: 'Research proposal, study plan, or statement of purpose' },
  { key: 'work_certificate', targetName: '11.Work Certificate', description: 'Employment, work experience, or internship certificate' },
  { key: 'publication', targetName: '12.Publication(If Any)', description: 'Published academic paper, journal article, or thesis abstract' },
  { key: 'resume', targetName: '13.Resume', description: 'One/two-page professional resume' },
  { key: 'application_form', targetName: '13.Application Form', description: 'University / scholarship admission application form' },
  { key: 'cv', targetName: '13.CV', description: 'Curriculum Vitae (academic or detailed CV)' },
  { key: 'award_certificate', targetName: '14.Award Certificate', description: 'Honor, competition, or scholarship award certificate' },
  { key: 'father_id', targetName: '15.Father’s ID', description: 'Father national ID card (NID) or passport' },
  { key: 'mother_id', targetName: '15.Mother’s ID', description: 'Mother national ID card (NID) or passport' },
  { key: 'student_id', targetName: '15.Student ID', description: 'Student national ID (NID) or university student ID card' },
  { key: 'salary_certificate', targetName: '16.Salary Certificate (If Any)', description: 'Parent or applicant salary / income certificate' },
  { key: 'bank_transactions', targetName: 'Bank Transections', description: 'Bank transaction history, transfer receipt, or ledger' },
  { key: 'introduction_video', targetName: 'Introduction Video', description: 'Self-introduction video (MP4, MOV, WEBM, MKV, AVI)' },
  { key: 'birth_certificate', targetName: '16. Birth Certificate', description: 'Official birth certificate / birth registration' },
  { key: 'family_record', targetName: '17. Family Record', description: 'Family register, household booklet, or family composition record' },
];

export const NORMAL_SLOT_MAP: Record<NormalDocSlotKey, NormalDocSlotSpec> = Object.fromEntries(
  NORMAL_DOC_SLOTS.map((slot) => [slot.key, slot])
) as Record<NormalDocSlotKey, NormalDocSlotSpec>;

export const VALID_NORMAL_SLOT_KEYS = new Set<string>(NORMAL_DOC_SLOTS.map((s) => s.key));

export interface NormalScannedFileItem {
  id: string;
  storageKey: string;
  originalFileName: string;
  mimeType: string;
  fileSizeBytes: number;
  previewUrl: string;
  normalCategory: NormalSlotAssignment;
  confidence: number;
  reason: string;
  documentLanguage: string;
  isTranslation: boolean;
  extractedFullName: string | null;
}

export function extractNormalFileExtension(fileName: string): string {
  const cleanName = (fileName || '').trim().replace(/^.*[\\/]/, '');
  const dotIdx = cleanName.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx === cleanName.length - 1) return '';
  const ext = cleanName.slice(dotIdx).toLowerCase();
  return /^\.[a-z0-9]{1,10}$/.test(ext) ? ext : '';
}

export function sanitizeNormalFolderName(raw: string): string {
  const cleaned = (raw || '')
    .trim()
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return cleaned || 'Renamed_Documents';
}

export function buildNormalZipFilename(folderName?: string): string {
  return `${sanitizeNormalFolderName(folderName || '')}.zip`;
}

export function buildNormalBaseNameForSlot(
  slotKey: NormalDocSlotKey,
  usedBaseNames: Set<string>
): string {
  if (slotKey === 'medical_report') {
    const candidates = ['5.Medical Report', '5.Medical Report-1', '5.Medical Report-2'];
    for (const c of candidates) {
      if (!usedBaseNames.has(c)) {
        usedBaseNames.add(c);
        return c;
      }
    }
    let idx = 3;
    while (usedBaseNames.has(`5.Medical Report-${idx}`)) idx += 1;
    const picked = `5.Medical Report-${idx}`;
    usedBaseNames.add(picked);
    return picked;
  }

  if (slotKey === 'recommendation_letter_1') {
    let idx = 1;
    while (usedBaseNames.has(`9.Recommendation Letter-${idx}`)) idx += 1;
    const picked = `9.Recommendation Letter-${idx}`;
    usedBaseNames.add(picked);
    return picked;
  }

  const spec = NORMAL_SLOT_MAP[slotKey];
  const base = spec ? spec.targetName : slotKey;
  if (!usedBaseNames.has(base)) {
    usedBaseNames.add(base);
    return base;
  }
  let suffix = 2;
  while (usedBaseNames.has(`${base}-${suffix}`)) suffix += 1;
  const picked = `${base}-${suffix}`;
  usedBaseNames.add(picked);
  return picked;
}

export function assignNormalRenamedFilenames<
  T extends { normalCategory: NormalSlotAssignment; originalFileName: string },
>(items: T[]): Array<T & { renamedFileName: string | null }> {
  // Reserve explicit numbered medical/recommendation slots first so automatic slots never collide
  const preReserved = new Set<string>();
  for (const item of items) {
    if (
      item.normalCategory === 'medical_report_1' ||
      item.normalCategory === 'medical_report_2' ||
      item.normalCategory === 'recommendation_letter_2'
    ) {
      const spec = NORMAL_SLOT_MAP[item.normalCategory];
      if (spec) preReserved.add(spec.targetName);
    }
  }

  const usedBaseNames = new Set<string>();
  return items.map((item) => {
    if (
      item.normalCategory === 'unmatched' ||
      !VALID_NORMAL_SLOT_KEYS.has(item.normalCategory)
    ) {
      return { ...item, renamedFileName: null };
    }

    const ext = extractNormalFileExtension(item.originalFileName);
    if (
      item.normalCategory === 'medical_report' ||
      item.normalCategory === 'recommendation_letter_1'
    ) {
      // Respect pre-reserved explicit slots during selection
      const combined = new Set([...preReserved, ...usedBaseNames]);
      const base = buildNormalBaseNameForSlot(item.normalCategory, combined);
      usedBaseNames.add(base);
      return { ...item, renamedFileName: `${base}${ext}` };
    }

    const base = buildNormalBaseNameForSlot(item.normalCategory, usedBaseNames);
    return { ...item, renamedFileName: `${base}${ext}` };
  });
}
