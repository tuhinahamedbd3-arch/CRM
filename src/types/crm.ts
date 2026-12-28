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
  nativeLanguage?: string;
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
  nativeLanguage?: string;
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
  { key: 'phoneAndEmail', label: 'Phone Number & Email (combined)', group: 'Contact' },
  { key: 'addressAndPhone', label: 'Address & Phone Number (combined)', group: 'Contact' },
  { key: 'addressAmpSeparator', label: 'Address & Phone Separator (&)', group: 'Contact' },
  { key: 'phoneCountryCode', label: 'Phone Country Code (e.g. +86, +880)', group: 'Contact' },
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
  { key: 'seniorHighCountry', label: 'Senior High School Country', group: 'Education' },
  { key: 'seniorHighDiploma', label: 'Latest Diploma Received', group: 'Education' },
  { key: 'finalDegreeDate', label: 'Final Degree Graduation Date (YYYY-MM-DD)', group: 'Education' },
  { key: 'englishCheckText', label: 'English Proficiency Checkbox (TOEFL / IELTS / Other / None)', group: 'Education' },
  { key: 'englishScore', label: 'English Proficiency Score', group: 'Education' },
  { key: 'englishLevel', label: 'English Proficiency Level / Summary', group: 'Education' },
  { key: 'juniorHighSchool', label: 'Junior High School Name', group: 'Education' },
  { key: 'juniorHighDuration', label: 'Junior High Study Duration', group: 'Education' },
  { key: 'juniorHighMajor', label: 'Junior High Major', group: 'Education' },
  { key: 'juniorHighStatus', label: 'Junior High Education Status', group: 'Education' },
  { key: 'juniorHighCountry', label: 'Junior High School Country', group: 'Education' },
  { key: 'eduAsc1Duration', label: 'Education Row 1 (Ascending) - From/To Duration', group: 'Education' },
  { key: 'eduAsc1Institution', label: 'Education Row 1 (Ascending) - Institution', group: 'Education' },
  { key: 'eduAsc1Diploma', label: 'Education Row 1 (Ascending) - Diploma/Grade', group: 'Education' },
  { key: 'eduAsc2Duration', label: 'Education Row 2 (Ascending) - From/To Duration', group: 'Education' },
  { key: 'eduAsc2Institution', label: 'Education Row 2 (Ascending) - Institution', group: 'Education' },
  { key: 'eduAsc2Diploma', label: 'Education Row 2 (Ascending) - Diploma/Grade', group: 'Education' },
  { key: 'eduAsc3Duration', label: 'Education Row 3 (Ascending) - From/To Duration', group: 'Education' },
  { key: 'eduAsc3Institution', label: 'Education Row 3 (Ascending) - Institution', group: 'Education' },
  { key: 'eduAsc3Diploma', label: 'Education Row 3 (Ascending) - Diploma/Grade', group: 'Education' },
  { key: 'educationAchievement', label: 'Academic Achievements / Awards', group: 'Education' },
  { key: 'resume1Duration', label: 'Resume Timeline 1 - Time of Learning / Working', group: 'Resume / Timeline' },
  { key: 'resume1Institution', label: 'Resume Timeline 1 - School / Company Name', group: 'Resume / Timeline' },
  { key: 'resume2Duration', label: 'Resume Timeline 2 - Time of Learning / Working', group: 'Resume / Timeline' },
  { key: 'resume2Institution', label: 'Resume Timeline 2 - School / Company Name', group: 'Resume / Timeline' },
  { key: 'resume3Duration', label: 'Resume Timeline 3 - Time of Learning / Working', group: 'Resume / Timeline' },
  { key: 'resume3Institution', label: 'Resume Timeline 3 - School / Company Name', group: 'Resume / Timeline' },
  { key: 'resume4Duration', label: 'Resume Timeline 4 - Time of Learning / Working', group: 'Resume / Timeline' },
  { key: 'resume4Institution', label: 'Resume Timeline 4 - School / Company Name', group: 'Resume / Timeline' },
  { key: 'resume5Duration', label: 'Resume Timeline 5 - Time of Learning / Working', group: 'Resume / Timeline' },
  { key: 'resume5Institution', label: 'Resume Timeline 5 - School / Company Name', group: 'Resume / Timeline' },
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
  { key: 'fatherAddressPhone', label: "Father's Address & Phone Combined", group: 'Family' },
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
  { key: 'motherAddressPhone', label: "Mother's Address & Phone Combined", group: 'Family' },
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
  parserVersion?: number;
}

export interface DeepAnalyzedSlotItem {
  slot: OfflineFormSlot;
  include: boolean;
  banglishHeader: string;
  banglishNote: string;
  formatLabel: string;
  isProtectedIdentity: boolean;
  highlightBadge: 'yellow_highlight' | 'sample_replace' | 'photo' | 'blank' | 'ai_detected';
}

