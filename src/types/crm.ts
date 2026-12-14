export type DocumentType =
  | 'Auto-detect'
  | 'Passport'
  | 'Application Form'
  | 'Father NID/Passport'
  | 'Mother NID/Passport'
  | 'Transcript'
  | 'Certificate'
  | 'Birth Certificate'
  | 'Bank Certificate'
  | 'Other';

export const SELECTABLE_DOCUMENT_TYPES: DocumentType[] = [
  'Auto-detect',
  'Passport',
  'Application Form',
  'Father NID/Passport',
  'Mother NID/Passport',
  'Transcript',
  'Certificate',
  'Birth Certificate',
  'Bank Certificate',
  'Other',
];

export type FieldStatus = 'OK' | 'LOW_CONFIDENCE' | 'CONFLICT' | 'ERROR';
export type FieldSourceType = 'primary' | 'fallback';
export type ParentSourceTag =
  | 'passport'
  | 'nid'
  | 'application_form'
  | 'other_document'
  | '';

export type FieldGroup = 'passport' | 'contact' | 'parents' | 'education' | 'other';

export interface FieldCandidate {
  value: string;
  confidence: number;
  source_document: string;
  source_document_type: string;
}

export interface ResolvedField {
  key: string;
  numberLabel?: string;
  label: string;
  group: FieldGroup;
  value: string | null;
  confidence: number;
  source_document: string;
  source_type: FieldSourceType;
  status: FieldStatus;
  reason?: string;
  identityCriticalFallback?: boolean;
  parentSourceTag?: ParentSourceTag;
  durationCalculatedVerify?: boolean;
  candidates?: FieldCandidate[];
  contextSnippet?: string;
  originalDateNote?: string;
}

export type ResolvedFieldsMap = Record<string, ResolvedField>;

export type ComplianceDocKind = 'medical' | 'non_criminal';
export type ComplianceAlertStatus = 'expired' | 'expiring_soon' | 'valid' | 'date_missing';

export interface DocumentValidityRecord {
  docKind: ComplianceDocKind;
  fileName: string;
  issueDate: string;
  expiryDate: string;
  validityMonths?: number | null;
  dateBasis: 'printed_expiry' | 'printed_issue_6m' | 'missing';
  scannedAt: string;
  daysRemaining: number | null;
  status: ComplianceAlertStatus;
  needsUpdate: boolean;
  summaryText: string;
}

export type EnglishTestType = 'DUOLINGO' | 'IELTS' | 'TOEFL' | 'PTE' | 'MOI' | 'OTHER' | '';

export interface EnglishProficiencySubscores {
  listening?: string;
  reading?: string;
  writing?: string;
  speaking?: string;
  literacy?: string;
  comprehension?: string;
  conversation?: string;
  production?: string;
}

export interface EnglishProficiencyRecord {
  detected: boolean;
  testType: EnglishTestType;
  testName: string;
  overallScore: string;
  testDate: string;
  expiryDate?: string;
  certificateNumber?: string;
  cefrLevel?: string;
  subscores: EnglishProficiencySubscores;
  notes?: string;
  sourceFileName?: string;
}

export interface CscaSubjectScoreRow {
  subject: string;
  language: string;
  score: string;
}

export interface CscaScoreReportRecord {
  detected: boolean;
  certificateNumber: string;
  testDate: string;
  issueDate: string;
  testCenterCode: string;
  testFormat: string;
  verificationCode: string;
  issuingAuthority: string;
  fullName: string;
  gender: string;
  dateOfBirth: string;
  passportNumber: string;
  nationality: string;
  subjects: CscaSubjectScoreRow[];
  notes?: string;
  sourceFileName?: string;
}

export type StudentInChinaStatus = 'yes' | 'no' | '';

export interface ChineseStudyCertificateRecord {
  detected: boolean;
  universityName: string;
  major: string;
  studyDuration: string;
  degreeLevel?: string;
  enrollmentDate?: string;
  expectedGraduationDate?: string;
  studentId?: string;
  certificateNumber?: string;
  issueDate?: string;
  notes?: string;
  sourceFileName?: string;
}

export interface ChineseVisaRecord {
  detected: boolean;
  visaType: string;
  visaNumber: string;
  issueDate: string;
  expiryDate: string;
  entries?: string;
  durationOfStay?: string;
  issuingAuthority?: string;
  issuingPlace?: string;
  passportNumber?: string;
  notes?: string;
  sourceFileName?: string;
}

export interface OtherDocMetadata {
  fileName: string;
  documentType: string;
  docCategory?: string;
  personName?: string;
  dateOfBirth?: string;
  accountHolder?: string;
  balance?: string;
  issueDate?: string;
  expiryDate?: string;
  validityMonths?: number | null;
  englishProficiency?: EnglishProficiencyRecord;
  cscaScoreReport?: CscaScoreReportRecord;
  chineseStudyCertificate?: ChineseStudyCertificateRecord;
  chineseVisa?: ChineseVisaRecord;
  original_date_note?: string;
  originalDateNotes?: Record<string, string>;
}

