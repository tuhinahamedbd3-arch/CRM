import type {
  ChineseStudyCertificateRecord,
  ChineseVisaRecord,
  ComplianceAlertStatus,
  ComplianceDocKind,
  CscaScoreReportRecord,
  CscaSubjectScoreRow,
  DocumentValidityRecord,
  EnglishProficiencyRecord,
  EnglishProficiencySubscores,
  EnglishTestType,
} from '../types/crm.ts';

function parseIsoUtcMs(iso: string): number | null {
  const m = iso.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return dt.getTime();
}

export function getTodayIsoDate(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addCalendarMonthsIso(iso: string, months: number): string {
  const ms = parseIsoUtcMs(iso);
  if (ms === null) return '';
  const dt = new Date(ms);
  const targetDay = dt.getUTCDate();
  dt.setUTCDate(1);
  dt.setUTCMonth(dt.getUTCMonth() + months);
  const lastDayOfTargetMonth = new Date(
    Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)
  ).getUTCDate();
  dt.setUTCDate(Math.min(targetDay, lastDayOfTargetMonth));
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function diffCalendarDaysIso(targetIso: string, referenceIso: string): number | null {
  const t = parseIsoUtcMs(targetIso);
  const r = parseIsoUtcMs(referenceIso);
  if (t === null || r === null) return null;
  return Math.round((t - r) / 86400000);
}

/**
 * Evaluates Medical Report & Non-Criminal Certificate dates against referenceDateIso (defaults to today).
 * Rules:
 * - If explicit expiryDate is printed, uses it directly (`printed_expiry`).
 * - If only issueDate/examDate is printed:
 *     - If issueDate > referenceDateIso, it was actually a future valid-until/expiry date (`printed_expiry`).
 *     - Otherwise uses standard 6-month (or extracted validityMonths) validity (`printed_issue_6m`).
 * - Alerts whenever remaining validity from referenceDateIso is < 3 calendar months (or already expired / missing date).
 */
export function evaluateDocumentValidity(params: {
  docKind: ComplianceDocKind;
  fileName: string;
  issueDate?: string | null;
  expiryDate?: string | null;
  validityMonths?: number | null;
  referenceDateIso?: string;
  alertMonths?: number | null;
}): DocumentValidityRecord {
  const refIso =
    params.referenceDateIso && parseIsoUtcMs(params.referenceDateIso) !== null
      ? params.referenceDateIso.trim()
      : getTodayIsoDate();
  const rawIssue = (params.issueDate || '').trim();
  const rawExpiry = (params.expiryDate || '').trim();
  const validIssue = parseIsoUtcMs(rawIssue) !== null ? rawIssue : '';
  const validExpiry = parseIsoUtcMs(rawExpiry) !== null ? rawExpiry : '';
  const months =
    typeof params.validityMonths === 'number' &&
    Number.isFinite(params.validityMonths) &&
    params.validityMonths > 0 &&
    params.validityMonths <= 36
      ? Math.round(params.validityMonths)
      : 6;
  const alertMonths =
    typeof params.alertMonths === 'number' &&
    Number.isFinite(params.alertMonths) &&
    params.alertMonths >= 1 &&
    params.alertMonths <= 24
      ? Math.round(params.alertMonths)
      : 3;

  let finalIssueDate = validIssue;
  let finalExpiryDate = validExpiry;
  let dateBasis: DocumentValidityRecord['dateBasis'] = 'missing';

  if (validExpiry) {
    dateBasis = 'printed_expiry';
  } else if (validIssue) {
    // Guard: if the printed date on the doc is already in the future relative to scan date,
    // treat it directly as the expiry / valid-until date (e.g., 2026-12-20 or 2027-01-15).
    const daysFromRefToPrinted = diffCalendarDaysIso(validIssue, refIso);
    if (daysFromRefToPrinted !== null && daysFromRefToPrinted > 0) {
      finalExpiryDate = validIssue;
      finalIssueDate = '';
      dateBasis = 'printed_expiry';
    } else {
      finalExpiryDate = addCalendarMonthsIso(validIssue, months);
      dateBasis = 'printed_issue_6m';
    }
  }

  const labelTitle =
    params.docKind === 'medical' ? 'Medical Report' : 'Non-Criminal Certificate';

  if (!finalExpiryDate) {
    return {
      docKind: params.docKind,
      fileName: params.fileName,
      issueDate: finalIssueDate,
      expiryDate: '',
      validityMonths: months,
      dateBasis: 'missing',
      scannedAt: refIso,
      daysRemaining: null,
      status: 'date_missing',
      needsUpdate: true,
      summaryText: `${labelTitle}: Date unreadable/missing — please verify and update document date.`,
    };
  }

  const daysRemaining = diffCalendarDaysIso(finalExpiryDate, refIso);
  const cutoffIso = addCalendarMonthsIso(refIso, alertMonths);
  const cutoffMs = parseIsoUtcMs(cutoffIso);
  const expMs = parseIsoUtcMs(finalExpiryDate);

  let status: ComplianceAlertStatus = 'valid';
  let needsUpdate = false;
  let summaryText = '';

  if (daysRemaining !== null && daysRemaining <= 0) {
    status = 'expired';
    needsUpdate = true;
    const overdueDays = Math.abs(daysRemaining);
    summaryText = `${labelTitle} date expired (${finalExpiryDate}${
      overdueDays > 0 ? `, ${overdueDays} day${overdueDays === 1 ? '' : 's'} ago` : ', today'
    }) — needs updated certificate.`;
  } else if (expMs !== null && cutoffMs !== null && expMs < cutoffMs) {
    status = 'expiring_soon';
    needsUpdate = true;
    summaryText = `${labelTitle} ends on ${finalExpiryDate} (${daysRemaining} day${
      daysRemaining === 1 ? '' : 's'
    } left from ${refIso}, less than ${alertMonths} month${alertMonths === 1 ? '' : 's'} remaining) — needs update.`;
  } else {
    status = 'valid';
    needsUpdate = false;
    summaryText = `${labelTitle} valid until ${finalExpiryDate} (${daysRemaining} days remaining).`;
  }

  return {
    docKind: params.docKind,
    fileName: params.fileName,
    issueDate: finalIssueDate,
    expiryDate: finalExpiryDate,
    validityMonths: months,
    dateBasis,
    scannedAt: refIso,
    daysRemaining,
    status,
    needsUpdate,
    summaryText,
  };
}

export function normalizeEnglishTestType(rawType?: string | null, rawName?: string | null): EnglishTestType {
  const combined = `${rawType || ''} ${rawName || ''}`.trim().toUpperCase();
  if (!combined) return '';
  if (combined.includes('DUOLINGO') || /\bDET\b/.test(combined)) return 'DUOLINGO';
  if (combined.includes('IELTS')) return 'IELTS';
  if (combined.includes('TOEFL')) return 'TOEFL';
  if (combined.includes('PTE') || combined.includes('PEARSON')) return 'PTE';
  if (
    combined.includes('MOI') ||
    combined.includes('MEDIUM OF INSTRUCTION') ||
    combined.includes('ENGLISH MEDIUM')
  ) {
    return 'MOI';
  }
  return 'OTHER';
}

export function normalizeEnglishProficiencyRecord(
  raw: Record<string, unknown> | null | undefined,
  fileName?: string
): EnglishProficiencyRecord | null {
  if (!raw || typeof raw !== 'object') return null;

  const sourceObj =
    raw.englishProficiency && typeof raw.englishProficiency === 'object'
      ? (raw.englishProficiency as Record<string, unknown>)
      : raw;

  const cleanStr = (v: unknown): string =>
    typeof v === 'number' && Number.isFinite(v)
      ? String(v)
      : typeof v === 'string'
      ? v.trim()
      : '';

  const testNameRaw = cleanStr(sourceObj.testName);
  const testTypeRaw = cleanStr(sourceObj.testType);
  const overallScore = cleanStr(sourceObj.overallScore);
  const testDate = cleanStr(sourceObj.testDate) || cleanStr(raw.issueDate);
  const expiryDate = cleanStr(sourceObj.expiryDate) || cleanStr(raw.expiryDate);
  const certificateNumber = cleanStr(sourceObj.certificateNumber);
  const cefrLevel = cleanStr(sourceObj.cefrLevel);
  const notes = cleanStr(sourceObj.notes);

  const rawSubs =
    sourceObj.subscores && typeof sourceObj.subscores === 'object'
      ? (sourceObj.subscores as Record<string, unknown>)
      : {};

  const subscores: EnglishProficiencySubscores = {
    listening: cleanStr(rawSubs.listening ?? sourceObj.listening),
    reading: cleanStr(rawSubs.reading ?? sourceObj.reading),
    writing: cleanStr(rawSubs.writing ?? sourceObj.writing),
    speaking: cleanStr(rawSubs.speaking ?? sourceObj.speaking),
    literacy: cleanStr(rawSubs.literacy ?? sourceObj.literacy),
    comprehension: cleanStr(rawSubs.comprehension ?? sourceObj.comprehension),
    conversation: cleanStr(rawSubs.conversation ?? sourceObj.conversation),
    production: cleanStr(rawSubs.production ?? sourceObj.production),
  };

  const hasSubscore = Object.values(subscores).some((v) => Boolean(v));
  const testType = normalizeEnglishTestType(testTypeRaw, `${testNameRaw} ${fileName || ''}`);

  if (
    !testType &&
    !testNameRaw &&
    !overallScore &&
    !hasSubscore &&
    sourceObj.detected !== true
  ) {
    return null;
  }

  const defaultTestName =
    testNameRaw ||
    (testType === 'DUOLINGO'
      ? 'Duolingo English Test'
      : testType === 'IELTS'
      ? 'IELTS'
      : testType === 'TOEFL'
      ? 'TOEFL'
      : testType === 'PTE'
      ? 'PTE Academic'
      : testType === 'MOI'
      ? 'Medium of Instruction (MOI)'
      : 'English Proficiency Certificate');

  return {
    detected: true,
    testType: testType || 'OTHER',
    testName: defaultTestName,
    overallScore,
    testDate,
    expiryDate,
    certificateNumber,
    cefrLevel,
    subscores,
    notes,
    sourceFileName: cleanStr(sourceObj.sourceFileName) || fileName || '',
  };
}

export function normalizeCscaScoreReportRecord(
  raw: Record<string, unknown> | null | undefined,
  fileName?: string
): CscaScoreReportRecord | null {
  if (!raw || typeof raw !== 'object') return null;

  const sourceObj =
    raw.cscaScoreReport && typeof raw.cscaScoreReport === 'object'
      ? (raw.cscaScoreReport as Record<string, unknown>)
      : raw;

  const cleanStr = (v: unknown): string =>
    typeof v === 'number' && Number.isFinite(v)
      ? String(v)
      : typeof v === 'string'
      ? v.trim()
      : '';

  const rawSubjects = Array.isArray(sourceObj.subjects) ? sourceObj.subjects : [];
  const subjects: CscaSubjectScoreRow[] = rawSubjects
    .map((item) => {
      if (!item || typeof item !== 'object') return null;
      const rec = item as Record<string, unknown>;
      const subject = cleanStr(rec.subject ?? rec.name ?? rec.course);
      const language = cleanStr(rec.language ?? rec.examLanguage);
      const score = cleanStr(rec.score ?? rec.mark ?? rec.grade);
      if (!subject && !language && !score) return null;
      return { subject, language, score };
    })
    .filter((row): row is CscaSubjectScoreRow => Boolean(row));

  const certificateNumber = cleanStr(sourceObj.certificateNumber).toUpperCase();
  const testDate = cleanStr(sourceObj.testDate);
  const issueDate = cleanStr(sourceObj.issueDate) || cleanStr(raw.issueDate);
  const testCenterCode = cleanStr(sourceObj.testCenterCode).toUpperCase();
  const testFormat = cleanStr(sourceObj.testFormat);
  const verificationCode = cleanStr(sourceObj.verificationCode);
  const issuingAuthority = cleanStr(sourceObj.issuingAuthority);
  const fullName = (cleanStr(sourceObj.fullName) || cleanStr(raw.personName)).toUpperCase();
  const gender = cleanStr(sourceObj.gender) || cleanStr(raw.gender);
  const dateOfBirth = cleanStr(sourceObj.dateOfBirth) || cleanStr(raw.dateOfBirth);
  const passportNumber = (
    cleanStr(sourceObj.passportNumber) || cleanStr(raw.passportNumber)
  ).toUpperCase();
  const nationality = cleanStr(sourceObj.nationality) || cleanStr(raw.nationality);
  const notes = cleanStr(sourceObj.notes);

  const hasMeaningfulData = Boolean(
    certificateNumber ||
      verificationCode ||
      testCenterCode ||
      testDate ||
      issueDate ||
      subjects.length > 0
  );

  if (!hasMeaningfulData && sourceObj.detected !== true) {
    return null;
  }

  return {
    detected: true,
    certificateNumber,
    testDate,
    issueDate,
    testCenterCode,
    testFormat,
    verificationCode,
    issuingAuthority,
    fullName,
    gender,
    dateOfBirth,
    passportNumber,
    nationality,
    subjects,
    notes,
    sourceFileName: cleanStr(sourceObj.sourceFileName) || fileName || '',
  };
}

export function normalizeChineseStudyCertificateRecord(
  raw: Record<string, unknown> | null | undefined,
  fileName?: string
): ChineseStudyCertificateRecord | null {
  if (!raw || typeof raw !== 'object') return null;

  const sourceObj =
    raw.chineseStudyCertificate && typeof raw.chineseStudyCertificate === 'object'
      ? (raw.chineseStudyCertificate as Record<string, unknown>)
      : raw;

  const cleanStr = (v: unknown): string =>
    typeof v === 'number' && Number.isFinite(v)
      ? String(v)
      : typeof v === 'string'
      ? v.trim()
      : '';

  const universityName = cleanStr(
    sourceObj.universityName ?? sourceObj.schoolName ?? sourceObj.institutionName
  ).toUpperCase();
  const major = cleanStr(sourceObj.major ?? sourceObj.subjectMajor ?? sourceObj.program).toUpperCase();
  const enrollmentDate = cleanStr(sourceObj.enrollmentDate ?? sourceObj.startDate);
  const expectedGraduationDate = cleanStr(
    sourceObj.expectedGraduationDate ?? sourceObj.graduationDate ?? sourceObj.endDate
  );
  const rawDuration = cleanStr(sourceObj.studyDuration ?? sourceObj.duration).toUpperCase();
  const studyDuration =
    rawDuration ||
    (enrollmentDate && expectedGraduationDate
      ? `${enrollmentDate} TO ${expectedGraduationDate}`
      : enrollmentDate || expectedGraduationDate || '');
  const degreeLevel = cleanStr(sourceObj.degreeLevel ?? sourceObj.educationLevel).toUpperCase();
  const studentId = cleanStr(sourceObj.studentId).toUpperCase();
  const certificateNumber = cleanStr(sourceObj.certificateNumber).toUpperCase();
  const issueDate = cleanStr(sourceObj.issueDate) || cleanStr(raw.issueDate);
  const notes = cleanStr(sourceObj.notes);

  const hasMeaningfulData = Boolean(
    universityName ||
      major ||
      studyDuration ||
      degreeLevel ||
      enrollmentDate ||
      expectedGraduationDate ||
      studentId ||
      certificateNumber ||
      issueDate ||
      notes
  );

  if (!hasMeaningfulData && sourceObj.detected !== true) {
    return null;
  }

  return {
    detected: true,
    universityName,
    major,
    studyDuration,
    degreeLevel,
    enrollmentDate,
    expectedGraduationDate,
    studentId,
    certificateNumber,
    issueDate,
    notes,
    sourceFileName: cleanStr(sourceObj.sourceFileName) || fileName || '',
  };
}

export function normalizeChineseVisaRecord(
  raw: Record<string, unknown> | null | undefined,
  fileName?: string
): ChineseVisaRecord | null {
  if (!raw || typeof raw !== 'object') return null;

  const sourceObj =
    raw.chineseVisa && typeof raw.chineseVisa === 'object'
      ? (raw.chineseVisa as Record<string, unknown>)
      : raw;

  const cleanStr = (v: unknown): string =>
    typeof v === 'number' && Number.isFinite(v)
      ? String(v)
      : typeof v === 'string'
      ? v.trim()
      : '';

  const visaType = cleanStr(sourceObj.visaType ?? sourceObj.category).toUpperCase();
  const visaNumber = cleanStr(sourceObj.visaNumber ?? sourceObj.permitNumber).toUpperCase();
  const issueDate = cleanStr(sourceObj.issueDate) || cleanStr(raw.issueDate);
  const expiryDate =
    cleanStr(sourceObj.expiryDate ?? sourceObj.validUntil) || cleanStr(raw.expiryDate);
  const entries = cleanStr(sourceObj.entries).toUpperCase();
  const durationOfStay = cleanStr(sourceObj.durationOfStay).toUpperCase();
  const issuingAuthority = cleanStr(sourceObj.issuingAuthority).toUpperCase();
  const issuingPlace = cleanStr(sourceObj.issuingPlace).toUpperCase();
  const passportNumber = (
    cleanStr(sourceObj.passportNumber) || cleanStr(raw.passportNumber)
  ).toUpperCase();
  const notes = cleanStr(sourceObj.notes);

  const hasMeaningfulData = Boolean(
    visaType ||
      visaNumber ||
      issueDate ||
      expiryDate ||
      entries ||
      durationOfStay ||
      issuingAuthority ||
      issuingPlace ||
      notes
  );

  if (!hasMeaningfulData && sourceObj.detected !== true) {
    return null;
  }

  return {
    detected: true,
    visaType,
    visaNumber,
    issueDate,
    expiryDate,
    entries,
    durationOfStay,
    issuingAuthority,
    issuingPlace,
    passportNumber,
    notes,
    sourceFileName: cleanStr(sourceObj.sourceFileName) || fileName || '',
  };
}