export interface SuggestedUniversityRuleDraft {
  id: string;
  title: string;
  summary: string;
  customPromptRule?: string;
  reasonBanglish: string;
  selected: boolean;
}

export interface OfflineFormDeepAnalysisResult {
  formId: number;
  formTitle: string;
  universityName: string;
  fileFormat: string;
  analysisMode: 'ai' | 'local_fallback';
  aiNotice?: string;
  summaryBanglish: string;
  totalHighlightedCount: number;
  items: DeepAnalyzedSlotItem[];
  matchedGlobalRuleIds: string[];
  suggestedRules: SuggestedUniversityRuleDraft[];
  existingUniversityRulesCount: number;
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
    title: 'Date alada bosano o shudhu number-e underline (Year / Month / Day)',
    summary:
      'Date of Birth, Passport Expiry, ar Study Duration Year/Month/Day alada ghor-e bosbe. 2007年/Y 01月/M 30日/D erokom date-e shudhu number (2007, 01, 30) er niche underline hobe — 年/Y, 月/M, 日/D word-er niche underline hobena.',
  },
  {
    id: 'father_emergency',
    title: 'Emergency Contact & Sponsor = Baba (Father)',
    summary:
      'Emergency Contact ar Sponsor-er jaigay student-er Babar nam, FATHER, phone, email/WeChat bosbe. MALISHAEDU sudhu Referee box-ei thakbe.',
  },
  {
    id: 'degree_mailing_lang',
    title: 'Degree, Mailing Address o Native Language',
    summary:
      'Highest Degree (HIGH SCHOOL), Mailing Address (na thakle Permanent Address), ar Native Language bosabe; Sect ba Footer skip korbe.',
  },
  {
    id: 'photo_in_front',
    title: 'White-Background Photo o Box-e Clean Bosano',
    summary:
      'Student-er chobir background sada kore photo box-er vitore clean vabe (In Front of Text) bosabe, border norbe na.',
  },
  {
    id: 'untouched_checkboxes',
    title: 'Checkbox nijer iccha moto chere dewa',
    summary:
      'Kono form-e alada rule na thakle sadharon checkbox (☐) gula manually tick korar jonno khali rakhbe.',
  },
  {
    id: 'exact_styling',
    title: 'Sob form-e eki Font Size (10.5pt), Center Alignment o Recommender Rule',
    summary:
      'Table-er vitore filled sob text ek e size (10.5pt) thakbe—kono line choto (8.5pt) ba boro hobena. Underline blank center-e bosbe, ar Recommender table-e prothom row-e MALISHAEDU thakle nicher row sobsomoy khali thakbe.',
  },
  {
    id: 'identity_safety_lock',
    title: 'Student Passport Name o Number Safety Lock',
    summary:
      'Commitment/Declaration form-e AI ba browser autofill kokhono student-er Full Name, Passport Number, DOB ba Nationality overwrite korte parbe na.',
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

export interface UniversityOfflineRuleItem {
  id: string;
  universityName: string;
  title: string;
  summary: string;
  enabled: boolean;
  customPromptRule?: string;
  isBuiltIn?: boolean;
  promotedGlobalRuleId?: string;
}

export const DEFAULT_UNIVERSITY_OFFLINE_RULES: UniversityOfflineRuleItem[] = [
  // Beihang University
  {
    id: 'bh_checkbox_10pt',
    universityName: 'BEIHANG UNIVERSITY',
    title: 'Checkbox size sobsomoy 10pt',
    summary: 'Scholarship form-e Gender, Marital Status ebong English Proficiency checkbox gular font size sobsomoy 10pt hobe.',
    enabled: true,
    isBuiltIn: true,
  },
  {
    id: 'bh_school_applied',
    universityName: 'BEIHANG UNIVERSITY',
    title: 'School Applied for = BEIHANG UNIVERSITY',
    summary: 'School Applied for box-e sobsomoy center-e "BEIHANG UNIVERSITY" bosbe (letter stretch hobe na).',
    enabled: true,
    isBuiltIn: true,
  },
  {
    id: 'bh_major_duration',
    universityName: 'BEIHANG UNIVERSITY',
    title: 'Major o Study Duration bosano',
    summary: 'Major Applied for-e student-er subject ar Study Duration-e start/end Year o Month bosbe.',
    enabled: true,
    isBuiltIn: true,
  },
  {
    id: 'bh_gpa_awards_blank',
    universityName: 'BEIHANG UNIVERSITY',
    title: 'GPA o Awards in High School blank thakbe',
    summary: 'Scholarship form-e GPA in High School ar Awards in High School ghor 2ta sobsomoy khali thakbe; school-er nam okhane jabe na.',
    enabled: true,
    isBuiltIn: true,
  },
  {
    id: 'bh_integrity_name_pp',
    universityName: 'BEIHANG UNIVERSITY',
    title: 'Integrity Letter: Student-er asol Passport Name o Number',
    summary: 'Integrity Commitment Letter-e "承诺人姓名" line-e student-er exact passport name ar "身份证件类型及号码"-e passport number bosbe; yellow/gray highlight muche jabe. "I solemnly understand" line touched hobe na.',
    enabled: true,
    isBuiltIn: true,
  },
  // JUFE
  {
    id: 'jufe_header_keep',
    universityName: 'JIANGXI UNIVERSITY OF FINANCE AND ECONOMICS(JUFE)',
    title: 'Header printed text thakbe (onno form-e clash korbe na)',
    summary: 'JUFE form-er uporer University/Program header text change hobe na. Ei rule sudhu JUFE form-ei kaj korbe.',
    enabled: true,
    isBuiltIn: true,
  },
  {
    id: 'jufe_basic_edu_fields',
    universityName: 'JIANGXI UNIVERSITY OF FINANCE AND ECONOMICS(JUFE)',
    title: 'Basic Info, Address/Phone o 2ta School line',
    summary: 'Full Name, Nationality, Passport, DOB, Place of Birth, Gender, Major, Native Language, Email, Address & Phone, Senior High/Junior High row 1-2 ebong Signature Date exact cell-e bosbe.',
    enabled: true,
    isBuiltIn: true,
  },
  // Youjiang
  {
    id: 'yj_perm_address',
    universityName: 'YOUJIANG MEDICAL UNIVERSITY FOR NATIONALITIES',
    title: 'Permanent / JW202 Address = Student-er info',
    summary: 'Permanent address/Address for receiving JW202 block-e ekhon student-er nijer City, Province, Country, Postal Code, Address, Phone ar Email bosbe.',
    enabled: true,
    isBuiltIn: true,
  },
  {
    id: 'yj_current_same_yes',
    universityName: 'YOUJIANG MEDICAL UNIVERSITY FOR NATIONALITIES',
    title: 'Current Address same = Sob somoy YES tick',
    summary: '"Does your Current Address correspond with permanent mailing address?" line-e sobsomoy YES tick hobe ebong "If inconsistent" ghor khali thakbe.',
    enabled: true,
    isBuiltIn: true,
  },
  // Sichuan University of Arts and Science
  {
    id: 'sas_edu_4_lines',
    universityName: 'SICHUAN UNIVERSITY OF ARTS AND SCIENCE',
    title: 'Item 11 Education Background: 4ta alada underline line',
    summary: 'School name, Years attended (start to end), Field of study, ar Certificate obtained (SENIOR HIGH / JUNIOR HIGH) prottekta nijer niche underline diye alada kore 2ta school bosbe.',
    enabled: true,
    isBuiltIn: true,
  },
  {
    id: 'sas_mail_guarantor',
    universityName: 'SICHUAN UNIVERSITY OF ARTS AND SCIENCE',
    title: 'Item 9 Mailing+Phone ebong Item 15 header safe',
    summary: 'Item 9-e mailing address + phone ek sathe bosbe, ar Item 15 guarantor header text kono data diye overwrite hobe na.',
    enabled: true,
    isBuiltIn: true,
  },
  // HZNU
  {
    id: 'hznu_guarantor_name',
    universityName: 'HANGZHOU NORMAL UNIVERSITY',
    title: 'Guarantor Surname-e Babar pura nam, Given blank',
    summary: 'HZNU Statement-e Guarantor Surname ghor-e Babar full name bosbe, Given name blank thakbe, ar passport ghor-e Babar ID/Passport number bosbe.',
    enabled: true,
    isBuiltIn: true,
  },
  // Guangdong Technology College
  {
    id: 'gdtc_fields_guard',
    universityName: 'GUANGDONG TECHNOLOGY COLLEGE',
    title: 'Guarantor in China-e Referee nam jabe na',
    summary: 'Native Language, Marital Status, Highest Education, Occupation thik moto bosbe ebong Guarantor in China section-e MALISHAEDU referee data overwrite hobe na.',
    enabled: true,
    isBuiltIn: true,
  },
  // Tongren University
  {
    id: 'tongren_guardian_sponsor',
    universityName: 'TONGREN UNIVERSITY',
    title: 'Guardian o Sponsor Letter = Baba, Date = Ajker tarikh',
    summary: 'Sponsor date-e ajker tarikh bosbe. Guardian Letter-e "My name is" o passport ghor-e Babar nam/passport bosbe, ar Student ghor-e student-er nam/passport.',
    enabled: true,
    isBuiltIn: true,
  },
  // GUET
  {
    id: 'guet_yellow_only',
    universityName: 'GUILIN UNIVERSITY OF ELECTRONIC TECHNOLOGY(GUET)',
    title: 'Sudhu Yellow highlight ar Photo box fill hobe',
    summary: 'GUET form-e red warning text, email note, unhighlighted checkbox ba empty table touch kora hobe na — sudhu yellow-highlighted field ar photo box fill hobe.',
    enabled: true,
    isBuiltIn: true,
  },
  // NCWU
  {
    id: 'ncwu_dob_religion',
    universityName: 'NORTH CHINA UNIVERSITY OF WATER RESOURCES AND ELECTRIC POWER',
    title: 'DOB, Religion o Country Code fix',
    summary: 'Date of Birth-e Place of Birth jabe na, Religion o Nationality duplicate hobe na, ebong phone country code alada ghor-e thik moto bosbe.',
    enabled: true,
    isBuiltIn: true,
  },
  // HDU
  {
    id: 'hdu_today_date',
    universityName: 'HANGZHOU DIANZI UNIVERSITY (HDU)',
    title: 'Application Date = Ajker tarikh',
    summary: 'HDU application form-e Date slot missing thakle auto detect kore ajker tarikh bosabe.',
    enabled: true,
    isBuiltIn: true,
  },
  // Shandong University of Technology
  {
    id: 'sdut_resume_photo',
    universityName: 'SHANDONG UNIVERSITY OF TECHNOLOGY',
    title: 'Resume timeline ar Photo box fix',
    summary: 'Resume-e school/company timeline thik moto bosbe ebong student photo box thik position-e set hobe.',
    enabled: true,
    isBuiltIn: true,
  },
  // LNPU
  {
    id: 'lnpu_guardian_student',
    universityName: 'LIAONING PETROCHEMICAL UNIVERSITY',
    title: 'Parent section = Baba, Student section = Student',
    summary: 'Guardian letter-e parent info = Baba, student info = Student, study period start/end date alada ghor-e ar date = ajker tarikh bosbe.',
    enabled: true,
    isBuiltIn: true,
  },
  // Xingtai University
  {
    id: 'xingtai_checked_program_only',
    universityName: 'XINGTAI UNIVERSITY',
    title: 'Shudhu tick kora program-ei Major o Duration bosbe',
    summary:
      'Student Category-te je program-e tick (☑) dewa ache (jemon Bachelor’s Degree) shudhu shekhanei Major o Study Duration bosbe; baki Non-degree / Pre-undergraduate row khali thakbe.',
    enabled: true,
    isBuiltIn: true,
  },
  {
    id: 'xingtai_education_columns',
    universityName: 'XINGTAI UNIVERSITY',
    title: 'Education table: Dates TO | School Name | Certificate',
    summary:
      'Dates of Attendance-e Start TO End (jemon 2018-10-01 TO 2022-06-30), School Name-e school-er nam, ar Certificate-e JUNIOR HIGH / SENIOR HIGH bosbe.',
    enabled: true,
    isBuiltIn: true,
  },
];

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
  heroBloodDripEnabled: boolean;
  heroClickRippleEnabled: boolean;
  heroHighlightScrollEnabled: boolean;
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
  universityOfflineRules: UniversityOfflineRuleItem[];
  excludedGlobalRulesByUniversity: Record<string, string[]>;
  enableOfflineSignaturePad: boolean;
  offlineFormRatings: Record<string, number>;
}

