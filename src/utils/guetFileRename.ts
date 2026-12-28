export type GuetDocSlotKey =
  | 'application_form'
  | 'passport'
  | 'photo'
  | 'hs_cert_original'
  | 'hs_cert_english'
  | 'hs_transcript_original'
  | 'hs_transcript_english'
  | 'english_proficiency'
  | 'medical_checkup'
  | 'non_criminal'
  | 'recommend_letter'
  | 'study_plan'
  | 'csca_report';

export type GuetSlotAssignment = GuetDocSlotKey | 'unmatched';

export interface GuetDocSlotSpec {
  index: number;
  key: GuetDocSlotKey;
  englishLabel: string;
  chineseLabel: string;
  samplePattern: string;
  description: string;
}

export const GUET_DOC_SLOTS: GuetDocSlotSpec[] = [
  {
    index: 1,
    key: 'application_form',
    englishLabel: 'Application Form',
    chineseLabel: '入学申请书',
    samplePattern: '{PASSPORT}-入学申请书',
    description: 'University / GUET admission application form',
  },
  {
    index: 2,
    key: 'passport',
    englishLabel: 'Passport',
    chineseLabel: '护照',
    samplePattern: '{PASSPORT}-护照',
    description: 'Student passport bio-data page',
  },
  {
    index: 3,
    key: 'photo',
    englishLabel: 'Photo',
    chineseLabel: '',
    samplePattern: '{PASSPORT}',
    description: 'Student portrait / ID headshot (named by passport number only)',
  },
  {
    index: 4,
    key: 'hs_cert_original',
    englishLabel: 'High School Certificate (Original)',
    chineseLabel: '毕业证',
    samplePattern: '{PASSPORT}-毕业证',
    description: 'Original high school graduation diploma / certificate',
  },
  {
    index: 5,
    key: 'hs_cert_english',
    englishLabel: 'High School Certificate (English)',
    chineseLabel: '毕业证翻译件',
    samplePattern: '{PASSPORT}-毕业证翻译件',
    description: 'English / notarized translation of high school certificate',
  },
  {
    index: 6,
    key: 'hs_transcript_original',
    englishLabel: 'High School Transcript (Original)',
    chineseLabel: '成绩单',
    samplePattern: '{PASSPORT}-成绩单',
    description: 'Original high school academic transcript / marksheet',
  },
  {
    index: 7,
    key: 'hs_transcript_english',
    englishLabel: 'High School Transcript (English)',
    chineseLabel: '成绩单翻译件',
    samplePattern: '{PASSPORT}-成绩单翻译件',
    description: 'English / notarized translation of high school transcript',
  },
  {
    index: 8,
    key: 'english_proficiency',
    englishLabel: 'English Proficiency',
    chineseLabel: '语言能力证明',
    samplePattern: '{PASSPORT}-语言能力证明',
    description: 'IELTS, TOEFL, Duolingo, PTE, MOI, or language certificate',
  },
  {
    index: 9,
    key: 'medical_checkup',
    englishLabel: 'Medical Check Up',
    chineseLabel: '体检表',
    samplePattern: '{PASSPORT}-体检表',
    description: 'Foreigner Physical Examination Form / medical report',
  },
  {
    index: 10,
    key: 'non_criminal',
    englishLabel: 'Non-Criminal Record',
    chineseLabel: '无犯罪证明',
    samplePattern: '{PASSPORT}-无犯罪证明',
    description: 'Police clearance / non-criminal record certificate',
  },
  {
    index: 11,
    key: 'recommend_letter',
    englishLabel: 'Recommendation Letter',
    chineseLabel: '推荐信',
    samplePattern: '{PASSPORT}-推荐信',
    description: 'Teacher, school, or advisor recommendation letter',
  },
  {
    index: 12,
    key: 'study_plan',
    englishLabel: 'Study Plan',
    chineseLabel: '学习计划',
    samplePattern: '{PASSPORT}-学习计划',
    description: 'Study plan, personal statement, or research proposal',
  },
  {
    index: 13,
    key: 'csca_report',
    englishLabel: 'CSCA Report / Statement',
    chineseLabel: 'CSCA成绩单',
    samplePattern: '{PASSPORT}-CSCA成绩单',
    description: 'CSCA Score Report / CSCA Statement (CSCA成绩单)',
  },
];

export const GUET_SLOT_MAP: Record<GuetDocSlotKey, GuetDocSlotSpec> = Object.fromEntries(
  GUET_DOC_SLOTS.map((slot) => [slot.key, slot])
) as Record<GuetDocSlotKey, GuetDocSlotSpec>;

export const VALID_GUET_SLOT_KEYS = new Set<string>(GUET_DOC_SLOTS.map((s) => s.key));