export interface UploadedScanDocRef {
  tempId: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  requestedType: DocumentType;
  detectedType: DocumentType;
  storageKey: string;
  previewUrl: string;
}

export interface CrossDocMismatchWarning {
  id: string;
  fieldKey: 'fullName' | 'dateOfBirth' | 'passportNumber';
  fieldLabel: string;
  canonicalValue: string;
  canonicalSource: string;
  conflictingValue: string;
  conflictingSource: string;
  severity: 'high' | 'medium';
  summary: string;
}

export interface ScanJobResult {
  jobId: string;
  elapsedMs: number;
  documents: UploadedScanDocRef[];
  fields: ResolvedFieldsMap;
  otherMetadata: OtherDocMetadata[];
  documentValidityAlerts?: DocumentValidityRecord[];
  crossDocWarnings?: CrossDocMismatchWarning[];
  englishProficiency?: EnglishProficiencyRecord;
  cscaScoreReport?: CscaScoreReportRecord;
  studentInChina?: StudentInChinaStatus;
  chineseStudyCertificate?: ChineseStudyCertificateRecord;
  chineseVisa?: ChineseVisaRecord;
  scholaroInfo: {
    country: string;
    level: string;
    durationYears: number | null;
    source: 'scholaro' | 'cache' | 'manual_fallback' | 'explicit_dates' | 'none';
    sourceUrl: string;
    note: string;
  };
  portfolioProfile?: PortfolioExtendedProfile;
}

export type ScanEngineRoute = 'fast_lite' | 'deep_vision' | 'batch_4' | 'dual_rescue';

export interface ScanEngineStats {
  fastLite: number;
  deepVision: number;
  batch4: number;
  dualRescue: number;
}

export interface ScanSSEEvent {
  type:
    | 'job_started'
    | 'file_progress'
    | 'pass_started'
    | 'field_found'
    | 'job_completed'
    | 'job_failed';
  jobId: string;
  timestamp: number;
  fileName?: string;
  tempId?: string;
  progress?: number;
  stage?: string;
  detectedType?: DocumentType;
  engineRoute?: ScanEngineRoute;
  engineStats?: ScanEngineStats;
  fieldKey?: string;
  fieldLabel?: string;
  fieldValue?: string;
  sourceDocument?: string;
  sourceType?: FieldSourceType;
  pass?: 'primary' | 'fallback' | 'scholaro';
  message?: string;
  result?: ScanJobResult;
  error?: string;
}

export type ApplicationStatus =
  | 'Draft'
  | 'Applied'
  | 'Submitted'
  | 'Pre admission'
  | 'Admission letter'
  | 'Admission+jw'
  | 'Offer'
  | 'Rejected';

export const APPLICATION_STATUS_OPTIONS: ApplicationStatus[] = [
  'Draft',
  'Applied',
  'Submitted',
  'Pre admission',
  'Admission letter',
  'Admission+jw',
  'Offer',
  'Rejected',
];

export interface StaffUser {
  uid: string;
  email: string;
  displayName: string;
  role: 'admin' | 'staff';
}

export interface UniversityItem {
  id: number;
  name: string;
  country: string;
  city: string;
  defaultPortalUrl: string;
  hasCredentials?: boolean;
  notes?: string;
  extraMeta?: Record<string, string>;
  additionalAccountsCount?: number;
}

export interface MajorItem {
  id: number;
  name: string;
  degreeLevel: string;
}

