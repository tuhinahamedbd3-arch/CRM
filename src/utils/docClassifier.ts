import type { DocumentType } from '../types/crm.ts';

/**
 * Identifies document category directly from its filename (ignoring leading numbers/punctuation
 * like "1.Passport.jpg", "2.HSC Certificate.pdf", "6.Non criminal certificate.pdf").
 * Returns null if the filename is completely generic (e.g., "scan1.pdf", "IMG_001.jpg").
 */
export function extractEmailFromTextFilename(fileName: string): string | null {
  const trimmed = fileName.trim();
  if (!trimmed.toLowerCase().endsWith('.txt')) return null;
  const base = trimmed.replace(/^.*[\\/]/, '').slice(0, -4).trim();
  if (!base) return null;
  const match = base.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  return match ? match[0].toLowerCase() : null;
}

export function classifyDocumentFromFilename(fileName: string): DocumentType | null {
  if (extractEmailFromTextFilename(fileName)) {
    return 'Other';
  }

  const base = fileName
    .replace(/\.[^.]+$/, '') // remove extension
    .toLowerCase()
    .replace(/^[\d.\s_-]+/, ' ') // ignore leading numbering like "1." "6."
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!base) {
    return fileName.trim().toLowerCase().endsWith('.txt') ? 'Other' : null;
  }

  // 1. Check specific non-academic certificates/reports BEFORE generic "certificate"
  if (
    base.includes('non criminal') ||
    base.includes('noncriminal') ||
    base.includes('no criminal') ||
    base.includes('police') ||
    base.includes('criminal') ||
    base.includes('medical') ||
    base.includes('physical exam') ||
    base.includes('health check') ||
    base.includes('english proficiency') ||
    base.includes('proficiency') ||
    base.includes('duolingo') ||
    base.includes('ielts') ||
    base.includes('toefl') ||
    base.includes('pte') ||
    base.includes('medium of instruction') ||
    /\bmoi\b/.test(base) ||
    base.includes('csca') ||
    base.includes('score report') ||
    base.includes('study certificate') ||
    base.includes('enrollment certificate') ||
    base.includes('certificate of study') ||
    base.includes('certificate of enrollment') ||
    base.includes('chinese study') ||
    base.includes('在读证明') ||
    base.includes('在读') ||
    base.includes('visa') ||
    base.includes('residence permit') ||
    base.includes('居留许可') ||
    base.includes('签证') ||
    base.includes('receipt') ||
    base.includes('rmb') ||
    base.includes('payment') ||
    base.includes('invoice') ||
    base.includes('voucher') ||
    base.includes('study plan') ||
    base.includes('recommendation') ||
    base.includes('cv') ||
    base.includes('resume') ||
    base.includes('photo') ||
    /\bpic\b/.test(base) ||
    base.includes('portrait') ||
    base.includes('headshot') ||
    base.includes('signature')
  ) {
    return 'Other';
  }

  if (base.includes('birth')) {
    return 'Birth Certificate';
  }

  if (
    base.includes('bank') ||
    base.includes('statement') ||
    base.includes('solvency') ||
    base.includes('financial')
  ) {
    return 'Bank Certificate';
  }

  // 2. Parent NIDs / Passports before student Passport
  const hasFather = base.includes('father') || base.includes('dad') || base.includes('baba');
  const hasMother = base.includes('mother') || base.includes('mom') || base.includes('maa');

  // If filename says "Father's or Mother's ID", inspect document content via AI
  if (hasFather && hasMother) {
    return null;
  }

  if (hasFather) {
    return 'Father NID/Passport';
  }

  if (hasMother) {
    return 'Mother NID/Passport';
  }

  // 3. Student Passport
  if (base.includes('passport') || /\bpp\b/.test(base)) {
    return 'Passport';
  }

  // 4. Application Form
  if (
    base.includes('application') ||
    base.includes('admission form') ||
    base.includes('app form') ||
    /\bform\b/.test(base)
  ) {
    return 'Application Form';
  }

  // 5. Academic Transcripts
  if (
    base.includes('transcript') ||
    base.includes('marksheet') ||
    base.includes('mark sheet') ||
    base.includes('grade sheet') ||
    base.includes('grade report') ||
    base.includes('statement of results') ||
    base.includes('mark list') ||
    base.includes('academic record')
  ) {
    return 'Transcript';
  }

  // 6. Academic Certificates (HSC, SSC, Senior High, Junior High, A/O Level, Honours, Bachelor, Master, Diploma, Degree)
  if (
    base.includes('hsc') ||
    base.includes('ssc') ||
    base.includes('senior high') ||
    base.includes('junior high') ||
    base.includes('high school') ||
    base.includes('a level') ||
    base.includes('as level') ||
    base.includes('o level') ||
    base.includes('igcse') ||
    base.includes('gcse') ||
    /\bgce\b/.test(base) ||
    base.includes('bachelor') ||
    base.includes('honours') ||
    base.includes('honors') ||
    base.includes('honour') ||
    base.includes('undergraduate') ||
    base.includes('postgraduate') ||
    /\bbsc\b/.test(base) ||
    /\bbeng\b/.test(base) ||
    /\bbba\b/.test(base) ||
    base.includes('master') ||
    /\bmsc\b/.test(base) ||
    /\bmba\b/.test(base) ||
    /\bmphil\b/.test(base) ||
    base.includes('diploma') ||
    base.includes('degree') ||
    base.includes('graduation') ||
    base.includes('provisional') ||
    base.includes('testimonial') ||
    base.includes('leaving') ||
    base.includes('certificate') ||
    base.includes('cert')
  ) {
    return 'Certificate';
  }

  if (fileName.trim().toLowerCase().endsWith('.txt')) {
    return 'Other';
  }

  return null;
}