export const DEFAULT_CRM_CONTROL_CONFIG: CrmControlConfig = {
  agencyName: 'Student Application CRM',
  agencySubtitle: 'Admissions Intelligence',
  heroTheme: 'neon_globe',
  heroBloodDripEnabled: false,
  heroClickRippleEnabled: true,
  heroHighlightScrollEnabled: true,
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
  universityOfflineRules: DEFAULT_UNIVERSITY_OFFLINE_RULES.map((r) => ({ ...r })),
  excludedGlobalRulesByUniversity: {},
  enableOfflineSignaturePad: false,
  offlineFormRatings: {},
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

export type PortfolioTimeframe = 'daily' | 'weekly' | 'monthly' | 'yearly';

export interface PastedWorkReport {
  id: string;
  date: string; // YYYY-MM-DD
  rawText: string;
  onlineApply: number;
  submitted: number;
  offlineForm: number;
  resubmitted: number;
  totalFile: number;
  createdByEmail?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PortfolioWorkPayload {
  period: PortfolioTimeframe;
  selectedDate: string;
  rangeStart: string;
  rangeEnd: string;
  rangeLabel: string;
  counts: {
    onlineApply: number;
    submitted: number;
    offlineForm: number;
    resubmitted: number;
    totalFile: number;
    reportCount: number;
  };
  reports: PastedWorkReport[];
}