export interface ApplicationItem {
  id: number;
  studentId: number;
  universityId: number;
  majorId: number;
  universityName: string;
  majorName: string;
  status: ApplicationStatus;
  portalUrl: string;
  hasCredentials: boolean;
  hasOfflineForms?: boolean;
  offlineFormsCount?: number;
  appliedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StudentReadinessSummary {
  readyCount: number;
  totalCount: number;
  missingLabels: string[];
  hasExpiredAlert: boolean;
  expiringCount: number;
}

export interface StudentCardItem {
  id: number;
  passportNumber: string;
  fullName: string;
  nationality: string;
  email: string;
  phone: string;
  createdAt: string;
  primaryApplication: ApplicationItem | null;
  applicationsCount: number;
  portfolioSource?: 'existing_file' | 'portal_extension';
  hasPortalScan?: boolean;
  portalDomain?: string;
  scannedPagesCount?: number;
  scannedAt?: string | null;
  photoUrl?: string;
  photoThumbUrl?: string;
  readiness?: StudentReadinessSummary;
}

export interface TrashStudentItem {
  id: number;
  passportNumber: string;
  fullName: string;
  nationality: string;
  universityName: string;
  majorName: string;
  deletedAt: string;
  daysLeft: number;
}

export interface TrashOfflineFormItem {
  id: number;
  universityName: string;
  formTitle: string;
  fileName: string;
  fileFormat: string;
  deletedAt: string;
  daysLeft: number;
}

export interface DuplicateStudentMatch {
  id: number;
  passportNumber: string;
  fullName: string;
  dateOfBirth: string;
  nationality: string;
  universityName: string;
  majorName: string;
  createdAt: string;
  matchReason: 'passport' | 'name_dob';
}

export interface StudentDocumentRecord {
  id: number;
  studentId: number;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  documentType: string;
  storageKey: string;
  previewUrl: string;
  createdAt: string;
}

export interface AuditLogItem {
  id: number;
  actorUid: string;
  actorEmail: string;
  action: string;
  entityType: string;
  entityId: string;
  details: string;
  createdAt: string;
}

export interface UniversityDefaultCredentials {
  id: number;
  name: string;
  portalUrl: string;
  portalUsername: string;
  portalPassword: string;
  notes: string;
  extraMeta?: Record<string, string>;
  additionalAccounts: Array<{
    label: string;
    portalUrl: string;
    username: string;
    password: string;
    notes: string;
  }>;
}

export interface EducationHistoryRow {
  universityName: string;
  studyDuration: string;
  major: string;
  educationStatus: string;
  diplomaReceived?: string;
  originalDateNote?: string;
}

export interface FamilyMemberRow {
  relation: string;
  name: string;
  occupation: string;
  organization: string;
  dateOfBirth: string;
  idOrPassportNumber: string;
  phone?: string;
  email?: string;
  address?: string;
}

export interface RefereeProfile {
  name: string;
  institution: string;
  title: string;
  phone: string;
  email: string;
  address: string;
}

export interface FinancialSupportProfile {
  supporterName: string;
  relation: string;
  occupation: string;
  workUnit: string;
  phone: string;
  email: string;
  address: string;
}

export const DEFAULT_REFEREE_PROFILE: RefereeProfile = {
  name: 'MALISHAEDU',
  institution: 'MALISHAEDU',
  title: 'AGENT',
  phone: '+8618613114366',
  email: 'mmarufbd@vip.163.com',
  address: '广州市越秀区环市东路399号 广东国际大厦主楼（广州中心皇冠假日酒店）1510室',
};

export interface PortfolioExtendedProfile {
  gender: string;
  religion: string;
  maritalStatus: string;
  country: string;
  currentOccupation: string;
  drugHistory?: string;
  physicalStatus?: string;
  addressCountry: string;
  addressProvince?: string;
  addressCity: string;
  addressZip: string;
  educationHistory: EducationHistoryRow[];
  familyMembers: FamilyMemberRow[];
  workExperience?: Array<{
    duration?: string;
    company?: string;
    workEngaged?: string;
    position?: string;
    achievements?: string;
  }>;
  referee?: RefereeProfile;
  financialSupport?: FinancialSupportProfile;
  documentValidity?: DocumentValidityRecord[];
  englishProficiency?: EnglishProficiencyRecord;
  cscaScoreReport?: CscaScoreReportRecord;
  studentInChina?: StudentInChinaStatus;
  chineseStudyCertificate?: ChineseStudyCertificateRecord;
  chineseVisa?: ChineseVisaRecord;
  photoStorageKey?: string;
  crossDocWarnings?: CrossDocMismatchWarning[];
  original_date_note?: string;
  originalDateNotes?: Record<string, string>;
}

export interface StudentPortfolioDetail {
  id: number;
  passportNumber: string;
  surname: string;
  givenName: string;
  fullName: string;
  gender: string;
  religion: string;
  maritalStatus: string;
  nationality: string;
  country: string;
  currentOccupation: string;
  drugHistory?: string;
  physicalStatus?: string;
  placeOfBirth: string;
  dateOfBirth: string;
  passportIssueDate: string;
  passportExpiryDate: string;
  phone: string;
  email: string;
  address: string;
  addressCountry: string;
  addressProvince?: string;
  addressCity: string;
  addressZip: string;
  fatherName: string;
  fatherDob: string;
  fatherIdOrPassport: string;
  motherName: string;
  motherDob: string;
  motherIdOrPassport: string;
  institutionName: string;
  subjectMajor: string;
  educationLevel: string;
  educationDuration: string;
  educationHistory: EducationHistoryRow[];
  familyMembers: FamilyMemberRow[];
  referee?: RefereeProfile;
  financialSupport?: FinancialSupportProfile;
  documentValidity?: DocumentValidityRecord[];
  englishProficiency?: EnglishProficiencyRecord;
  cscaScoreReport?: CscaScoreReportRecord;
  studentInChina?: StudentInChinaStatus;
  chineseStudyCertificate?: ChineseStudyCertificateRecord;
  chineseVisa?: ChineseVisaRecord;
  photoStorageKey?: string;
  photoUrl?: string;
  resolvedFields: ResolvedFieldsMap;
  documents: StudentDocumentRecord[];
  applications: ApplicationItem[];
  auditLogs: AuditLogItem[];
  needsDocumentSync?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface DurationCacheEntry {
  id: number;
  countryKey: string;
  levelKey: string;
  durationYears: number;
  source: string;
  sourceUrl: string;
  notes: string;
  updatedAt: string;
}

export interface DashboardExpiringAlert {
  studentId: number;
  fullName: string;
  passportNumber: string;
  universityName: string;
  docLabel: string;
  expiryDate: string;
  daysRemaining: number | null;
  status: 'expired' | 'expiring_soon';
}

export interface DashboardIncompleteStudent {
  studentId: number;
  fullName: string;
  passportNumber: string;
  universityName: string;
  missingCount: number;
  missingLabels: string[];
}

export interface DashboardStatusCounts {
  Draft: number;
  Applied: number;
  Submitted: number;
  Rejected: number;
  'Pre admission': number;
  'Admission letter': number;
  'Admission+jw': number;
  Offer: number;
}

export interface DashboardExcelSummary {
  fileName: string;
  sheetName: string;
  uploadedAt: string;
  sourceUrl?: string;
  totalStudents: number;
  matchedColumn: string;
  counts: DashboardStatusCounts & { Other: number };
  unmappedStatuses: Array<{ label: string; count: number }>;
}

export interface DashboardMetrics {
  totals: {
    students: number;
    applications: number;
    offers: number;
    documents: number;
    drafts?: number;
    applied?: number;
    submitted?: number;
    rejected?: number;
    preAdmission?: number;
    admissionLetter?: number;
    admissionJw?: number;
    expiringAlertsCount?: number;
    incompleteCount?: number;
    trashStudentsCount?: number;
  };
  statusCounts?: DashboardStatusCounts;
  excelSummary?: DashboardExcelSummary | null;
  studentsPerUniversity: Array<{ university: string; count: number }>;
  applicationsByStatus: Array<{ status: string; count: number }>;
  documentsPerDay: Array<{ day: string; count: number }>;
  studentPassportSlips: Array<{ id: number; passportNumber: string }>;
  expiringAlerts?: DashboardExpiringAlert[];
  incompletePortfolios?: DashboardIncompleteStudent[];
  recentAuditLogs: AuditLogItem[];
}

export type OfflineFormFormat = 'docx' | 'pdf' | 'image';

export const OFFLINE_FORM_FIELD_OPTIONS: Array<{
  key: string;
  label: string;
  group: string;
}> = [
  { key: 'fullName', label: 'Full Name (Surname + Given Name)', group: 'Personal' },
  { key: 'surname', label: 'Surname / Family Name', group: 'Personal' },
  { key: 'givenName', label: 'Given Name / First Name', group: 'Personal' },
  { key: 'gender', label: 'Gender', group: 'Personal' },
  { key: 'religion', label: 'Religion', group: 'Personal' },
  { key: 'maritalStatus', label: 'Marital Status', group: 'Personal' },
  { key: 'dateOfBirth', label: 'Date of Birth (Full YYYY-MM-DD)', group: 'Personal' },
  { key: 'dobDmy', label: 'Date of Birth (DD-MM-YYYY)', group: 'Personal' },
  { key: 'dobYear', label: 'DOB - Year (YYYY)', group: 'Personal' },
  { key: 'dobMonth', label: 'DOB - Month (MM)', group: 'Personal' },
  { key: 'dobDay', label: 'DOB - Day (DD)', group: 'Personal' },
  { key: 'studentAge', label: 'Applicant Age (Auto-Calculated)', group: 'Personal' },
  { key: 'genderTitleCase', label: 'Gender (Male / Female)', group: 'Personal' },
  { key: 'genderCheckText', label: 'Gender Checkbox Text (Male / Female)', group: 'Personal' },
  { key: 'placeOfBirth', label: 'Place of Birth', group: 'Personal' },
  { key: 'birthCity', label: 'Place of Birth - City', group: 'Personal' },
  { key: 'birthCountry', label: 'Place of Birth - Country', group: 'Personal' },
  { key: 'nationality', label: 'Nationality', group: 'Personal' },
  { key: 'country', label: 'Country', group: 'Personal' },
  { key: 'countryTitleCase', label: 'Country (Title Case)', group: 'Personal' },
  { key: 'nativeLanguage', label: 'Native Language', group: 'Personal' },
  { key: 'currentOccupation', label: 'Current Occupation / Status', group: 'Personal' },
  { key: 'currentInstitution', label: 'Current Institution Enrolled/Employed', group: 'Personal' },
  { key: 'drugHistory', label: 'History of Drug Taking', group: 'Personal' },
  { key: 'physicalStatus', label: 'Physical Status', group: 'Personal' },
  { key: 'studentPhoto', label: 'Applicant Photo Box (Auto-Embed)', group: 'Personal' },
  { key: 'address', label: 'Detailed / Present / Permanent Address', group: 'Contact' },
  { key: 'addressCountry', label: 'Address Country', group: 'Contact' },
  { key: 'addressProvince', label: 'Address Province / State', group: 'Contact' },
  { key: 'addressCity', label: 'Address City', group: 'Contact' },
  { key: 'addressZip', label: 'Zip / Postal Code', group: 'Contact' },
  { key: 'email', label: 'Email', group: 'Contact' },
  { key: 'phone', label: 'Phone Number', group: 'Contact' },
  { key: 'passportNumber', label: 'Passport Number', group: 'Passport' },
  { key: 'passportIssueDate', label: 'Passport Issue Date', group: 'Passport' },
  { key: 'passportIssueYear', label: 'Passport Issue - Year (YYYY)', group: 'Passport' },
  { key: 'passportIssueMonth', label: 'Passport Issue - Month (MM)', group: 'Passport' },
  { key: 'passportIssueDay', label: 'Passport Issue - Day (DD)', group: 'Passport' },
  { key: 'passportExpiryDate', label: 'Passport Expiry Date', group: 'Passport' },
  { key: 'passportExpiryYear', label: 'Passport Expiry - Year (YYYY)', group: 'Passport' },
  { key: 'passportExpiryMonth', label: 'Passport Expiry - Month (MM)', group: 'Passport' },
  { key: 'passportExpiryDay', label: 'Passport Expiry - Day (DD)', group: 'Passport' },
  { key: 'targetUniversity', label: 'Applying University Name', group: 'Application' },
  { key: 'targetMajor', label: 'Applying Major of Study', group: 'Application' },
  { key: 'studyStartYear', label: 'Proposed Study From - Year (YYYY)', group: 'Application' },
  { key: 'studyStartMonth', label: 'Proposed Study From - Month (MM)', group: 'Application' },
  { key: 'studyStartDay', label: 'Proposed Study From - Day (DD)', group: 'Application' },
  { key: 'studyEndYear', label: 'Proposed Study To - Year (YYYY)', group: 'Application' },
  { key: 'studyEndMonth', label: 'Proposed Study To - Month (MM)', group: 'Application' },
  { key: 'studyEndDay', label: 'Proposed Study To - Day (DD)', group: 'Application' },
  { key: 'studyStartMmYyyy', label: 'Proposed Study From (MM-YYYY)', group: 'Application' },
  { key: 'studyEndMmYyyy', label: 'Proposed Study To (MM-YYYY)', group: 'Application' },
  { key: 'seniorHighSchool', label: 'Senior High / University Name', group: 'Education' },
  { key: 'seniorHighDuration', label: 'Senior High Study Duration', group: 'Education' },
  { key: 'seniorHighStartYear', label: 'Senior High Start - Year (YYYY)', group: 'Education' },
  { key: 'seniorHighStartMonth', label: 'Senior High Start - Month (MM)', group: 'Education' },
  { key: 'seniorHighEndYear', label: 'Senior High End - Year (YYYY)', group: 'Education' },
  { key: 'seniorHighEndMonth', label: 'Senior High End - Month (MM)', group: 'Education' },
  { key: 'seniorHighMajor', label: 'Senior High Major', group: 'Education' },
  { key: 'seniorHighStatus', label: 'Senior High Education Status', group: 'Education' },
  { key: 'seniorHighDiploma', label: 'Latest Diploma Received', group: 'Education' },
  { key: 'englishCheckText', label: 'English Proficiency Checkbox (TOEFL / IELTS / Other / None)', group: 'Education' },
  { key: 'englishScore', label: 'English Proficiency Score', group: 'Education' },
  { key: 'juniorHighSchool', label: 'Junior High School Name', group: 'Education' },
  { key: 'juniorHighDuration', label: 'Junior High Study Duration', group: 'Education' },
  { key: 'juniorHighMajor', label: 'Junior High Major', group: 'Education' },
  { key: 'juniorHighStatus', label: 'Junior High Education Status', group: 'Education' },
  { key: 'educationAchievement', label: 'Academic Achievements / Awards', group: 'Education' },
  { key: 'workExp1Duration', label: 'Work Experience 1 - Duration', group: 'Work Experience' },
  { key: 'workExp1Company', label: 'Work Experience 1 - Company/Institution', group: 'Work Experience' },
  { key: 'workExp1Work', label: 'Work Experience 1 - Work Engaged', group: 'Work Experience' },
  { key: 'workExp1Position', label: 'Work Experience 1 - Position', group: 'Work Experience' },
  { key: 'workExp1Achievements', label: 'Work Experience 1 - Achievements', group: 'Work Experience' },
  { key: 'workExp2Duration', label: 'Work Experience 2 - Duration', group: 'Work Experience' },
  { key: 'workExp2Company', label: 'Work Experience 2 - Company/Institution', group: 'Work Experience' },
  { key: 'workExp2Work', label: 'Work Experience 2 - Work Engaged', group: 'Work Experience' },
  { key: 'workExp2Position', label: 'Work Experience 2 - Position', group: 'Work Experience' },
  { key: 'workExp2Achievements', label: 'Work Experience 2 - Achievements', group: 'Work Experience' },
  { key: 'chineseStudyCity', label: 'Studied Chinese - City', group: 'Language' },
  { key: 'chineseStudyCountry', label: 'Studied Chinese - Country', group: 'Language' },
  { key: 'chineseStudyDuration', label: 'Studied Chinese - Duration', group: 'Language' },
  { key: 'refereeName', label: 'Referee Name / Organization', group: 'Referees' },
  { key: 'refereeNationality', label: 'Referee Nationality', group: 'Referees' },
  { key: 'refereeInstitution', label: 'Referee Institution', group: 'Referees' },
  { key: 'refereeTitle', label: 'Referee Title / Relation', group: 'Referees' },
  { key: 'refereePhone', label: 'Referee Tel / Phone', group: 'Referees' },
  { key: 'refereeEmail', label: 'Referee Email', group: 'Referees' },
  { key: 'refereeContactCombined', label: 'Referee Tel & Email Combined', group: 'Referees' },
  { key: 'refereeAddress', label: 'Referee Address', group: 'Referees' },
  { key: 'financialSupporterName', label: 'Financial Supporter Name', group: 'Financial Support' },
  { key: 'financialSupporterRelation', label: 'Financial Supporter Relation', group: 'Financial Support' },
  { key: 'financialSupporterOccupation', label: 'Financial Supporter Occupation', group: 'Financial Support' },
  { key: 'financialSupporterWorkUnit', label: 'Financial Supporter Work Unit / Employer', group: 'Financial Support' },
  { key: 'financialSupporterPhone', label: 'Financial Supporter Tel / Phone', group: 'Financial Support' },
  { key: 'financialSupporterEmail', label: 'Financial Supporter Email', group: 'Financial Support' },
  { key: 'financialSupporterAddress', label: 'Financial Supporter Address', group: 'Financial Support' },
  { key: 'sponsorRelation', label: 'Sponsor / Guardian Relation (FATHER)', group: 'Family' },
  { key: 'fatherName', label: "Father / Sponsor's Name", group: 'Family' },
  { key: 'fatherGender', label: "Father / Sponsor's Gender (MALE / FEMALE)", group: 'Family' },
  { key: 'fatherAge', label: "Father's Age (Auto-Calculated)", group: 'Family' },
  { key: 'fatherNationality', label: "Father's Nationality", group: 'Family' },
  { key: 'fatherOccupation', label: "Father's Occupation / Job", group: 'Family' },
  { key: 'fatherOrganization', label: "Father's Organization / Company", group: 'Family' },
  { key: 'fatherDob', label: "Father's Date of Birth (YYYY-MM-DD)", group: 'Family' },
  { key: 'fatherDobYear', label: "Father's DOB - Year (YYYY)", group: 'Family' },
  { key: 'fatherDobMonth', label: "Father's DOB - Month (MM)", group: 'Family' },
  { key: 'fatherDobDay', label: "Father's DOB - Day (DD)", group: 'Family' },
  { key: 'fatherIdOrPassport', label: "Father's ID / Passport No.", group: 'Family' },
  { key: 'fatherPhone', label: "Father's Contact Phone", group: 'Family' },
  { key: 'fatherEmail', label: "Father's Email / WeChat", group: 'Family' },
  { key: 'fatherContactCombined', label: "Father's Tel & Email Combined", group: 'Family' },
  { key: 'fatherAddress', label: "Father's Address", group: 'Family' },
  { key: 'motherRelation', label: 'Mother Relation (MOTHER)', group: 'Family' },
  { key: 'motherName', label: "Mother's Name", group: 'Family' },
  { key: 'motherAge', label: "Mother's Age (Auto-Calculated)", group: 'Family' },
  { key: 'motherNationality', label: "Mother's Nationality", group: 'Family' },
  { key: 'motherOccupation', label: "Mother's Occupation / Job", group: 'Family' },
  { key: 'motherOrganization', label: "Mother's Organization", group: 'Family' },
  { key: 'motherDob', label: "Mother's Date of Birth", group: 'Family' },
  { key: 'motherIdOrPassport', label: "Mother's ID / Passport No.", group: 'Family' },
  { key: 'motherPhone', label: "Mother's Contact Phone", group: 'Family' },
  { key: 'motherEmail', label: "Mother's Email / WeChat", group: 'Family' },
  { key: 'motherContactCombined', label: "Mother's Tel & Email Combined", group: 'Family' },
  { key: 'motherAddress', label: "Mother's Address", group: 'Family' },
  { key: 'spouseName', label: "Spouse's Name", group: 'Family' },
  { key: 'spouseAge', label: "Spouse's Age", group: 'Family' },
  { key: 'spouseOrganization', label: "Spouse's Organization", group: 'Family' },
  { key: 'spouseOccupation', label: "Spouse's Occupation", group: 'Family' },
  { key: 'spouseContactCombined', label: "Spouse's Tel & Email", group: 'Family' },
  { key: 'sisterName', label: "Sister's Name", group: 'Family' },
  { key: 'sisterAge', label: "Sister's Age", group: 'Family' },
  { key: 'sisterOrganization', label: "Sister's Organization", group: 'Family' },
  { key: 'sisterOccupation', label: "Sister's Occupation", group: 'Family' },
  { key: 'sisterContactCombined', label: "Sister's Tel & Email", group: 'Family' },
  { key: 'brotherName', label: "Brother's Name", group: 'Family' },
  { key: 'brotherAge', label: "Brother's Age", group: 'Family' },
  { key: 'brotherOrganization', label: "Brother's Organization", group: 'Family' },
  { key: 'brotherOccupation', label: "Brother's Occupation", group: 'Family' },
  { key: 'brotherContactCombined', label: "Brother's Tel & Email", group: 'Family' },
  { key: 'sponsorGenderCheckText', label: 'Guardian / Sponsor Gender Checkbox (Male / Female)', group: 'Checkboxes' },
  { key: 'maritalCheckText', label: 'Marital Status Checkbox (Single / Married)', group: 'Checkboxes' },
  { key: 'checkboxMale', label: 'Checkbox: Male', group: 'Checkboxes' },
  { key: 'checkboxFemale', label: 'Checkbox: Female', group: 'Checkboxes' },
  { key: 'checkboxSponsorMale', label: 'Checkbox: Sponsor / Guardian Male', group: 'Checkboxes' },
  { key: 'checkboxSponsorFemale', label: 'Checkbox: Sponsor / Guardian Female', group: 'Checkboxes' },
  { key: 'checkboxSingle', label: 'Checkbox: Single', group: 'Checkboxes' },
  { key: 'checkboxMarried', label: 'Checkbox: Married', group: 'Checkboxes' },
  { key: 'checkboxBachelor', label: 'Checkbox: Bachelor / Undergraduate', group: 'Checkboxes' },
  { key: 'checkboxMaster', label: "Checkbox: Master's Degree", group: 'Checkboxes' },
  { key: 'checkboxPhd', label: "Checkbox: PhD / Doctor's Degree", group: 'Checkboxes' },
  { key: 'todayDate', label: "Today's Date (YYYY-MM-DD)", group: 'Other' },
  { key: 'todayDmy', label: "Today's Date (DD/MM/YYYY)", group: 'Other' },
  { key: 'todayYmdSlash', label: "Today's Date (YYYY/MM/DD)", group: 'Other' },
  { key: 'todayYmdSpacedUnits', label: "Today's Date (YYYY /Y  MM /M  DD/D)", group: 'Other' },
  { key: 'todayYear', label: "Today's Date - Year (YYYY)", group: 'Other' },
  { key: 'todayMonth', label: "Today's Date - Month (MM)", group: 'Other' },
  { key: 'todayDay', label: "Today's Date - Day (DD)", group: 'Other' },
  { key: 'clearMask', label: 'Clear / White-Mask Old Wrapped Text', group: 'Other' },
  { key: 'custom', label: 'AI Smart / Custom Composition', group: 'Other' },
];

export interface OfflineFormSlot {
  id: string;
  page: number; // 1-indexed
  xPct: number; // 0-100 for pdf/image
  yPct: number; // 0-100 for pdf/image
  wPct: number; // 0-100 for pdf/image
  hPct: number; // 0-100 for pdf/image
  docxLocator?: string; // e.g. 't:0:r:2:c:1', 't:0:r:2:c:1:p:0', or 'p:14'
  docxTargetText?: string; // Exact existing sample/old text inside the slot to erase & replace in place
  docxLabelPrefix?: string; // Static printed label prefix inside the same cell/paragraph to preserve
  docxLabelOccurrence?: number; // 1-based occurrence of docxLabelPrefix within the target paragraph
  docxReplaceMode?: 'auto' | 'replace_after_label' | 'replace_sample' | 'checkbox' | 'photo' | 'clear';
  detectedLabel: string; // Printed title/label detected before/above this box
  mappedFieldKey: string; // One of OFFLINE_FORM_FIELD_OPTIONS keys
  formatHint?: string;
  confidence?: number;
  highlightSource?: 'user' | 'word_highlight' | 'ai_detected';
}

export interface DocxCellPreview {
  locator: string;
  text: string;
  hasWordHighlight: boolean;
  hasBlankPattern: boolean;
  isLikelyBlank: boolean;
  contextHint: string;
  colSpan?: number;
}

export interface DocxFormBlock {
  kind: 'paragraph' | 'table';
  locator?: string;
  text?: string;
  hasWordHighlight?: boolean;
  hasBlankPattern?: boolean;
  rows?: DocxCellPreview[][];
}

export interface OfflineFormTemplate {
  id: number;
  universityId: number | null;
  universityName: string;
  majorName?: string;
  formTitle: string;
  fillPrompt?: string;
  fileName: string;
  mimeType: string;
  fileFormat: OfflineFormFormat;
  storageKey: string;
  fileUrl: string;
  pageCount: number;
  slots: OfflineFormSlot[];
  docxBlocks?: DocxFormBlock[];
  createdByUid: string;
  createdAt: string;
  updatedAt: string;
}

export const PERMANENT_OFFLINE_AUTOFILL_RULES = [
  {
    id: 'split_dates',
    title: 'Split Date Parts (Year / Month / Day)',
    summary:
      'Parses Date of Birth, Valid Until / Passport Expiry, and Study Duration into separate Year, Month, and Day slots.',
  },
  {
    id: 'father_emergency',
    title: 'Father for Emergency & Sponsor',
    summary:
      'Maps Emergency Contact & Sponsor details from Father (Name, FATHER, Tel, Email/WeChat) and keeps MALISHAEDU only for Referees.',
  },
  {
    id: 'degree_mailing_lang',
    title: 'Degree, Mailing Address & Language',
    summary:
      'Populates Highest Academic Degree (HIGH SCHOOL), Mailing Address (falls back to Permanent Address), and Native Language; skips Sect/Footers.',
  },
  {
    id: 'photo_in_front',
    title: 'White-Bg Photo & In-Front Placement',
    summary:
      'Removes any non-white portrait background to pure white and fits the student photo cleanly inside the photo box (In Front of Text) without shifting borders.',
  },
  {
    id: 'untouched_checkboxes',
    title: 'Checkboxes Left Untouched',
    summary:
      'Keeps all form checkboxes (☐) untouched for manual checking unless explicitly instructed in a form prompt.',
  },
  {
    id: 'exact_styling',
    title: 'Centered Blanks & Original Word Styling',
    summary:
      'Centers values on underlined blanks & table cells while preserving existing font families, sizes, borders, and layout.',
  },
] as const;

export interface OfflineRuleConfigItem {
  id: string;
  title: string;
  summary: string;
  enabled: boolean;
  customPromptRule?: string;
  isBuiltIn?: boolean;
}

export type HeroAnimationTheme = 'neon_globe' | 'flag_balls' | 'blood_drop' | 'china_admission';

export type ScanAnimationMode = 'agent_pipeline' | 'shredder' | 'both';

export const DEFAULT_HERO_FLAG_COUNTRIES = [
  'BD',
  'CN',
  'YE',
  'ET',
  'PK',
  'NG',
  'ID',
  'MA',
  'IN',
  'RU',
  'MY',
  'TH',
  'GN',
  'EG',
];

export interface CrmControlConfig {
  agencyName: string;
  agencySubtitle: string;
  heroTheme: HeroAnimationTheme;
  scanAnimationMode: ScanAnimationMode;
  heroFlagCountries: string[];
  referee: RefereeProfile;
  aiEngine: {
    provider: 'gemini' | 'openai';
    primaryModel: string;
    fallbackModel: string;
    maxConcurrency: number;
    fastLiteClassification: boolean;
    hybridMultiEngine: boolean;
    autoPhotoWhiteBg: boolean;
    keepPhotoOnlyAfterSave: boolean;
  };
  compliance: {
    medicalAlertMonths: number;
    nonCriminalAlertMonths: number;
    defaultMedicalValidityMonths: number;
    defaultNonCriminalValidityMonths: number;
  };
  offlineFormRules: OfflineRuleConfigItem[];
}

export const DEFAULT_CRM_CONTROL_CONFIG: CrmControlConfig = {
  agencyName: 'Student Application CRM',
  agencySubtitle: 'Admissions Intelligence',
  heroTheme: 'neon_globe',
  scanAnimationMode: 'agent_pipeline',
  heroFlagCountries: [...DEFAULT_HERO_FLAG_COUNTRIES],
  referee: { ...DEFAULT_REFEREE_PROFILE },
  aiEngine: {
    provider: 'gemini',
    primaryModel: 'gemini-3.5-flash-lite',
    fallbackModel: 'gemini-4-hydrogen',
    maxConcurrency: 20,
    fastLiteClassification: true,
    hybridMultiEngine: true,
    autoPhotoWhiteBg: true,
    keepPhotoOnlyAfterSave: true,
  },
  compliance: {
    medicalAlertMonths: 3,
    nonCriminalAlertMonths: 3,
    defaultMedicalValidityMonths: 6,
    defaultNonCriminalValidityMonths: 6,
  },
  offlineFormRules: PERMANENT_OFFLINE_AUTOFILL_RULES.map((r) => ({
    id: r.id,
    title: r.title,
    summary: r.summary,
    enabled: true,
    isBuiltIn: true,
  })),
};

export interface ControlPanelStaffUser {
  id: number;
  uid: string;
  email: string;
  displayName: string;
  role: 'admin' | 'staff';
  createdAt: string;
}

export interface ControlPanelSummary {
  counts: {
    students: number;
    universities: number;
    majors: number;
    offlineForms: number;
    durations: number;
    staffUsers: number;
    auditLogs: number;
    universitiesWithCredentials: number;
  };
  runtime: {
    dbConnected: boolean;
    encryptionReady: boolean;
    geminiConfigured: boolean;
    openaiConfigured: boolean;
    activeProvider: string;
    activeModel: string;
  };
}