function normalizeFilenameBase(fileName: string): string {
  return fileName
    .replace(/\.[^.]+$/, '')
    .toLowerCase()
    .replace(/^[\d.\s_-]+/, ' ')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Returns true if the filename identifies a student CV / Resume document
 * (which should always be scanned for personal, address, education, and family details).
 */
export function isResumeOrCvFilename(fileName: string): boolean {
  const base = normalizeFilenameBase(fileName);
  if (!base) return false;
  return (
    /\bcv\b/.test(base) ||
    base.includes('resume') ||
    base.includes('curriculum vitae') ||
    base.includes('biodata') ||
    base.includes('bio data')
  );
}

export function isMedicalFilename(fileName: string): boolean {
  const base = normalizeFilenameBase(fileName);
  if (!base) return false;
  return (
    base.includes('medical') ||
    base.includes('physical exam') ||
    base.includes('physical examination') ||
    base.includes('foreigner physical') ||
    base.includes('health check')
  );
}

export function isNonCriminalFilename(fileName: string): boolean {
  const base = normalizeFilenameBase(fileName);
  if (!base) return false;
  return (
    base.includes('non criminal') ||
    base.includes('noncriminal') ||
    base.includes('no criminal') ||
    base.includes('police clearance') ||
    base.includes('police certificate') ||
    base.includes('criminal') ||
    base.includes('police')
  );
}

export function isEnglishProficiencyFilename(fileName: string): boolean {
  const base = normalizeFilenameBase(fileName);
  if (!base) return false;
  return (
    base.includes('english proficiency') ||
    base.includes('proficiency') ||
    base.includes('duolingo') ||
    base.includes('ielts') ||
    base.includes('toefl') ||
    base.includes('pte') ||
    base.includes('medium of instruction') ||
    /\bmoi\b/.test(base)
  );
}

export function isCscaScoreFilename(fileName: string): boolean {
  const base = normalizeFilenameBase(fileName);
  if (!base) return false;
  return base.includes('csca');
}

export function isChineseStudyCertificateFilename(fileName: string): boolean {
  const base = normalizeFilenameBase(fileName);
  if (!base) return false;
  return (
    base.includes('study certificate') ||
    base.includes('enrollment certificate') ||
    base.includes('certificate of study') ||
    base.includes('certificate of enrollment') ||
    base.includes('chinese study') ||
    base.includes('china study') ||
    base.includes('schooling certificate') ||
    base.includes('在读证明') ||
    base.includes('在读')
  );
}

export function isChineseVisaFilename(fileName: string): boolean {
  const base = normalizeFilenameBase(fileName);
  if (!base) return false;
  return (
    base.includes('visa') ||
    base.includes('residence permit') ||
    base.includes('x1') ||
    base.includes('x2') ||
    base.includes('居留许可') ||
    base.includes('签证')
  );
}

const NON_PHOTO_DOC_KEYWORDS =
  /(passport|cert|transcript|nid|father|mother|form|cv|resume|medical|physical\s*exam|criminal|police|english|proficiency|duolingo|ielts|toefl|pte|\bmoi\b|csca|score\s*report|visa|residence\s*permit|在读|签证|居留|bank|statement|birth|receipt|invoice|application|study\s*plan|recommendation|signature)/i;

export function isStudentPhotoFilename(fileName: string): boolean {
  const base = fileName.replace(/\.[^.]+$/, '').toLowerCase();
  if (!base) return false;
  if (NON_PHOTO_DOC_KEYWORDS.test(base)) return false;
  return (
    /(photo|pic|portrait|headshot|avatar|selfie|id[\s_-]*photo|profile)/i.test(base) ||
    /^\s*8(?:[\.\s_-]|$)/.test(base)
  );
}

export function pickBestStudentPhotoDoc<
  T extends {
    fileName: string;
    mimeType: string;
    documentType?: string;
    storageKey: string;
  },
>(docs: T[], preferredStorageKey?: string): T | null {
  if (!Array.isArray(docs) || docs.length === 0) return null;
  if (preferredStorageKey === '__NONE__') return null;

  if (preferredStorageKey) {
    const preferred = docs.find((d) => d.storageKey === preferredStorageKey);
    if (preferred && preferred.mimeType.startsWith('image/')) {
      return preferred;
    }
  }

  const explicitPhoto = docs.find(
    (d) => d.documentType === 'Student Photo' && d.mimeType.startsWith('image/')
  );
  if (explicitPhoto) return explicitPhoto;

  const namedPhoto = docs.find(
    (d) => d.mimeType.startsWith('image/') && isStudentPhotoFilename(d.fileName)
  );
  if (namedPhoto) return namedPhoto;

  return (
    docs.find(
      (d) =>
        d.mimeType.startsWith('image/') &&
        !NON_PHOTO_DOC_KEYWORDS.test(d.fileName)
    ) || null
  );
}

export function formatScanCopyText(params: {
  valuesByKey: Record<string, string | null | undefined>;
  juniorHighDuration?: string | null;
}): string {
  const getVal = (key: string) => {
    const raw = params.valuesByKey[key];
    return raw && raw.trim() ? raw.trim() : 'ERROR / MISSING';
  };
  const normalizeDurationLine = (dur: string) =>
    dur.trim().replace(/\s+TO\s+/gi, ' to ');

  const passportAndContact = [
    getVal('passportNumber'),
    getVal('surname'),
    getVal('givenName'),
    getVal('nationality'),
    getVal('placeOfBirth'),
    getVal('dateOfBirth'),
    getVal('passportIssueDate'),
    getVal('passportExpiryDate'),
    getVal('phone'),
    getVal('email'),
    getVal('address'),
  ];

  const parents = [getVal('fatherName'), getVal('motherName')];

  const rawMajor = (params.valuesByKey.subjectMajor || '').trim();
  const seniorDur = getVal('duration');
  const education = [
    getVal('institutionName'),
    rawMajor,
    seniorDur === 'ERROR / MISSING' ? seniorDur : normalizeDurationLine(seniorDur),
  ];

  const juniorDur = (params.juniorHighDuration || '').trim();
  if (juniorDur) {
    education.push(normalizeDurationLine(juniorDur));
  }

  return [passportAndContact.join('\n'), parents.join('\n'), education.join('\n')].join('\n\n');
}