export interface GuetScannedFileItem {
  id: string;
  storageKey: string;
  originalFileName: string;
  mimeType: string;
  fileSizeBytes: number;
  previewUrl: string;
  guetCategory: GuetSlotAssignment;
  confidence: number;
  reason: string;
  documentLanguage: string;
  isTranslation: boolean;
  extractedPassportNumber: string | null;
  extractedFullName: string | null;
  extractedMajor: string | null;
}

export function sanitizePassportForFilename(raw: string): string {
  return (raw || '')
    .trim()
    .toUpperCase()
    .replace(/[\\/:*?"<>|\s]+/g, '')
    .slice(0, 40);
}

export function sanitizeSegmentForFilename(raw: string): string {
  return (raw || '')
    .trim()
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

export function extractFileExtension(fileName: string): string {
  const cleanName = (fileName || '').trim().replace(/^.*[\\/]/, '');
  const dotIdx = cleanName.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx === cleanName.length - 1) return '';
  const ext = cleanName.slice(dotIdx).toLowerCase();
  return /^\.[a-z0-9]{1,10}$/.test(ext) ? ext : '';
}

export function buildGuetRenamedFilename(params: {
  passportNumber: string;
  slotKey: GuetSlotAssignment;
  originalFileName: string;
  duplicateIndex?: number;
  fallbackPassportPlaceholder?: string;
}): string | null {
  if (params.slotKey === 'unmatched') return null;
  const spec = GUET_SLOT_MAP[params.slotKey];
  if (!spec) return null;

  const cleanPassport =
    sanitizePassportForFilename(params.passportNumber) ||
    params.fallbackPassportPlaceholder ||
    '';
  if (!cleanPassport) return null;

  const ext = extractFileExtension(params.originalFileName);
  const dupSuffix =
    params.duplicateIndex && params.duplicateIndex > 1 ? `-${params.duplicateIndex}` : '';

  if (spec.key === 'photo' || !spec.chineseLabel) {
    return `${cleanPassport}${dupSuffix}${ext}`;
  }

  return `${cleanPassport}-${spec.chineseLabel}${dupSuffix}${ext}`;
}

export function buildGuetZipFilename(params: {
  passportNumber: string;
  studentName?: string;
  majorName?: string;
}): string {
  const passport = sanitizePassportForFilename(params.passportNumber) || 'PASSPORT';
  const name = sanitizeSegmentForFilename(params.studentName || '').toUpperCase();
  const major = sanitizeSegmentForFilename(params.majorName || '').toUpperCase();
  const parts = [passport, name, major].filter(Boolean);
  return `${parts.join('-')}.zip`;
}

export function assignGuetRenamedFilenames<
  T extends { guetCategory: GuetSlotAssignment; originalFileName: string },
>(
  items: T[],
  passportNumber: string,
  fallbackPassportPlaceholder = ''
): Array<T & { renamedFileName: string | null }> {
  const counts = new Map<GuetDocSlotKey, number>();
  return items.map((item) => {
    if (item.guetCategory === 'unmatched' || !VALID_GUET_SLOT_KEYS.has(item.guetCategory)) {
      return { ...item, renamedFileName: null };
    }
    const nextCount = (counts.get(item.guetCategory) || 0) + 1;
    counts.set(item.guetCategory, nextCount);
    const renamedFileName = buildGuetRenamedFilename({
      passportNumber,
      slotKey: item.guetCategory,
      originalFileName: item.originalFileName,
      duplicateIndex: nextCount,
      fallbackPassportPlaceholder,
    });
    return { ...item, renamedFileName };
  });
}

export function toUtf8ContentDisposition(filename: string): string {
  const asciiFallback =
    filename
      .replace(/[^\x20-\x7E]+/g, '_')
      .replace(/["\\;]/g, '_')
      .replace(/_+/g, '_')
      .trim() || 'guet-documents.zip';
  const encoded = encodeURIComponent(filename);
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

export function parseDownloadFilenameFromContentDisposition(
  headerValue: string | null | undefined,
  fallback: string
): string {
  if (!headerValue) return fallback;
  const starMatch = headerValue.match(/filename\*\s*=\s*(?:UTF-8''|utf-8'')([^;\n]+)/i);
  if (starMatch && starMatch[1]) {
    try {
      const decoded = decodeURIComponent(starMatch[1].trim().replace(/^"|"$/g, ''));
      if (decoded) return decoded;
    } catch {
      // fall through to standard filename parameter
    }
  }
  const plainMatch =
    headerValue.match(/filename\s*=\s*"([^"]+)"/i) ||
    headerValue.match(/filename\s*=\s*([^;\n]+)/i);
  if (plainMatch && plainMatch[1]) {
    const cleaned = plainMatch[1].trim().replace(/^"|"$/g, '');
    if (cleaned) return cleaned;
  }
  return fallback;
}

