import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import { and, asc, desc, eq, gt, ilike, inArray, isNotNull, isNull, lt } from 'drizzle-orm';
import express from 'express';
import rateLimit from 'express-rate-limit';
import JSZip from 'jszip';
import multer from 'multer';
import { PDFDocument } from 'pdf-lib';
import { z } from 'zod';
import { db } from './src/db/index.ts';
import {
  applications,
  auditLogs,
  crmSettings,
  educationDurationCache,
  majors,
  scanJobs,
  storedFiles,
  studentDocuments,
  students,
  universities,
  universityOfflineForms,
  users,
} from './src/db/schema.ts';
import { adminAuth } from './src/lib/firebase-admin.ts';
import { getOrCreateUser } from './src/db/users.ts';
import {
  requireAdmin,
  requireAuth,
  requireAuthOrExtension,
} from './src/middleware/auth.ts';
import {
  decryptSecret,
  encryptSecret,
  signExtensionToken,
  signPortfolioSyncKey,
  verifyExtensionToken,
  verifyPortfolioSyncKey,
} from './src/server/crypto.ts';
import {
  extractInlineCredentialsFromText,
  normalizeUniversityMergeKey,
  parseUniversityExcelBuffer,
  sanitizePortalUrl,
  type ParsedUniversityAccount,
} from './src/server/excelUniversityParser.ts';
import {
  fetchAndParseExcelUrl,
  parseExcelStatusSummary,
} from './src/server/excelStatusParser.ts';
import {
  buildFallbackAddressFromBirthplace,
  computeJuniorHighFromSenior,
  educationDurationService,
  formatDurationString,
  inferCityFromPlaceOrAddress,
  nationalityToCountryName,
  normalizeEducationLevel,
  normalizeFlexibleCompletionDate,
} from './src/server/educationDuration.ts';
import { generateAutofillExtensionZip } from './src/server/extensionBuilder.ts';
import {
  deriveCountryCode,
  deriveNativeLanguage,
  derivePortalAccountPassword,
  deriveSeniorHighSummary,
  deriveUniversityShortCode,
  mapPortalFieldsWithAI,
  type ExtensionPortalFieldInput,
  type PortalPageIntent,
} from './src/server/extensionFieldMapper.ts';
import { normalizePhoneValue } from './src/server/fieldResolutionEngine.ts';
import {
  analyzeFilesForGuetRename,
  buildGuetRenamedZipBuffer,
  type GuetAnalyzeInputFile,
} from './src/server/guetFileRenameEngine.ts';
import {
  VALID_GUET_SLOT_KEYS,
  buildGuetRenamedFilename,
  sanitizePassportForFilename,
  toUtf8ContentDisposition,
  type GuetSlotAssignment,
} from './src/utils/guetFileRename.ts';
import {
  createMultimodalExtractor,
  type DocumentInputPayload,
} from './src/server/llmProvider.ts';
import {
  normalizeIsoDate,
  parseTd3Mrz,
  type PassportVisualExtraction,
} from './src/server/mrz.ts';
import {
  analyzeOfflineFormSlotsWithAI,
  applyPermanentOfflineFormRulesToSlots,
  autoDetectOfflineFormSpotsWithAI,
  createEmptyStudentFillContext,
  detectOfflineFormFormat,
  extractYellowHighlightsFromPdf,
  inspectRequiredFieldsForBundle,
  normalizePortalScanToPortfolio,
  normalizeUploadedOfflineFormBuffer,
  parseDocxFormStructure,
  parseQuickTextToOfflineFieldValues,
  renderFilledOfflineFormBuffer,
  resolveOfflineFormValuesForStudent,
} from './src/server/offlineFormEngine.ts';
import { scanQueue } from './src/server/scanQueue.ts';
import { ensureReferenceDataSeeded } from './src/server/seedData.ts';
import {
  getRuntimeCrmConfig,
  loadCrmConfigFromDb,
  resetCrmConfigInDb,
  saveCrmConfigToDb,
} from './src/server/runtimeConfig.ts';
import type { CrmControlConfig, OfflineFormSlot } from './src/types/crm.ts';
import { fileStorage, guetTempStorage } from './src/server/storage.ts';
import { generateCachedThumbnail } from './src/server/thumbnail.ts';
import {
  extractEmailFromTextFilename,
  isChineseStudyCertificateFilename,
  isChineseVisaFilename,
  isCscaScoreFilename,
  isEnglishProficiencyFilename,
  isMedicalFilename,
  isNonCriminalFilename,
  isResumeOrCvFilename,
  pickBestStudentPhotoDoc,
} from './src/utils/docClassifier.ts';
import {
  diffCalendarDaysIso,
  evaluateDocumentValidity,
  getTodayIsoDate,
  normalizeChineseStudyCertificateRecord,
  normalizeChineseVisaRecord,
  normalizeCscaScoreReportRecord,
  normalizeEnglishProficiencyRecord,
} from './src/utils/docValidity.ts';
import {
  DEFAULT_REFEREE_PROFILE,
  SELECTABLE_DOCUMENT_TYPES,
  type ApplicationStatus,
  type ChineseStudyCertificateRecord,
  type ChineseVisaRecord,
  type ComplianceDocKind,
  type CscaScoreReportRecord,
  type DashboardExcelSummary,
  type DashboardExpiringAlert,
  type DashboardIncompleteStudent,
  type DashboardStatusCounts,
  type DocumentType,
  type DocumentValidityRecord,
  type DuplicateStudentMatch,
  type EducationHistoryRow,
  type EnglishProficiencyRecord,
  type FamilyMemberRow,
  type FinancialSupportProfile,
  type PortfolioExtendedProfile,
  type RefereeProfile,
  type ResolvedFieldsMap,
  type StudentInChinaStatus,
  type StudentReadinessSummary,
} from './src/types/crm.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

function normalizeUniversityMatchName(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/（[^）]*）/g, ' ')
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function findMatchingOfflineFormsForUniversity<
  T extends { universityId: number | null; universityName: string }
>(
  allForms: T[],
  universityId: number | null | undefined,
  universityName: string
): T[] {
  if (universityId) {
    const byId = allForms.filter((f) => f.universityId === universityId);
    if (byId.length > 0) return byId;
  }
  const targetNorm = normalizeUniversityMatchName(universityName);
  if (!targetNorm) return [];

  const exact = allForms.filter(
    (f) => normalizeUniversityMatchName(f.universityName) === targetNorm
  );
  if (exact.length > 0) return exact;

  const targetWords = targetNorm.split(' ').filter(Boolean);
  if (targetWords.length >= 2) {
    const prefixMatched = allForms.filter((f) => {
      const formNorm = normalizeUniversityMatchName(f.universityName);
      if (!formNorm) return false;
      const formWords = formNorm.split(' ').filter(Boolean);
      if (formWords.length < 2) return false;
      return (
        formNorm.startsWith(`${targetNorm} `) ||
        targetNorm.startsWith(`${formNorm} `)
      );
    });
    if (prefixMatched.length > 0) return prefixMatched;
  }

  return [];
}

const ALLOWED_EXTENSIONS = new Set([
  '.pdf',
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.doc',
  '.docx',
  '.txt',
]);

const ALLOWED_MIMES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 20 * 1024 * 1024, // 20 MB per file
    files: 25,
  },
});

const excelUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024, // 10 MB spreadsheet max
    files: 1,
  },
});

const guetUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 40 * 1024 * 1024, // Supports PDF/images or student ZIP bundles
    files: 35,
  },
});

/**
 * Antivirus / malware scan hook placeholder.
 * Wire ClamAV or Cloud Security Scanner here in production.
 */
async function scanFileForViruses(
  buffer: Buffer,
  fileName: string
): Promise<{ clean: boolean; reason?: string }> {
  const isTxt = path.extname(fileName).toLowerCase() === '.txt';
  if (buffer.byteLength === 0 && !isTxt) {
    return { clean: false, reason: `File "${fileName}" is empty.` };
  }
  // Reject Windows PE executable headers disguised as documents
  if (buffer.byteLength >= 2 && buffer[0] === 0x4d && buffer[1] === 0x5a) {
    return { clean: false, reason: `Executable binary detected in "${fileName}".` };
  }
  return { clean: true };
}

async function writeAuditLog(params: {
  actorUid: string;
  actorEmail: string;
  action: string;
  entityType: string;
  entityId: string;
  details?: string;
}) {
  try {
    await db.insert(auditLogs).values({
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId,
      details: params.details || '',
    });
  } catch (err) {
    console.error('Audit log write error:', err);
  }
}

const VALID_DOC_TYPE_SET = new Set<string>(SELECTABLE_DOCUMENT_TYPES);

const EducationHistoryRowSchema = z.object({
  universityName: z.string().max(250).default(''),
  studyDuration: z.string().max(120).default(''),
  major: z.string().max(200).default(''),
  educationStatus: z.string().max(80).default(''),
  diplomaReceived: z.string().max(200).optional().default(''),
});

const FamilyMemberRowSchema = z.object({
  relation: z.string().max(80).default(''),
  name: z.string().max(200).default(''),
  occupation: z.string().max(150).default(''),
  organization: z.string().max(200).default(''),
  dateOfBirth: z.string().max(40).default(''),
  idOrPassportNumber: z.string().max(120).default(''),
  phone: z.string().max(60).optional().default(''),
  email: z.string().max(200).optional().default(''),
  address: z.string().max(500).optional().default(''),
});

const RefereeSchema = z.object({
  name: z.string().max(200).default(DEFAULT_REFEREE_PROFILE.name),
  institution: z.string().max(250).default(DEFAULT_REFEREE_PROFILE.institution),
  title: z.string().max(120).default(DEFAULT_REFEREE_PROFILE.title),
  phone: z.string().max(80).default(DEFAULT_REFEREE_PROFILE.phone),
  email: z.string().max(200).default(DEFAULT_REFEREE_PROFILE.email),
  address: z.string().max(500).default(DEFAULT_REFEREE_PROFILE.address),
});

const FinancialSupportSchema = z.object({
  supporterName: z.string().max(200).default(''),
  relation: z.string().max(80).default('FATHER'),
  occupation: z.string().max(150).default(''),
  workUnit: z.string().max(200).default(''),
  phone: z.string().max(60).default(''),
  email: z.string().max(200).default(''),
  address: z.string().max(500).default(''),
});

const DocumentValiditySchema = z.object({
  docKind: z.enum(['medical', 'non_criminal']),
  fileName: z.string().max(260).default(''),
  issueDate: z.string().max(40).default(''),
  expiryDate: z.string().max(40).default(''),
  validityMonths: z.number().int().min(1).max(36).nullable().optional(),
  dateBasis: z.enum(['printed_expiry', 'printed_issue_6m', 'missing']).default('missing'),
  scannedAt: z.string().max(40).default(''),
  daysRemaining: z.number().int().nullable().default(null),
  status: z.enum(['expired', 'expiring_soon', 'valid', 'date_missing']).default('date_missing'),
  needsUpdate: z.boolean().default(true),
  summaryText: z.string().max(400).default(''),
});

const EnglishProficiencySubscoresSchema = z.object({
  listening: z.string().max(40).optional().default(''),
  reading: z.string().max(40).optional().default(''),
  writing: z.string().max(40).optional().default(''),
  speaking: z.string().max(40).optional().default(''),
  literacy: z.string().max(40).optional().default(''),
  comprehension: z.string().max(40).optional().default(''),
  conversation: z.string().max(40).optional().default(''),
  production: z.string().max(40).optional().default(''),
});

const EnglishProficiencySchema = z.object({
  detected: z.boolean().default(true),
  testType: z.enum(['DUOLINGO', 'IELTS', 'TOEFL', 'PTE', 'MOI', 'OTHER', '']).default(''),
  testName: z.string().max(200).default(''),
  overallScore: z.string().max(60).default(''),
  testDate: z.string().max(40).default(''),
  expiryDate: z.string().max(40).optional().default(''),
  certificateNumber: z.string().max(120).optional().default(''),
  cefrLevel: z.string().max(40).optional().default(''),
  subscores: EnglishProficiencySubscoresSchema.default({
    listening: '',
    reading: '',
    writing: '',
    speaking: '',
    literacy: '',
    comprehension: '',
    conversation: '',
    production: '',
  }),
  notes: z.string().max(500).optional().default(''),
  sourceFileName: z.string().max(260).optional().default(''),
});

const CscaSubjectScoreSchema = z.object({
  subject: z.string().max(160).default(''),
  language: z.string().max(120).optional().default(''),
  score: z.string().max(80).default(''),
});

const CscaScoreReportSchema = z.object({
  detected: z.boolean().default(true),
  certificateNumber: z.string().max(120).default(''),
  testDate: z.string().max(40).default(''),
  issueDate: z.string().max(40).optional().default(''),
  testCenterCode: z.string().max(80).optional().default(''),
  testFormat: z.string().max(120).optional().default(''),
  verificationCode: z.string().max(80).optional().default(''),
  issuingAuthority: z.string().max(200).optional().default(''),
  fullName: z.string().max(250).optional().default(''),
  gender: z.string().max(60).optional().default(''),
  dateOfBirth: z.string().max(40).optional().default(''),
  passportNumber: z.string().max(100).optional().default(''),
  nationality: z.string().max(120).optional().default(''),
  subjects: z.array(CscaSubjectScoreSchema).default([]),
  notes: z.string().max(500).optional().default(''),
  sourceFileName: z.string().max(260).optional().default(''),
});

const StudentInChinaSchema = z.enum(['yes', 'no', '']);

const ChineseStudyCertificateSchema = z.object({
  detected: z.boolean().default(true),
  universityName: z.string().max(260).optional().default(''),
  major: z.string().max(240).optional().default(''),
  studyDuration: z.string().max(120).optional().default(''),
  degreeLevel: z.string().max(80).optional().default(''),
  enrollmentDate: z.string().max(40).optional().default(''),
  expectedGraduationDate: z.string().max(40).optional().default(''),
  studentId: z.string().max(100).optional().default(''),
  certificateNumber: z.string().max(120).optional().default(''),
  issueDate: z.string().max(40).optional().default(''),
  notes: z.string().max(500).optional().default(''),
  sourceFileName: z.string().max(260).optional().default(''),
});

const ChineseVisaSchema = z.object({
  detected: z.boolean().default(true),
  visaType: z.string().max(100).optional().default(''),
  visaNumber: z.string().max(120).optional().default(''),
  issueDate: z.string().max(40).optional().default(''),
  expiryDate: z.string().max(40).optional().default(''),
  entries: z.string().max(60).optional().default(''),
  durationOfStay: z.string().max(80).optional().default(''),
  issuingAuthority: z.string().max(200).optional().default(''),
  issuingPlace: z.string().max(160).optional().default(''),
  passportNumber: z.string().max(100).optional().default(''),
  notes: z.string().max(500).optional().default(''),
  sourceFileName: z.string().max(260).optional().default(''),
});

const PortfolioExtendedSchema = z.object({
  gender: z.string().max(40).optional().default(''),
  religion: z.string().max(80).optional().default(''),
  maritalStatus: z.string().max(60).optional().default(''),
  country: z.string().max(120).optional().default(''),
  currentOccupation: z.string().max(150).optional().default(''),
  drugHistory: z.string().max(120).optional().default('NO'),
  physicalStatus: z.string().max(120).optional().default('HEALTHY'),
  addressCountry: z.string().max(120).optional().default(''),
  addressProvince: z.string().max(120).optional().default(''),
  addressCity: z.string().max(120).optional().default(''),
  addressZip: z.string().max(40).optional().default(''),
  educationHistory: z.array(EducationHistoryRowSchema).optional().default([]),
  familyMembers: z.array(FamilyMemberRowSchema).optional().default([]),
  referee: RefereeSchema.optional(),
  financialSupport: FinancialSupportSchema.optional(),
  documentValidity: z.array(DocumentValiditySchema).optional(),
  englishProficiency: EnglishProficiencySchema.optional(),
  cscaScoreReport: CscaScoreReportSchema.optional(),
  studentInChina: StudentInChinaSchema.optional(),
  chineseStudyCertificate: ChineseStudyCertificateSchema.optional(),
  chineseVisa: ChineseVisaSchema.optional(),
  photoStorageKey: z.string().max(400).optional(),
});

const CreateStudentSchema = z.object({
  fields: z.record(z.string(), z.any()),
  portfolioProfile: PortfolioExtendedSchema.optional(),
  documents: z
    .array(
      z.object({
        fileName: z.string().min(1),
        mimeType: z.string().min(1),
        fileSizeBytes: z.number().int().nonnegative(),
        documentType: z.string().min(1),
        storageKey: z.string().min(1),
      })
    )
    .default([]),
  universityId: z.number().int().positive().optional(),
  newUniversityName: z.string().trim().min(1).max(200).optional(),
  majorId: z.number().int().positive().optional(),
  newMajorName: z.string().trim().min(1).max(200).optional(),
  portalUrl: z.string().trim().max(500).optional().default(''),
  portalUsername: z.string().trim().max(255).optional().default(''),
  portalPassword: z.string().max(255).optional().default(''),
  allowDuplicate: z.boolean().optional().default(false),
  mergeStudentId: z.number().int().positive().optional(),
});

const UpdateStudentSchema = z.object({
  passportNumber: z.string().max(100).optional(),
  surname: z.string().max(150).optional(),
  givenName: z.string().max(150).optional(),
  fullName: z.string().max(250).optional(),
  gender: z.string().max(40).optional(),
  religion: z.string().max(80).optional(),
  maritalStatus: z.string().max(60).optional(),
  nationality: z.string().max(120).optional(),
  country: z.string().max(120).optional(),
  currentOccupation: z.string().max(150).optional(),
  drugHistory: z.string().max(120).optional(),
  physicalStatus: z.string().max(120).optional(),
  placeOfBirth: z.string().max(150).optional(),
  dateOfBirth: z.string().max(40).optional(),
  passportIssueDate: z.string().max(40).optional(),
  passportExpiryDate: z.string().max(40).optional(),
  phone: z.string().max(60).optional(),
  email: z.string().max(200).optional(),
  address: z.string().max(500).optional(),
  addressCountry: z.string().max(120).optional(),
  addressProvince: z.string().max(120).optional(),
  addressCity: z.string().max(120).optional(),
  addressZip: z.string().max(40).optional(),
  fatherName: z.string().max(200).optional(),
  fatherDob: z.string().max(40).optional(),
  fatherIdOrPassport: z.string().max(120).optional(),
  motherName: z.string().max(200).optional(),
  motherDob: z.string().max(40).optional(),
  motherIdOrPassport: z.string().max(120).optional(),
  institutionName: z.string().max(250).optional(),
  subjectMajor: z.string().max(250).optional(),
  educationLevel: z.string().max(80).optional(),
  educationDuration: z.string().max(100).optional(),
  educationHistory: z.array(EducationHistoryRowSchema).optional(),
  familyMembers: z.array(FamilyMemberRowSchema).optional(),
  referee: RefereeSchema.optional(),
  financialSupport: FinancialSupportSchema.optional(),
  documentValidity: z.array(DocumentValiditySchema).optional(),
  englishProficiency: EnglishProficiencySchema.nullable().optional(),
  cscaScoreReport: CscaScoreReportSchema.nullable().optional(),
  studentInChina: StudentInChinaSchema.optional(),
  chineseStudyCertificate: ChineseStudyCertificateSchema.nullable().optional(),
  chineseVisa: ChineseVisaSchema.nullable().optional(),
  photoStorageKey: z.string().max(400).optional(),
});

const APPLICATION_STATUS_ZOD = z.enum([
  'Draft',
  'Applied',
  'Submitted',
  'Pre admission',
  'Admission letter',
  'Admission+jw',
  'Offer',
  'Rejected',
]);

const CreateApplicationSchema = z.object({
  universityId: z.number().int().positive().optional(),
  newUniversityName: z.string().trim().min(1).max(200).optional(),
  majorId: z.number().int().positive().optional(),
  newMajorName: z.string().trim().min(1).max(200).optional(),
  portalUrl: z.string().trim().max(500).optional().default(''),
  portalUsername: z.string().trim().max(255).optional().default(''),
  portalPassword: z.string().max(255).optional().default(''),
  status: APPLICATION_STATUS_ZOD.default('Draft'),
});

const UpdateApplicationSchema = z.object({
  status: APPLICATION_STATUS_ZOD.optional(),
  universityId: z.number().int().positive().optional(),
  majorId: z.number().int().positive().optional(),
  portalUrl: z.string().trim().max(500).optional(),
  portalUsername: z.string().trim().max(255).optional(),
  portalPassword: z.string().max(255).optional(),
});

const UpsertDurationSchema = z.object({
  countryKey: z.string().trim().min(2).max(100),
  levelKey: z.enum(['junior_high', 'senior_high', 'bachelor', 'master']),
  durationYears: z.number().int().min(1).max(10),
  notes: z.string().max(400).optional().default(''),
});

function fieldVal(fields: ResolvedFieldsMap, key: string): string {
  const f = fields[key];
  return f?.value ? String(f.value).trim() : '';
}

async function resolveUniversityAndMajor(params: {
  universityId?: number;
  newUniversityName?: string;
  majorId?: number;
  newMajorName?: string;
}) {
  let uniRow;
  if (params.universityId) {
    const found = await db
      .select()
      .from(universities)
      .where(eq(universities.id, params.universityId))
      .limit(1);
    uniRow = found[0];
  } else if (params.newUniversityName) {
    const allUnis = await db.select().from(universities);
    const targetKey = normalizeUniversityMergeKey(params.newUniversityName);
    const matched = allUnis.find(
      (u) => normalizeUniversityMergeKey(u.name) === targetKey
    );
    if (matched) {
      uniRow = matched;
    } else {
      const [inserted] = await db
        .insert(universities)
        .values({
          name: params.newUniversityName,
          country: 'China',
          city: '',
          defaultPortalUrl: '',
        })
        .returning();
      uniRow = inserted;
    }
  }

  let majorRow;
  if (params.majorId) {
    const found = await db
      .select()
      .from(majors)
      .where(eq(majors.id, params.majorId))
      .limit(1);
    majorRow = found[0];
  } else if (params.newMajorName) {
    const existing = await db
      .select()
      .from(majors)
      .where(eq(majors.name, params.newMajorName))
      .limit(1);
    if (existing[0]) {
      majorRow = existing[0];
    } else {
      const [inserted] = await db
        .insert(majors)
        .values({
          name: params.newMajorName,
          degreeLevel: 'Bachelor',
        })
        .returning();
      majorRow = inserted;
    }
  }

  return { uniRow, majorRow };
}

function parseAdditionalAccounts(encryptedJson: string): ParsedUniversityAccount[] {
  if (!encryptedJson) return [];
  const raw = decryptSecret(encryptedJson);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ParsedUniversityAccount[]) : [];
  } catch {
    return [];
  }
}

function resolveUniversityDefaultCredentials(
  uniRow?: typeof universities.$inferSelect | null
) {
  if (!uniRow) {
    return {
      portalUrl: '',
      username: '',
      password: '',
      notes: '',
      extraMeta: undefined as Record<string, string> | undefined,
      additionalAccounts: [] as ParsedUniversityAccount[],
    };
  }

  let username = decryptSecret(uniRow.defaultUsernameEncrypted);
  let password = decryptSecret(uniRow.defaultPasswordEncrypted);
  const extraMeta = (uniRow.extraMetaJson as Record<string, string> | null) || undefined;
  let additionalAccounts = parseAdditionalAccounts(uniRow.additionalAccountsEncrypted);

  if (!username || !password) {
    const textPool = [
      uniRow.notes || '',
      ...(extraMeta ? Object.values(extraMeta) : []),
    ]
      .filter(Boolean)
      .join('\n');
    const inline = extractInlineCredentialsFromText(textPool);
    if (!username && inline.username) username = inline.username;
    if (!password && inline.password) password = inline.password;
    if (inline.additionalAccounts.length > 0 && additionalAccounts.length === 0) {
      additionalAccounts = inline.additionalAccounts.map((acc) => ({
        ...acc,
        portalUrl: uniRow.defaultPortalUrl || acc.portalUrl,
      }));
    }
  }

  return {
    portalUrl: uniRow.defaultPortalUrl || '',
    username,
    password,
    notes: uniRow.notes || '',
    extraMeta,
    additionalAccounts,
  };
}

function buildPortfolioProfileFromStudent(
  s: typeof students.$inferSelect,
  decrypted: {
    address: string;
    fatherIdOrPassport: string;
    motherIdOrPassport: string;
  }
): PortfolioExtendedProfile {
  const rawJson = (s.resolvedFieldsJson || {}) as Record<string, unknown>;
  const stored = (rawJson._portfolioProfile || {}) as Partial<PortfolioExtendedProfile>;

  const defaultSenior: EducationHistoryRow = {
    universityName: s.institutionName || '',
    studyDuration: (s.educationDuration || '').toUpperCase().replace(/\s+TO\s+/gi, ' TO '),
    major: s.subjectMajor || '',
    educationStatus: 'SENIOR HIGH',
    diplomaReceived: '',
  };
  const defaultJunior: EducationHistoryRow = {
    universityName: '',
    studyDuration: '',
    major: '',
    educationStatus: 'JUNIOR HIGH',
    diplomaReceived: '',
  };

  let educationHistory: EducationHistoryRow[];
  if (Array.isArray(stored.educationHistory) && stored.educationHistory.length > 0) {
    educationHistory = stored.educationHistory.map((row, idx) => ({
      universityName: row.universityName ?? (idx === 0 ? defaultSenior.universityName : ''),
      studyDuration: row.studyDuration ?? (idx === 0 ? defaultSenior.studyDuration : ''),
      major: row.major ?? (idx === 0 ? defaultSenior.major : ''),
      educationStatus: row.educationStatus || (idx === stored.educationHistory!.length - 1 && idx > 0 ? 'JUNIOR HIGH' : 'SENIOR HIGH'),
      diplomaReceived: row.diplomaReceived || '',
    }));
  } else {
    educationHistory = [defaultSenior, defaultJunior];
  }

  const normalizedCountry = nationalityToCountryName(
    stored.country || stored.addressCountry || s.nationality || ''
  );
  const normalizedAddressCountry = nationalityToCountryName(
    stored.addressCountry || stored.country || s.nationality || ''
  );

  const fallbackAddr = !decrypted.address.trim()
    ? buildFallbackAddressFromBirthplace(s.placeOfBirth, normalizedCountry || s.nationality)
    : null;
  const effectiveAddress = decrypted.address.trim() || fallbackAddr?.address || '';

  const normalizedAddressCity =
    stored.addressCity ||
    inferCityFromPlaceOrAddress(s.placeOfBirth, effectiveAddress) ||
    fallbackAddr?.city ||
    '';

  const sharedParentPhone = s.phone || '';
  const sharedParentEmail = s.email || '';
  const sharedParentAddress = effectiveAddress || '';

  const defaultFather: FamilyMemberRow = {
    relation: 'FATHER',
    name: s.fatherName || '',
    occupation: '',
    organization: '',
    dateOfBirth: s.fatherDob || '',
    idOrPassportNumber: decrypted.fatherIdOrPassport || '',
    phone: sharedParentPhone,
    email: sharedParentEmail,
    address: sharedParentAddress,
  };
  const defaultMother: FamilyMemberRow = {
    relation: 'MOTHER',
    name: s.motherName || '',
    occupation: '',
    organization: '',
    dateOfBirth: s.motherDob || '',
    idOrPassportNumber: decrypted.motherIdOrPassport || '',
    phone: sharedParentPhone,
    email: sharedParentEmail,
    address: sharedParentAddress,
  };

  let familyMembers: FamilyMemberRow[];
  if (Array.isArray(stored.familyMembers) && stored.familyMembers.length > 0) {
    const fRow = stored.familyMembers.find((m) => m.relation?.toUpperCase() === 'FATHER') || stored.familyMembers[0] || defaultFather;
    const mRow = stored.familyMembers.find((m) => m.relation?.toUpperCase() === 'MOTHER') || stored.familyMembers[1] || defaultMother;
    const resolvedFamilyPhone = fRow.phone || mRow.phone || sharedParentPhone;
    const resolvedFamilyEmail = fRow.email || mRow.email || sharedParentEmail;
    const resolvedFamilyAddress = fRow.address || mRow.address || sharedParentAddress;
    familyMembers = [
      {
        relation: fRow.relation || 'FATHER',
        name: fRow.name || s.fatherName || '',
        occupation: fRow.occupation || '',
        organization: fRow.organization || '',
        dateOfBirth: fRow.dateOfBirth || s.fatherDob || '',
        idOrPassportNumber: fRow.idOrPassportNumber || decrypted.fatherIdOrPassport || '',
        phone: resolvedFamilyPhone,
        email: resolvedFamilyEmail,
        address: resolvedFamilyAddress,
      },
      {
        relation: mRow.relation || 'MOTHER',
        name: mRow.name || s.motherName || '',
        occupation: mRow.occupation || '',
        organization: mRow.organization || '',
        dateOfBirth: mRow.dateOfBirth || s.motherDob || '',
        idOrPassportNumber: mRow.idOrPassportNumber || decrypted.motherIdOrPassport || '',
        phone: resolvedFamilyPhone,
        email: resolvedFamilyEmail,
        address: resolvedFamilyAddress,
      },
      ...stored.familyMembers.slice(2).filter(
        (m) => !/^(?:FATHER|MOTHER)$/i.test((m.relation || '').trim())
      ),
    ];
  } else {
    familyMembers = [defaultFather, defaultMother];
  }

  const inferDiploma = (eduStatus: string, fallbackSchool: string) => {
    const st = (eduStatus || '').toUpperCase();
    if (!fallbackSchool && !st) return '';
    if (st.includes('PHD') || st.includes('DOCTOR')) return 'DOCTORAL DEGREE';
    if (st.includes('MASTER')) return 'MASTER DEGREE';
    if (st.includes('BACHELOR') || st.includes('HONOUR')) return 'BACHELOR DEGREE';
    if (st.includes('DIPLOMA')) return 'DIPLOMA CERTIFICATE';
    if (st.includes('JUNIOR')) return 'JUNIOR HIGH DIPLOMA';
    return 'HIGH SCHOOL DIPLOMA';
  };

  const seniorIdx = educationHistory.findIndex((r) => {
    const lvl = normalizeEducationLevel(r.educationStatus || '');
    return lvl === 'senior_high' || lvl === 'diploma';
  });
  const juniorIdx = educationHistory.findIndex(
    (r) => normalizeEducationLevel(r.educationStatus || '') === 'junior_high'
  );

  let normalizedEducationHistory: EducationHistoryRow[] = educationHistory.map((row) => ({
    ...row,
    diplomaReceived:
      row.diplomaReceived || inferDiploma(row.educationStatus, row.universityName),
  }));

  if (seniorIdx >= 0 || educationHistory.length <= 2) {
    const rawSenior =
      seniorIdx >= 0 ? educationHistory[seniorIdx] : educationHistory[0] || defaultSenior;
    const rawJunior =
      juniorIdx >= 0 ? educationHistory[juniorIdx] : educationHistory[1] || defaultJunior;
    const cascaded = computeJuniorHighFromSenior({
      seniorSchool: rawSenior.universityName,
      seniorDuration: rawSenior.studyDuration,
      seniorMajor: rawSenior.major,
      seniorStatus: rawSenior.educationStatus,
      juniorSchool: rawJunior.universityName,
      juniorDuration: rawJunior.studyDuration,
      juniorMajor: rawJunior.major,
      eduLevel: s.educationLevel || rawSenior.educationStatus || 'senior_high',
      countryOrNationality: normalizedCountry || s.nationality || 'international',
    });

    const seniorRowWithDiploma: EducationHistoryRow = {
      ...cascaded.seniorRow,
      diplomaReceived:
        rawSenior.diplomaReceived ||
        inferDiploma(cascaded.seniorRow.educationStatus, cascaded.seniorRow.universityName),
    };
    const juniorRowWithDiploma: EducationHistoryRow = {
      ...cascaded.juniorRow,
      diplomaReceived:
        rawJunior.diplomaReceived ||
        inferDiploma(cascaded.juniorRow.educationStatus, cascaded.juniorRow.universityName),
    };

    if (seniorIdx > 0) {
      normalizedEducationHistory = normalizedEducationHistory.map((row, idx) =>
        idx === seniorIdx
          ? seniorRowWithDiploma
          : idx === juniorIdx
          ? juniorRowWithDiploma
          : row
      );
      if (juniorIdx < 0 && (juniorRowWithDiploma.universityName || juniorRowWithDiploma.studyDuration)) {
        normalizedEducationHistory.push(juniorRowWithDiploma);
      }
    } else if (educationHistory.length <= 2) {
      normalizedEducationHistory = [seniorRowWithDiploma, juniorRowWithDiploma];
    }
  }

  const storedRef = (stored.referee || {}) as Partial<RefereeProfile>;
  const runtimeRef = getRuntimeCrmConfig().referee;
  const referee: RefereeProfile = {
    name: storedRef.name || runtimeRef.name || DEFAULT_REFEREE_PROFILE.name,
    institution: storedRef.institution || runtimeRef.institution || DEFAULT_REFEREE_PROFILE.institution,
    title: storedRef.title || runtimeRef.title || DEFAULT_REFEREE_PROFILE.title,
    phone: storedRef.phone || runtimeRef.phone || DEFAULT_REFEREE_PROFILE.phone,
    email: storedRef.email || runtimeRef.email || DEFAULT_REFEREE_PROFILE.email,
    address: storedRef.address || runtimeRef.address || DEFAULT_REFEREE_PROFILE.address,
  };

  const fatherRow = familyMembers[0];
  const storedFin = (stored.financialSupport || {}) as Partial<FinancialSupportProfile>;
  const finRelation = (storedFin.relation || 'FATHER').trim().toUpperCase() || 'FATHER';
  const useFatherUnified = finRelation === 'FATHER';
  const financialSupport: FinancialSupportProfile = {
    supporterName:
      (useFatherUnified ? fatherRow.name : '') || storedFin.supporterName || fatherRow.name || '',
    relation: finRelation,
    occupation:
      (useFatherUnified ? fatherRow.occupation : '') ||
      storedFin.occupation ||
      fatherRow.occupation ||
      '',
    workUnit:
      (useFatherUnified ? fatherRow.organization : '') ||
      storedFin.workUnit ||
      fatherRow.organization ||
      '',
    phone:
      (useFatherUnified ? fatherRow.phone : '') ||
      storedFin.phone ||
      fatherRow.phone ||
      sharedParentPhone,
    email:
      (useFatherUnified ? fatherRow.email : '') ||
      storedFin.email ||
      fatherRow.email ||
      sharedParentEmail,
    address:
      (useFatherUnified ? fatherRow.address : '') ||
      storedFin.address ||
      fatherRow.address ||
      sharedParentAddress,
  };

  const todayIso = getTodayIsoDate();
  const compCfg = getRuntimeCrmConfig().compliance;
  const documentValidity: DocumentValidityRecord[] | undefined = Array.isArray(stored.documentValidity)
    ? stored.documentValidity.map((rec) =>
        evaluateDocumentValidity({
          docKind: rec.docKind === 'non_criminal' ? 'non_criminal' : 'medical',
          fileName: rec.fileName || '',
          issueDate: rec.issueDate || null,
          expiryDate: rec.expiryDate || null,
          validityMonths: rec.validityMonths ?? null,
          alertMonths:
            rec.docKind === 'non_criminal'
              ? compCfg.nonCriminalAlertMonths
              : compCfg.medicalAlertMonths,
          referenceDateIso: todayIso,
        })
      )
    : undefined;

  const englishProficiency = stored.englishProficiency
    ? normalizeEnglishProficiencyRecord(
        stored.englishProficiency as unknown as Record<string, unknown>,
        stored.englishProficiency.sourceFileName
      ) ?? undefined
    : undefined;

  const cscaScoreReport = stored.cscaScoreReport
    ? normalizeCscaScoreReportRecord(
        stored.cscaScoreReport as unknown as Record<string, unknown>,
        stored.cscaScoreReport.sourceFileName
      ) ?? undefined
    : undefined;

  const chineseStudyCertificate = stored.chineseStudyCertificate
    ? normalizeChineseStudyCertificateRecord(
        stored.chineseStudyCertificate as unknown as Record<string, unknown>,
        stored.chineseStudyCertificate.sourceFileName
      ) ?? undefined
    : undefined;

  const chineseVisa = stored.chineseVisa
    ? normalizeChineseVisaRecord(
        stored.chineseVisa as unknown as Record<string, unknown>,
        stored.chineseVisa.sourceFileName
      ) ?? undefined
    : undefined;

  const studentInChina: StudentInChinaStatus =
    stored.studentInChina === 'yes' || stored.studentInChina === 'no'
      ? stored.studentInChina
      : chineseStudyCertificate || chineseVisa
      ? 'yes'
      : 'no';

  const storedWork = Array.isArray(stored.workExperience)
    ? stored.workExperience.filter(
        (w) =>
          w &&
          Boolean(
            w.duration?.trim() ||
              w.company?.trim() ||
              w.workEngaged?.trim() ||
              w.position?.trim() ||
              w.achievements?.trim()
          )
      )
    : [];

  return {
    gender: stored.gender || '',
    religion: stored.religion || '',
    maritalStatus: stored.maritalStatus || '',
    country: normalizedCountry,
    currentOccupation: stored.currentOccupation || 'STUDENT',
    drugHistory: stored.drugHistory || 'NO',
    physicalStatus: stored.physicalStatus || 'HEALTHY',
    addressCountry: normalizedAddressCountry,
    addressProvince: stored.addressProvince || '',
    addressCity: normalizedAddressCity,
    addressZip: stored.addressZip || (fallbackAddr?.zip || ''),
    educationHistory: normalizedEducationHistory,
    familyMembers,
    ...(storedWork.length > 0 ? { workExperience: storedWork } : {}),
    referee,
    financialSupport,
    ...(documentValidity && documentValidity.length > 0 ? { documentValidity } : {}),
    ...(englishProficiency ? { englishProficiency } : {}),
    ...(cscaScoreReport ? { cscaScoreReport } : {}),
    studentInChina,
    ...(chineseStudyCertificate ? { chineseStudyCertificate } : {}),
    ...(chineseVisa ? { chineseVisa } : {}),
    photoStorageKey: stored.photoStorageKey || '',
  };
}

function resolveApplicationPortalDetails(
  appRow: typeof applications.$inferSelect,
  uniRow?: typeof universities.$inferSelect | null
) {
  const appUrl = appRow.portalUrl || '';
  const appUser = decryptSecret(appRow.portalUsernameEncrypted);
  const appPass = decryptSecret(appRow.portalPasswordEncrypted);

  const uniDefaults = resolveUniversityDefaultCredentials(uniRow);

  return {
    portalUrl: appUrl || uniDefaults.portalUrl,
    portalUsername: appUser || uniDefaults.username,
    portalPassword: appPass || uniDefaults.password,
    usedVaultFallback: Boolean(
      (!appUser && uniDefaults.username) ||
        (!appPass && uniDefaults.password) ||
        (!appUrl && uniDefaults.portalUrl)
    ),
    universityNotes: uniDefaults.notes,
    extraMeta: uniDefaults.extraMeta,
    additionalAccounts: uniDefaults.additionalAccounts,
  };
}

function normalizePassportCode(raw?: string | null): string {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .trim();
}

function normalizePersonNameKey(raw?: string | null): string {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
}

async function findDuplicateStudent(params: {
  passportNumber?: string;
  fullName?: string;
  dateOfBirth?: string;
  excludeId?: number;
}): Promise<DuplicateStudentMatch | null> {
  const normPassport = normalizePassportCode(params.passportNumber);
  const normName = normalizePersonNameKey(params.fullName);
  const normDob = String(params.dateOfBirth || '').trim();

  if (normPassport.length < 4 && (!normName || !normDob)) {
    return null;
  }

  const activeRows = await db
    .select()
    .from(students)
    .where(isNull(students.deletedAt))
    .orderBy(desc(students.createdAt));

  let matchedRow: typeof students.$inferSelect | undefined;
  let matchReason: 'passport' | 'name_dob' = 'passport';

  if (normPassport.length >= 4) {
    matchedRow = activeRows.find(
      (s) =>
        s.id !== params.excludeId &&
        normalizePassportCode(s.passportNumber) === normPassport
    );
    matchReason = 'passport';
  }

  if (!matchedRow && normName && normDob && normName !== 'UNNAMED STUDENT') {
    matchedRow = activeRows.find(
      (s) =>
        s.id !== params.excludeId &&
        normalizePersonNameKey(s.fullName) === normName &&
        String(s.dateOfBirth || '').trim() === normDob
    );
    matchReason = 'name_dob';
  }

  if (!matchedRow) return null;

  const primaryApp = await db
    .select()
    .from(applications)
    .where(eq(applications.studentId, matchedRow.id))
    .orderBy(desc(applications.createdAt))
    .limit(1);

  return {
    id: matchedRow.id,
    passportNumber: matchedRow.passportNumber || '',
    fullName: matchedRow.fullName || 'UNNAMED STUDENT',
    dateOfBirth: matchedRow.dateOfBirth || '',
    nationality: matchedRow.nationality || '',
    universityName: primaryApp[0]?.universityName || '',
    majorName: primaryApp[0]?.majorName || '',
    createdAt: matchedRow.createdAt.toISOString(),
    matchReason,
  };
}

function evaluateStudentReadinessAndAlerts(
  s: typeof students.$inferSelect,
  profileExt: Partial<PortfolioExtendedProfile>,
  hasPhoto: boolean,
  todayIso: string,
  compCfg: CrmControlConfig['compliance']
): {
  readiness: StudentReadinessSummary;
  alerts: Array<{
    docLabel: string;
    expiryDate: string;
    daysRemaining: number | null;
    status: 'expired' | 'expiring_soon';
  }>;
} {
  const highSchoolName =
    String(s.institutionName || '').trim() ||
    String(profileExt.educationHistory?.[0]?.universityName || '').trim();

  const checks: Array<[string, boolean]> = [
    ['Passport', Boolean(s.passportNumber?.trim())],
    ['Passport Expiry', Boolean(s.passportExpiryDate?.trim())],
    ['DOB', Boolean(s.dateOfBirth?.trim())],
    ['Photo', hasPhoto],
    ['Phone', Boolean(s.phone?.trim())],
    ['Email', Boolean(s.email?.trim())],
    ['Father Name', Boolean(s.fatherName?.trim())],
    ['Father DOB', Boolean(s.fatherDob?.trim())],
    ['Mother Name', Boolean(s.motherName?.trim())],
    ['Mother DOB', Boolean(s.motherDob?.trim())],
    ['High School', Boolean(highSchoolName)],
  ];

  const missingLabels = checks.filter(([, ok]) => !ok).map(([label]) => label);
  const readyCount = checks.length - missingLabels.length;

  const alerts: Array<{
    docLabel: string;
    expiryDate: string;
    daysRemaining: number | null;
    status: 'expired' | 'expiring_soon';
  }> = [];

  if (s.passportExpiryDate?.trim()) {
    const daysLeft = diffCalendarDaysIso(s.passportExpiryDate.trim(), todayIso);
    if (daysLeft !== null && daysLeft <= 90) {
      alerts.push({
        docLabel: 'Passport',
        expiryDate: s.passportExpiryDate.trim(),
        daysRemaining: daysLeft,
        status: daysLeft <= 0 ? 'expired' : 'expiring_soon',
      });
    }
  }

  if (Array.isArray(profileExt.documentValidity)) {
    for (const rec of profileExt.documentValidity) {
      const evaluated = evaluateDocumentValidity({
        docKind: rec.docKind === 'non_criminal' ? 'non_criminal' : 'medical',
        fileName: rec.fileName || '',
        issueDate: rec.issueDate || null,
        expiryDate: rec.expiryDate || null,
        validityMonths: rec.validityMonths ?? null,
        alertMonths:
          rec.docKind === 'non_criminal'
            ? compCfg.nonCriminalAlertMonths
            : compCfg.medicalAlertMonths,
        referenceDateIso: todayIso,
      });
      if (evaluated.status === 'expired' || evaluated.status === 'expiring_soon') {
        alerts.push({
          docLabel: rec.docKind === 'non_criminal' ? 'Non-Criminal' : 'Medical Report',
          expiryDate: evaluated.expiryDate || rec.expiryDate || '',
          daysRemaining: evaluated.daysRemaining,
          status: evaluated.status,
        });
      }
    }
  }

  return {
    readiness: {
      readyCount,
      totalCount: checks.length,
      missingLabels,
      hasExpiredAlert: alerts.some((a) => a.status === 'expired'),
      expiringCount: alerts.length,
    },
    alerts,
  };
}

async function permanentlyPurgeStudents(studentIds: number[]): Promise<number[]> {
  if (studentIds.length === 0) return [];
  const foundStudents = await db
    .select()
    .from(students)
    .where(inArray(students.id, studentIds));
  if (foundStudents.length === 0) return [];

  const idsToDelete = foundStudents.map((s) => s.id);
  const docsToDelete = await db
    .select()
    .from(studentDocuments)
    .where(inArray(studentDocuments.studentId, idsToDelete));

  const storageKeys = new Set<string>();
  for (const d of docsToDelete) {
    if (d.storageKey && d.storageKey !== '__NONE__') storageKeys.add(d.storageKey);
  }
  for (const st of foundStudents) {
    const resolved = (st.resolvedFieldsJson || {}) as Record<string, unknown>;
    const profile = resolved._portfolioProfile as Record<string, unknown> | undefined;
    const photoKey = typeof profile?.photoStorageKey === 'string' ? profile.photoStorageKey : '';
    if (photoKey && photoKey !== '__NONE__') storageKeys.add(photoKey);
  }

  await db.delete(students).where(inArray(students.id, idsToDelete));
  await Promise.all(
    Array.from(storageKeys).map((key) => fileStorage.deleteObject(key).catch(() => {}))
  );
  return idsToDelete;
}

async function permanentlyPurgeOfflineForms(formIds: number[]): Promise<number[]> {
  if (formIds.length === 0) return [];
  const found = await db
    .select()
    .from(universityOfflineForms)
    .where(inArray(universityOfflineForms.id, formIds));
  if (found.length === 0) return [];

  const idsToDelete = found.map((f) => f.id);
  await db
    .delete(universityOfflineForms)
    .where(inArray(universityOfflineForms.id, idsToDelete));
  await Promise.all(
    found.map((f) => fileStorage.deleteObject(f.storageKey).catch(() => {}))
  );
  return idsToDelete;
}

async function runStorageAndTrashMaintenance() {
  try {
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 3600 * 1000);
    const expiredStudents = await db
      .select({ id: students.id })
      .from(students)
      .where(and(isNotNull(students.deletedAt), lt(students.deletedAt, thirtyDaysAgo)));
    if (expiredStudents.length > 0) {
      await permanentlyPurgeStudents(expiredStudents.map((s) => s.id));
    }

    const expiredForms = await db
      .select({ id: universityOfflineForms.id })
      .from(universityOfflineForms)
      .where(
        and(
          isNotNull(universityOfflineForms.deletedAt),
          lt(universityOfflineForms.deletedAt, thirtyDaysAgo)
        )
      );
    if (expiredForms.length > 0) {
      await permanentlyPurgeOfflineForms(expiredForms.map((f) => f.id));
    }

    // Sweep orphaned scan blobs older than 24h not referenced by any student doc or active recent scan job
    const oneDayAgo = new Date(Date.now() - 24 * 3600 * 1000);
    const [allDocKeys, allStudentsRows, recentScanRows, staleScanBlobs] = await Promise.all([
      db.select({ storageKey: studentDocuments.storageKey }).from(studentDocuments),
      db.select({ resolvedFieldsJson: students.resolvedFieldsJson }).from(students),
      db
        .select({ inputDocsJson: scanJobs.inputDocsJson, updatedAt: scanJobs.updatedAt })
        .from(scanJobs)
        .where(gt(scanJobs.updatedAt, oneDayAgo)),
      db
        .select({ storageKey: storedFiles.storageKey, createdAt: storedFiles.createdAt })
        .from(storedFiles)
        .where(and(ilike(storedFiles.storageKey, 'scans/%'), lt(storedFiles.createdAt, oneDayAgo))),
    ]);

    const referencedKeys = new Set<string>();
    for (const d of allDocKeys) {
      if (d.storageKey) referencedKeys.add(d.storageKey);
    }
    for (const s of allStudentsRows) {
      const rj = (s.resolvedFieldsJson || {}) as Record<string, unknown>;
      const prof = rj._portfolioProfile as Record<string, unknown> | undefined;
      if (typeof prof?.photoStorageKey === 'string' && prof.photoStorageKey) {
        referencedKeys.add(prof.photoStorageKey);
      }
    }
    for (const sj of recentScanRows) {
      const docs = Array.isArray(sj.inputDocsJson) ? sj.inputDocsJson : [];
      for (const item of docs) {
        if (item && typeof item === 'object' && typeof (item as { storageKey?: unknown }).storageKey === 'string') {
          referencedKeys.add((item as { storageKey: string }).storageKey);
        }
      }
    }

    for (const blob of staleScanBlobs) {
      if (!referencedKeys.has(blob.storageKey)) {
        await fileStorage.deleteObject(blob.storageKey).catch(() => {});
      }
    }

    // Also prune unreferenced local disk files under .crm-storage/scans > 24h
    try {
      const scansDir = path.resolve(process.cwd(), process.env.LOCAL_STORAGE_DIR || '.crm-storage', 'scans');
      const entries = await fs.readdir(scansDir, { withFileTypes: true }).catch(() => []);
      const cutoffMs = oneDayAgo.getTime();
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        const key = `scans/${entry.name}`;
        if (referencedKeys.has(key)) continue;
        const fullPath = path.join(scansDir, entry.name);
        const st = await fs.stat(fullPath).catch(() => null);
        if (st && st.mtimeMs < cutoffMs) {
          await fs.rm(fullPath, { force: true }).catch(() => {});
        }
      }
    } catch {
      // Ignore local sweep errors
    }
  } catch (err) {
    console.warn('Storage & trash maintenance warning:', err);
  }
}

export async function createAppServer() {
  await ensureReferenceDataSeeded();
  await loadCrmConfigFromDb();

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '5mb' }));

  const generalLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 1200,
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) =>
      req.path === '/health' ||
      (req.method === 'GET' && req.path.startsWith('/scan/')),
  });

  const scanLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many scan requests. Please wait a moment and try again.' },
  });

  const secretLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 40,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Credential reveal rate limit exceeded.' },
  });

  app.use('/api', generalLimiter);

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, timestamp: Date.now() });
  });

  // Allow Phase-2 Chrome extension origins cleanly on autofill endpoints
  const extensionCors = cors({
    origin: (origin, cb) => {
      if (!origin) return cb(null, true);
      if (
        origin.startsWith('chrome-extension://') ||
        origin.startsWith('moz-extension://') ||
        (process.env.CHROME_EXTENSION_ORIGIN &&
          origin === process.env.CHROME_EXTENSION_ORIGIN) ||
        (process.env.APP_URL && origin === process.env.APP_URL) ||
        origin.includes('localhost')
      ) {
        return cb(null, true);
      }
      return cb(null, true);
    },
    credentials: true,
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type', 'X-Portfolio-Key'],
  });

  // Current Authenticated Staff User
  app.get('/api/me', requireAuth, (req, res) => {
    res.json({ user: req.staffUser });
  });

  // Mint Phase-2 Chrome extension autofill & UniApply sync token
  app.post('/api/auth/extension-token', requireAuth, (req, res) => {
    const user = req.staffUser!;
    const ttlSeconds = 7 * 24 * 3600;
    const token = signExtensionToken(
      { uid: user.uid, email: user.email, role: user.role },
      ttlSeconds
    );
    res.json({
      token,
      expiresInSeconds: ttlSeconds,
      usageHeader: `Authorization: Bearer ${token}`,
    });
  });

  // Download ready-to-load Chrome MV3 Auto-Fill & Portal Scanner Extension ZIP
  // Automatically bakes the signed-in user's CRM origin + 30-day extension token when called with auth; zero secrets if unauthenticated.
  app.get('/api/extension/download', async (req, res) => {
    const host = req.get('host');
    const protoHeader = (req.get('x-forwarded-proto') || req.protocol || 'https')
      .split(',')[0]
      .trim();
    const apiOrigin = host ? `${protoHeader}://${host}` : '';

    let extToken = '';
    const authHeader = req.headers.authorization;
    const rawBearer = authHeader?.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : typeof req.query.token === 'string'
      ? req.query.token.trim()
      : '';

    if (rawBearer) {
      try {
        const decoded = await adminAuth.verifyIdToken(rawBearer);
        const email = decoded.email || `${decoded.uid}@staff.local`;
        const dbUser = await getOrCreateUser(decoded.uid, email, decoded.name);
        extToken = signExtensionToken(
          {
            uid: dbUser.uid,
            email: dbUser.email,
            role: dbUser.role === 'admin' ? 'admin' : 'staff',
          },
          30 * 24 * 3600
        );
      } catch {
        // Proceed cleanly without baking a token if verification fails
      }
    }

    const zipBuffer = generateAutofillExtensionZip({ apiOrigin, extToken });
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="student-crm-autofill-extension.zip"'
    );
    res.setHeader('Content-Length', String(zipBuffer.byteLength));
    res.send(zipBuffer);
  });

  // --- DOCUMENT UPLOAD & CONCURRENT AI SCAN ---
  app.post(
    '/api/scan',
    requireAuth,
    scanLimiter,
    (req, res, next) => {
      upload.array('files', 25)(req, res, (err: unknown) => {
        if (err) {
          const msg =
            err instanceof multer.MulterError
              ? err.code === 'LIMIT_FILE_SIZE'
                ? 'One of the uploaded files exceeds the 20 MB size limit.'
                : err.code === 'LIMIT_FILE_COUNT'
                ? 'Maximum 25 files can be scanned in a single batch.'
                : err.message
              : err instanceof Error
              ? err.message
              : 'File upload error.';
          return res.status(400).json({ error: msg });
        }
        next();
      });
    },
    async (req, res) => {
      try {
        const files = req.files as Express.Multer.File[] | undefined;
        if (!files || files.length === 0) {
          return res.status(400).json({
            error: 'Upload at least one PDF, JPG/PNG, Word (.docx), or TXT document.',
          });
        }

        let docTypes: string[] = [];
        try {
          if (typeof req.body?.documentTypes === 'string') {
            docTypes = JSON.parse(req.body.documentTypes) as string[];
          }
        } catch {
          docTypes = [];
        }

        for (const f of files) {
          const ext = path.extname(f.originalname).toLowerCase();
          if (!ALLOWED_EXTENSIONS.has(ext) && !ALLOWED_MIMES.has(f.mimetype)) {
            return res.status(400).json({
              error: `Unsupported file format for "${f.originalname}". Accepted: PDF, JPG, PNG, DOC, DOCX, TXT.`,
            });
          }
          const avCheck = await scanFileForViruses(f.buffer, f.originalname);
          if (!avCheck.clean) {
            return res.status(400).json({ error: avCheck.reason || 'File rejected by safety check.' });
          }
        }

        const preparedDocs = await Promise.all(
          files.map(async (f, i) => {
            const stored = await fileStorage.putObject(f.buffer, f.originalname, 'scans', {
              backgroundDbSync: true,
            });
            const requestedRaw = docTypes[i] || 'Auto-detect';
            const requestedType: DocumentType = VALID_DOC_TYPE_SET.has(requestedRaw)
              ? (requestedRaw as DocumentType)
              : 'Auto-detect';

            return {
              tempId: crypto.randomUUID(),
              fileName: f.originalname,
              mimeType: f.mimetype || 'application/octet-stream',
              buffer: f.buffer,
              requestedType,
              storageKey: stored.storageKey,
              previewUrl: `/api/documents/file?key=${encodeURIComponent(stored.storageKey)}`,
            };
          })
        );

        const jobId = await scanQueue.enqueueJob(req.staffUser!.uid, preparedDocs);

        void writeAuditLog({
          actorUid: req.staffUser!.uid,
          actorEmail: req.staffUser!.email,
          action: 'SCAN_JOB_STARTED',
          entityType: 'scan_job',
          entityId: jobId,
          details: `Queued ${preparedDocs.length} file(s) for parallel AI extraction`,
        });

        return res.status(202).json({
          jobId,
          documents: preparedDocs.map((d) => ({
            tempId: d.tempId,
            fileName: d.fileName,
            mimeType: d.mimeType,
            fileSizeBytes: d.buffer.byteLength,
            requestedType: d.requestedType,
            storageKey: d.storageKey,
            previewUrl: d.previewUrl,
          })),
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Scan upload failed.';
        return res.status(500).json({ error: msg });
      }
    }
  );

  // SSE Progress Stream for Scan Job (auto-recovers persisted jobs after server restarts)
  app.get('/api/scan/:jobId/stream', requireAuth, async (req, res) => {
    const jobId = String(req.params.jobId || '');
    const ok = await scanQueue.subscribeSSE(jobId, req.staffUser!.uid, res);
    if (!ok) {
      res.status(404).json({ error: 'Scan job not found.' });
    }
  });

  // Poll Fallback for Scan Job (auto-recovers persisted jobs & includes live progress + findings)
  app.get('/api/scan/:jobId', requireAuth, async (req, res) => {
    const job = await scanQueue.getOrRecoverJob(
      String(req.params.jobId || ''),
      req.staffUser!.uid
    );
    if (!job || job.ownerUid !== req.staffUser!.uid) {
      return res.status(404).json({ error: 'Scan job not found.' });
    }
    return res.json({
      jobId: job.jobId,
      status: job.status,
      activePassMessage: job.activePassMessage,
      fileProgress: job.fileProgress,
      liveFindings: job.liveFindings,
      engineStats: job.engineStats,
      result: job.result,
      error: job.error,
    });
  });

  // Secure Document Preview Stream (with path-confined storage + optional cached thumbnail)
  app.get('/api/documents/file', requireAuth, async (req, res) => {
    const key = typeof req.query.key === 'string' ? req.query.key : '';
    const wantThumb = req.query.thumb === '1';
    if (!key) {
      return res.status(400).json({ error: 'Document key is required.' });
    }
    try {
      const buf = await fileStorage.getObject(key);
      const ext = path.extname(key).toLowerCase();
      const mimeMap: Record<string, string> = {
        '.pdf': 'application/pdf',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.png': 'image/png',
        '.webp': 'image/webp',
        '.txt': 'text/plain; charset=utf-8',
        '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        '.doc': 'application/msword',
      };
      const mimeType = mimeMap[ext] || 'application/octet-stream';

      if (wantThumb && (ext === '.jpg' || ext === '.jpeg' || ext === '.png')) {
        const thumb = await generateCachedThumbnail(key, buf, mimeType, 160);
        res.setHeader('Content-Type', thumb.mimeType);
        res.setHeader('Content-Disposition', 'inline');
        res.setHeader('Cache-Control', 'private, max-age=3600');
        return res.send(thumb.buffer);
      }

      res.setHeader('Content-Type', mimeType);
      res.setHeader('Content-Disposition', 'inline');
      if (wantThumb) {
        res.setHeader('Cache-Control', 'private, max-age=3600');
      }
      return res.send(buf);
    } catch {
      return res.status(404).json({ error: 'Document file not found.' });
    }
  });

  // --- DASHBOARD METRICS & COMMAND CENTER ---
  const DASHBOARD_EXCEL_SETTINGS_KEY = 'dashboard_excel_summary';

  app.get('/api/dashboard', requireAuth, async (_req, res) => {
    const [allStudents, allApps, allDocs, recentLogs, trashStudentsRows, excelSettingRows] =
      await Promise.all([
        db
          .select()
          .from(students)
          .where(isNull(students.deletedAt))
          .orderBy(asc(students.id)),
        db.select().from(applications),
        db
          .select({
            id: studentDocuments.id,
            studentId: studentDocuments.studentId,
            fileName: studentDocuments.fileName,
            mimeType: studentDocuments.mimeType,
            documentType: studentDocuments.documentType,
            storageKey: studentDocuments.storageKey,
            createdAt: studentDocuments.createdAt,
          })
          .from(studentDocuments),
        db
          .select()
          .from(auditLogs)
          .orderBy(desc(auditLogs.createdAt))
          .limit(12),
        db
          .select({ id: students.id })
          .from(students)
          .where(isNotNull(students.deletedAt)),
        db
          .select()
          .from(crmSettings)
          .where(eq(crmSettings.key, DASHBOARD_EXCEL_SETTINGS_KEY))
          .limit(1),
      ]);

    const activeStudentMap = new Map(allStudents.map((s) => [s.id, s]));
    const activeApps = allApps.filter((a) => activeStudentMap.has(a.studentId));
    const activeDocs = allDocs.filter((d) => activeStudentMap.has(d.studentId));

    const uniCounts = new Map<string, number>();
    const statusCounts: DashboardStatusCounts = {
      Draft: 0,
      Applied: 0,
      Submitted: 0,
      Rejected: 0,
      'Pre admission': 0,
      'Admission letter': 0,
      'Admission+jw': 0,
      Offer: 0,
    };
    const primaryAppByStudent = new Map<number, typeof applications.$inferSelect>();

    for (const appRow of activeApps) {
      if (!primaryAppByStudent.has(appRow.studentId)) {
        primaryAppByStudent.set(appRow.studentId, appRow);
      }
      uniCounts.set(
        appRow.universityName,
        (uniCounts.get(appRow.universityName) || 0) + 1
      );
      const st = appRow.status as ApplicationStatus;
      if (st in statusCounts) {
        statusCounts[st] += 1;
      }
    }

    const docsByStudent = new Map<number, typeof activeDocs>();
    for (const d of activeDocs) {
      const arr = docsByStudent.get(d.studentId) || [];
      arr.push(d);
      docsByStudent.set(d.studentId, arr);
    }

    const todayIso = getTodayIsoDate();
    const compCfg = getRuntimeCrmConfig().compliance;
    const expiringAlerts: DashboardExpiringAlert[] = [];
    const incompletePortfolios: DashboardIncompleteStudent[] = [];

    for (const s of allStudents) {
      const rawJson = (s.resolvedFieldsJson && typeof s.resolvedFieldsJson === 'object'
        ? s.resolvedFieldsJson
        : {}) as Record<string, unknown>;
      const storedExt = (rawJson._portfolioProfile && typeof rawJson._portfolioProfile === 'object'
        ? rawJson._portfolioProfile
        : {}) as Partial<PortfolioExtendedProfile>;
      const sDocs = docsByStudent.get(s.id) || [];
      const hasPhoto = Boolean(pickBestStudentPhotoDoc(sDocs, storedExt.photoStorageKey));
      const primaryApp = primaryAppByStudent.get(s.id);
      const uniName = primaryApp?.universityName || 'Unassigned';

      const { readiness, alerts } = evaluateStudentReadinessAndAlerts(
        s,
        storedExt,
        hasPhoto,
        todayIso,
        compCfg
      );

      for (const a of alerts) {
        expiringAlerts.push({
          studentId: s.id,
          fullName: s.fullName || 'UNNAMED STUDENT',
          passportNumber: s.passportNumber || '',
          universityName: uniName,
          docLabel: a.docLabel,
          expiryDate: a.expiryDate,
          daysRemaining: a.daysRemaining,
          status: a.status,
        });
      }

      if (readiness.missingLabels.length > 0) {
        incompletePortfolios.push({
          studentId: s.id,
          fullName: s.fullName || 'UNNAMED STUDENT',
          passportNumber: s.passportNumber || '',
          universityName: uniName,
          missingCount: readiness.missingLabels.length,
          missingLabels: readiness.missingLabels,
        });
      }
    }

    expiringAlerts.sort((a, b) => {
      const da = a.daysRemaining ?? 9999;
      const dbVal = b.daysRemaining ?? 9999;
      return da - dbVal;
    });

    incompletePortfolios.sort((a, b) => b.missingCount - a.missingCount);

    const studentsPerUniversity = Array.from(uniCounts.entries())
      .map(([university, count]) => ({ university, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8);

    const applicationsByStatus = (Object.keys(statusCounts) as ApplicationStatus[]).map(
      (status) => ({
        status,
        count: statusCounts[status],
      })
    );

    const dayBuckets = new Map<string, number>();
    for (let i = 6; i >= 0; i--) {
      const dt = new Date(Date.now() - i * 86400000);
      dayBuckets.set(dt.toISOString().slice(0, 10), 0);
    }
    for (const d of activeDocs) {
      const dayKey = new Date(d.createdAt).toISOString().slice(0, 10);
      if (dayBuckets.has(dayKey)) {
        dayBuckets.set(dayKey, (dayBuckets.get(dayKey) || 0) + 1);
      }
    }
    const documentsPerDay = Array.from(dayBuckets.entries()).map(([day, count]) => ({
      day: day.slice(5),
      count,
    }));

    const savedExcelSummary =
      excelSettingRows[0]?.valueJson && typeof excelSettingRows[0].valueJson === 'object'
        ? (excelSettingRows[0].valueJson as DashboardExcelSummary)
        : null;

    return res.json({
      totals: {
        students: allStudents.length,
        applications: activeApps.length,
        offers: statusCounts.Offer,
        documents: activeDocs.length,
        drafts: statusCounts.Draft,
        applied: statusCounts.Applied,
        submitted: statusCounts.Submitted,
        rejected: statusCounts.Rejected,
        preAdmission: statusCounts['Pre admission'],
        admissionLetter: statusCounts['Admission letter'],
        admissionJw: statusCounts['Admission+jw'],
        expiringAlertsCount: expiringAlerts.length,
        incompleteCount: incompletePortfolios.length,
        trashStudentsCount: trashStudentsRows.length,
      },
      statusCounts,
      excelSummary: savedExcelSummary,
      studentsPerUniversity,
      applicationsByStatus,
      documentsPerDay,
      studentPassportSlips: allStudents.map((s) => ({
        id: s.id,
        passportNumber: (s.passportNumber || '').trim() || `STU-${s.id}`,
      })),
      expiringAlerts: expiringAlerts.slice(0, 20),
      incompletePortfolios: incompletePortfolios.slice(0, 15),
      recentAuditLogs: recentLogs.map((l) => ({
        ...l,
        createdAt: l.createdAt.toISOString(),
      })),
    });
  });

  app.post(
    '/api/dashboard/excel-summary',
    requireAuth,
    excelUpload.single('file'),
    async (req, res) => {
      const file = req.file;
      if (!file) {
        return res.status(400).json({ error: 'Please select an .xlsx or .csv file to upload.' });
      }
      const lower = file.originalname.toLowerCase();
      if (!lower.endsWith('.xlsx') && !lower.endsWith('.csv') && !lower.endsWith('.txt')) {
        return res.status(400).json({
          error: 'Unsupported spreadsheet format. Please upload an .xlsx or .csv file.',
        });
      }
      try {
        const excelSummary = await parseExcelStatusSummary(file.buffer, file.originalname);
        await db
          .insert(crmSettings)
          .values({
            key: DASHBOARD_EXCEL_SETTINGS_KEY,
            valueJson: excelSummary,
            updatedByUid: req.staffUser!.uid,
            updatedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: crmSettings.key,
            set: {
              valueJson: excelSummary,
              updatedByUid: req.staffUser!.uid,
              updatedAt: new Date(),
            },
          });

        await writeAuditLog({
          actorUid: req.staffUser!.uid,
          actorEmail: req.staffUser!.email,
          action: 'DASHBOARD_EXCEL_UPLOADED',
          entityType: 'dashboard',
          entityId: DASHBOARD_EXCEL_SETTINGS_KEY,
          details: `Parsed Excel "${excelSummary.fileName}" (${excelSummary.totalStudents} rows)`,
        });

        return res.json({ ok: true, excelSummary });
      } catch (err) {
        return res.status(400).json({
          error:
            err instanceof Error
              ? err.message
              : 'Could not read Excel file. Make sure it is a valid .xlsx or .csv.',
        });
      }
    }
  );

  app.post('/api/dashboard/excel-link', requireAuth, async (req, res) => {
    const schema = z.object({
      url: z.string().trim().min(8, 'Please enter a valid spreadsheet URL.').max(2048),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Please enter a valid Excel or WeCom link.',
      });
    }

    try {
      const excelSummary = await fetchAndParseExcelUrl(parsed.data.url);
      await db
        .insert(crmSettings)
        .values({
          key: DASHBOARD_EXCEL_SETTINGS_KEY,
          valueJson: excelSummary,
          updatedByUid: req.staffUser!.uid,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: crmSettings.key,
          set: {
            valueJson: excelSummary,
            updatedByUid: req.staffUser!.uid,
            updatedAt: new Date(),
          },
        });

      await writeAuditLog({
        actorUid: req.staffUser!.uid,
        actorEmail: req.staffUser!.email,
        action: 'DASHBOARD_EXCEL_LINKED',
        entityType: 'dashboard',
        entityId: DASHBOARD_EXCEL_SETTINGS_KEY,
        details: `Synced linked sheet "${excelSummary.fileName}" (${excelSummary.totalStudents} rows)`,
      });

      return res.json({ ok: true, excelSummary });
    } catch (err) {
      return res.status(400).json({
        error:
          err instanceof Error
            ? err.message
            : 'Unable to fetch or parse the spreadsheet link.',
      });
    }
  });

  app.post('/api/dashboard/excel-sync', requireAuth, async (req, res) => {
    const existingRows = await db
      .select()
      .from(crmSettings)
      .where(eq(crmSettings.key, DASHBOARD_EXCEL_SETTINGS_KEY))
      .limit(1);

    const existing =
      existingRows[0]?.valueJson && typeof existingRows[0].valueJson === 'object'
        ? (existingRows[0].valueJson as DashboardExcelSummary)
        : null;

    if (!existing?.sourceUrl) {
      return res.status(400).json({
        error: 'No saved Excel or WeCom link found to sync.',
      });
    }

    try {
      const excelSummary = await fetchAndParseExcelUrl(existing.sourceUrl);
      await db
        .update(crmSettings)
        .set({
          valueJson: excelSummary,
          updatedByUid: req.staffUser!.uid,
          updatedAt: new Date(),
        })
        .where(eq(crmSettings.key, DASHBOARD_EXCEL_SETTINGS_KEY));

      return res.json({ ok: true, excelSummary });
    } catch (err) {
      return res.status(400).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to sync counts from the linked spreadsheet.',
      });
    }
  });

  app.delete('/api/dashboard/excel-summary', requireAuth, async (req, res) => {
    await db.delete(crmSettings).where(eq(crmSettings.key, DASHBOARD_EXCEL_SETTINGS_KEY));
    await writeAuditLog({
      actorUid: req.staffUser!.uid,
      actorEmail: req.staffUser!.email,
      action: 'DASHBOARD_EXCEL_CLEARED',
      entityType: 'dashboard',
      entityId: DASHBOARD_EXCEL_SETTINGS_KEY,
      details: 'Cleared uploaded Excel dashboard status summary',
    });
    return res.json({ ok: true });
  });

  // --- UNIVERSITIES & MAJORS ---
  app.get('/api/universities', requireAuth, async (_req, res) => {
    const list = await db.select().from(universities).orderBy(universities.name);
    res.json({
      universities: list.map((u) => ({
        id: u.id,
        name: u.name,
        country: u.country,
        city: u.city,
        defaultPortalUrl: u.defaultPortalUrl,
        hasCredentials: Boolean(
          u.defaultUsernameEncrypted || u.defaultPasswordEncrypted
        ),
        notes: u.notes || '',
        extraMeta: (u.extraMetaJson as Record<string, string> | null) || undefined,
        additionalAccountsCount: u.additionalAccountsEncrypted ? 1 : 0,
      })),
    });
  });

  app.post(
    '/api/universities/:id/default-credentials',
    requireAuth,
    secretLimiter,
    async (req, res) => {
      const uniId = Number(req.params.id);
      if (!Number.isInteger(uniId) || uniId <= 0) {
        return res.status(400).json({ error: 'Invalid university ID.' });
      }
      const found = await db
        .select()
        .from(universities)
        .where(eq(universities.id, uniId))
        .limit(1);
      if (!found[0]) {
        return res.status(404).json({ error: 'University not found.' });
      }
      const u = found[0];
      const defaults = resolveUniversityDefaultCredentials(u);

      await writeAuditLog({
        actorUid: req.staffUser!.uid,
        actorEmail: req.staffUser!.email,
        action: 'UNIVERSITY_DEFAULT_CREDENTIALS_FETCHED',
        entityType: 'university_vault',
        entityId: String(u.id),
        details: `Auto-populated master portal login for ${u.name}`,
      });

      return res.json({
        id: u.id,
        name: u.name,
        portalUrl: defaults.portalUrl,
        portalUsername: defaults.username,
        portalPassword: defaults.password,
        notes: defaults.notes,
        extraMeta: defaults.extraMeta,
        additionalAccounts: defaults.additionalAccounts,
      });
    }
  );

  app.post('/api/universities', requireAuth, async (req, res) => {
    const schema = z.object({
      name: z.string().trim().min(2).max(200),
      country: z.string().trim().max(100).default('China'),
      city: z.string().trim().max(100).default(''),
      defaultPortalUrl: z.string().trim().max(400).default(''),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid university payload' });
    }
    const [created] = await db
      .insert(universities)
      .values(parsed.data)
      .onConflictDoUpdate({
        target: universities.name,
        set: { defaultPortalUrl: parsed.data.defaultPortalUrl },
      })
      .returning();
    return res.status(201).json({ university: created });
  });

  app.get('/api/majors', requireAuth, async (_req, res) => {
    const list = await db.select().from(majors).orderBy(majors.name);
    res.json({ majors: list });
  });

  app.post('/api/majors', requireAuth, async (req, res) => {
    const schema = z.object({
      name: z.string().trim().min(2).max(200),
      degreeLevel: z.string().trim().max(80).default('Bachelor'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid major payload' });
    }
    const [created] = await db
      .insert(majors)
      .values(parsed.data)
      .onConflictDoUpdate({
        target: majors.name,
        set: { degreeLevel: parsed.data.degreeLevel },
      })
      .returning();
    return res.status(201).json({ major: created });
  });

  app.put('/api/majors/:id', requireAuth, requireAdmin, async (req, res) => {
    const majorId = Number(req.params.id);
    if (!Number.isInteger(majorId) || majorId <= 0) {
      return res.status(400).json({ error: 'Invalid major ID.' });
    }
    const schema = z.object({
      name: z.string().trim().min(2).max(200),
      degreeLevel: z.string().trim().min(2).max(80).default('Bachelor'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid major update.' });
    }
    const existing = await db.select().from(majors).where(eq(majors.id, majorId)).limit(1);
    if (!existing[0]) {
      return res.status(404).json({ error: 'Major not found.' });
    }
    const [updated] = await db
      .update(majors)
      .set({ name: parsed.data.name, degreeLevel: parsed.data.degreeLevel })
      .where(eq(majors.id, majorId))
      .returning();
    if (parsed.data.name !== existing[0].name) {
      await db
        .update(applications)
        .set({ majorName: parsed.data.name, updatedAt: new Date() })
        .where(eq(applications.majorId, majorId));
    }
    await writeAuditLog({
      actorUid: req.staffUser!.uid,
      actorEmail: req.staffUser!.email,
      action: 'MAJOR_UPDATED',
      entityType: 'major',
      entityId: String(majorId),
      details: `Updated major "${existing[0].name}" -> "${parsed.data.name}" (${parsed.data.degreeLevel})`,
    });
    return res.json({ major: updated });
  });

  app.delete('/api/majors/:id', requireAuth, requireAdmin, async (req, res) => {
    const majorId = Number(req.params.id);
    if (!Number.isInteger(majorId) || majorId <= 0) {
      return res.status(400).json({ error: 'Invalid major ID.' });
    }
    const existing = await db.select().from(majors).where(eq(majors.id, majorId)).limit(1);
    if (!existing[0]) {
      return res.status(404).json({ error: 'Major not found.' });
    }
    await db.delete(applications).where(eq(applications.majorId, majorId));
    await db.delete(majors).where(eq(majors.id, majorId));
    await writeAuditLog({
      actorUid: req.staffUser!.uid,
      actorEmail: req.staffUser!.email,
      action: 'MAJOR_DELETED',
      entityType: 'major',
      entityId: String(majorId),
      details: `Deleted major "${existing[0].name}" (${existing[0].degreeLevel})`,
    });
    return res.json({ ok: true, deletedId: majorId });
  });

  // --- DUPLICATE PASSPORT GUARD & TRASH BIN ---
  app.get('/api/students/check-duplicate', requireAuth, async (req, res) => {
    const passportNumber = typeof req.query.passportNumber === 'string' ? req.query.passportNumber : '';
    const fullName = typeof req.query.fullName === 'string' ? req.query.fullName : '';
    const dateOfBirth = typeof req.query.dateOfBirth === 'string' ? req.query.dateOfBirth : '';
    const excludeId = req.query.excludeId ? Number(req.query.excludeId) : undefined;

    const duplicate = await findDuplicateStudent({
      passportNumber,
      fullName,
      dateOfBirth,
      excludeId: Number.isInteger(excludeId) ? excludeId : undefined,
    });
    return res.json({ duplicate });
  });

  app.get('/api/students/trash', requireAuth, async (_req, res) => {
    const [trashed, allApps] = await Promise.all([
      db
        .select()
        .from(students)
        .where(isNotNull(students.deletedAt))
        .orderBy(desc(students.deletedAt)),
      db.select().from(applications).orderBy(desc(applications.createdAt)),
    ]);

    const primaryAppByStudent = new Map<number, typeof applications.$inferSelect>();
    for (const a of allApps) {
      if (!primaryAppByStudent.has(a.studentId)) {
        primaryAppByStudent.set(a.studentId, a);
      }
    }

    const nowMs = Date.now();
    return res.json({
      students: trashed.map((s) => {
        const deletedMs = s.deletedAt ? s.deletedAt.getTime() : nowMs;
        const elapsedDays = Math.floor((nowMs - deletedMs) / 86400000);
        const daysLeft = Math.max(0, 30 - elapsedDays);
        const primary = primaryAppByStudent.get(s.id);
        return {
          id: s.id,
          passportNumber: s.passportNumber || '',
          fullName: s.fullName || 'UNNAMED STUDENT',
          nationality: s.nationality || '',
          universityName: primary?.universityName || '',
          majorName: primary?.majorName || s.subjectMajor || '',
          deletedAt: (s.deletedAt || new Date()).toISOString(),
          daysLeft,
        };
      }),
    });
  });

  app.post('/api/students/:id/restore', requireAuth, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid student ID.' });
    }
    const existing = await db
      .select()
      .from(students)
      .where(and(eq(students.id, id), isNotNull(students.deletedAt)))
      .limit(1);
    if (!existing[0]) {
      return res.status(404).json({ error: 'Trashed student not found.' });
    }
    await db
      .update(students)
      .set({ deletedAt: null, deletedByUid: '', updatedAt: new Date() })
      .where(eq(students.id, id));

    await writeAuditLog({
      actorUid: req.staffUser!.uid,
      actorEmail: req.staffUser!.email,
      action: 'STUDENT_RESTORED',
      entityType: 'student',
      entityId: String(id),
      details: `Restored student from Trash: ${existing[0].fullName}`,
    });
    return res.json({ ok: true, restoredId: id });
  });

  app.delete('/api/students/:id/permanent', requireAuth, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid student ID.' });
    }
    const existing = await db.select().from(students).where(eq(students.id, id)).limit(1);
    if (!existing[0]) {
      return res.status(404).json({ error: 'Student not found.' });
    }
    await permanentlyPurgeStudents([id]);
    await writeAuditLog({
      actorUid: req.staffUser!.uid,
      actorEmail: req.staffUser!.email,
      action: 'STUDENT_PERMANENT_DELETED',
      entityType: 'student',
      entityId: String(id),
      details: `Permanently purged student: ${existing[0].fullName}`,
    });
    return res.json({ ok: true, deletedId: id });
  });

  // --- STUDENTS LIST & PORTFOLIO ---
  app.get('/api/students', requireAuth, async (req, res) => {
    const [allStudents, allApps, allUnis, allDocs, allOfflineForms, trashCountRows] = await Promise.all([
      db
        .select()
        .from(students)
        .where(isNull(students.deletedAt))
        .orderBy(desc(students.createdAt)),
      db.select().from(applications).orderBy(desc(applications.createdAt)),
      db.select().from(universities),
      db
        .select({
          studentId: studentDocuments.studentId,
          fileName: studentDocuments.fileName,
          mimeType: studentDocuments.mimeType,
          documentType: studentDocuments.documentType,
          storageKey: studentDocuments.storageKey,
          createdAt: studentDocuments.createdAt,
        })
        .from(studentDocuments)
        .orderBy(desc(studentDocuments.createdAt)),
      db
        .select({
          id: universityOfflineForms.id,
          universityId: universityOfflineForms.universityId,
          universityName: universityOfflineForms.universityName,
        })
        .from(universityOfflineForms)
        .where(isNull(universityOfflineForms.deletedAt)),
      db
        .select({ id: students.id })
        .from(students)
        .where(isNotNull(students.deletedAt)),
    ]);

    const uniById = new Map(allUnis.map((u) => [u.id, u]));
    const appsByStudent = new Map<number, typeof allApps>();
    for (const a of allApps) {
      const arr = appsByStudent.get(a.studentId) || [];
      arr.push(a);
      appsByStudent.set(a.studentId, arr);
    }

    const docsByStudent = new Map<number, typeof allDocs>();
    for (const d of allDocs) {
      const arr = docsByStudent.get(d.studentId) || [];
      arr.push(d);
      docsByStudent.set(d.studentId, arr);
    }

    const todayIso = getTodayIsoDate();
    const compCfg = getRuntimeCrmConfig().compliance;

    // Never return decrypted secrets in list response!
    const items = allStudents.map((s) => {
      const studentApps = appsByStudent.get(s.id) || [];
      const primary = studentApps[0] || null;
      const primaryUni = primary ? uniById.get(primary.universityId) : undefined;
      const rawJson = (s.resolvedFieldsJson && typeof s.resolvedFieldsJson === 'object'
        ? s.resolvedFieldsJson
        : {}) as Record<string, unknown>;
      const storedExt = (rawJson._portfolioProfile && typeof rawJson._portfolioProfile === 'object'
        ? rawJson._portfolioProfile
        : {}) as Partial<PortfolioExtendedProfile>;
      const photoDoc = pickBestStudentPhotoDoc(
        docsByStudent.get(s.id) || [],
        storedExt.photoStorageKey
      );
      const { readiness } = evaluateStudentReadinessAndAlerts(
        s,
        storedExt,
        Boolean(photoDoc),
        todayIso,
        compCfg
      );
      const portalMeta = (rawJson._portalMeta && typeof rawJson._portalMeta === 'object'
        ? rawJson._portalMeta
        : null) as {
        source?: string;
        hasPortalScan?: boolean;
        portalDomain?: string;
        scannedPagesCount?: number;
        scannedAt?: string;
      } | null;

      return {
        id: s.id,
        passportNumber: s.passportNumber,
        fullName: s.fullName,
        nationality: s.nationality,
        email: s.email,
        phone: s.phone,
        createdAt: s.createdAt.toISOString(),
        applicationsCount: studentApps.length,
        portfolioSource:
          portalMeta?.source === 'portal_extension' ? 'portal_extension' : 'existing_file',
        hasPortalScan: Boolean(
          portalMeta?.hasPortalScan || portalMeta?.source === 'portal_extension'
        ),
        portalDomain: portalMeta?.portalDomain || '',
        scannedPagesCount: portalMeta?.scannedPagesCount || 0,
        scannedAt: portalMeta?.scannedAt || null,
        photoUrl: photoDoc
          ? `/api/documents/file?key=${encodeURIComponent(photoDoc.storageKey)}`
          : '',
        photoThumbUrl: photoDoc
          ? `/api/documents/file?key=${encodeURIComponent(photoDoc.storageKey)}&thumb=1`
          : '',
        readiness,
        primaryApplication: primary
          ? (() => {
              const matchedForms = findMatchingOfflineFormsForUniversity(
                allOfflineForms,
                primary.universityId,
                primary.universityName
              );
              return {
                id: primary.id,
                studentId: primary.studentId,
                universityId: primary.universityId,
                majorId: primary.majorId,
                universityName: primary.universityName,
                majorName: primary.majorName,
                status: primary.status as ApplicationStatus,
                portalUrl: primary.portalUrl || primaryUni?.defaultPortalUrl || '',
                hasCredentials: Boolean(
                  primary.portalUsernameEncrypted ||
                    primary.portalPasswordEncrypted ||
                    primaryUni?.defaultUsernameEncrypted ||
                    primaryUni?.defaultPasswordEncrypted
                ),
                hasOfflineForms: matchedForms.length > 0,
                offlineFormsCount: matchedForms.length,
                appliedAt: primary.appliedAt ? primary.appliedAt.toISOString() : null,
                createdAt: primary.createdAt.toISOString(),
                updatedAt: primary.updatedAt.toISOString(),
              };
            })()
          : null,
      };
    });

    const distinctUniversities = Array.from(
      new Set(items.map((s) => s.primaryApplication?.universityName).filter(Boolean) as string[])
    ).sort();
    const distinctMajors = Array.from(
      new Set(items.map((s) => s.primaryApplication?.majorName).filter(Boolean) as string[])
    ).sort();

    const searchQ = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const filterUni = typeof req.query.university === 'string' ? req.query.university : '';
    const filterMajor = typeof req.query.major === 'string' ? req.query.major : '';
    const filterStatus = typeof req.query.status === 'string' ? req.query.status : '';
    const applyBucket = typeof req.query.applyBucket === 'string' ? req.query.applyBucket : '';

    const visibleItems = items.filter((s) => s.portfolioSource !== 'portal_extension');
    const needToApplyCount = visibleItems.filter(
      (s) => (s.primaryApplication?.status || 'Draft') === 'Draft'
    ).length;
    const appliedCount = visibleItems.filter((s) => {
      const st = s.primaryApplication?.status || 'Draft';
      return st !== 'Draft' && st !== 'Rejected';
    }).length;

    const filtered = items.filter((s) => {
      const uni = s.primaryApplication?.universityName || '';
      const maj = s.primaryApplication?.majorName || '';
      const st = s.primaryApplication?.status || 'Draft';
      if (filterUni && filterUni !== 'ALL' && uni !== filterUni) return false;
      if (filterMajor && filterMajor !== 'ALL' && maj !== filterMajor) return false;
      if (applyBucket === 'need_to_apply' && st !== 'Draft') return false;
      if (applyBucket === 'applied' && (st === 'Draft' || st === 'Rejected')) return false;
      if (filterStatus && filterStatus !== 'ALL' && st !== filterStatus) return false;
      if (!searchQ) return true;
      return (
        s.fullName.toLowerCase().includes(searchQ) ||
        s.passportNumber.toLowerCase().includes(searchQ) ||
        uni.toLowerCase().includes(searchQ) ||
        maj.toLowerCase().includes(searchQ) ||
        s.nationality.toLowerCase().includes(searchQ)
      );
    });

    const rawPage = req.query.page ? Number(req.query.page) : 0;
    const rawLimit = req.query.limit ? Number(req.query.limit) : 24;
    if (Number.isInteger(rawPage) && rawPage >= 1) {
      const limit = Math.min(100, Math.max(6, Number.isInteger(rawLimit) ? rawLimit : 24));
      const total = filtered.length;
      const totalPages = Math.max(1, Math.ceil(total / limit));
      const page = Math.min(rawPage, totalPages);
      const start = (page - 1) * limit;
      return res.json({
        students: filtered.slice(start, start + limit),
        total,
        page,
        limit,
        totalPages,
        trashCount: trashCountRows.length,
        counts: {
          all: visibleItems.length,
          needToApply: needToApplyCount,
          applied: appliedCount,
        },
        filters: {
          universities: distinctUniversities,
          majors: distinctMajors,
        },
      });
    }

    return res.json({
      students: filtered,
      total: filtered.length,
      trashCount: trashCountRows.length,
      counts: {
        all: visibleItems.length,
        needToApply: needToApplyCount,
        applied: appliedCount,
      },
      filters: {
        universities: distinctUniversities,
        majors: distinctMajors,
      },
    });
  });

  app.post('/api/students', requireAuth, async (req, res) => {
    const parsed = CreateStudentSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid student save payload.',
      });
    }

    const data = parsed.data;
    const fields = data.fields as ResolvedFieldsMap;

    const { uniRow, majorRow } = await resolveUniversityAndMajor({
      universityId: data.universityId,
      newUniversityName: data.newUniversityName,
      majorId: data.majorId,
      newMajorName: data.newMajorName,
    });

    if (!uniRow || !majorRow) {
      return res.status(400).json({
        error: 'Please select or enter both a target University and Major.',
      });
    }

    const surname = fieldVal(fields, 'surname');
    const givenName = fieldVal(fields, 'givenName');
    const fullName = [surname, givenName].filter(Boolean).join(' ') || 'UNNAMED STUDENT';
    const passportNum = fieldVal(fields, 'passportNumber');
    const dobVal = fieldVal(fields, 'dateOfBirth');

    const keepPhotoOnly = getRuntimeCrmConfig().aiEngine.keepPhotoOnlyAfterSave !== false;
    const detectedPhotoDoc = pickBestStudentPhotoDoc(
      data.documents,
      data.portfolioProfile?.photoStorageKey
    );
    const resolvedPhotoStorageKey =
      detectedPhotoDoc?.storageKey || data.portfolioProfile?.photoStorageKey || '';

    const docsToPersist = keepPhotoOnly
      ? detectedPhotoDoc
        ? [detectedPhotoDoc]
        : []
      : data.documents;
    const keysToDeleteAfterSave = keepPhotoOnly
      ? data.documents
          .filter((d) => d.storageKey && d.storageKey !== resolvedPhotoStorageKey)
          .map((d) => d.storageKey)
      : [];

    // Merge into an existing student if mergeStudentId was explicitly selected from Duplicate Guard
    if (data.mergeStudentId) {
      const existingRows = await db
        .select()
        .from(students)
        .where(and(eq(students.id, data.mergeStudentId), isNull(students.deletedAt)))
        .limit(1);
      if (!existingRows[0]) {
        return res.status(404).json({ error: 'Target student for merge not found.' });
      }
      const cur = existingRows[0];
      const existingResolvedJson = (cur.resolvedFieldsJson || {}) as Record<string, unknown>;
      const existingExt = (existingResolvedJson._portfolioProfile || {}) as Partial<PortfolioExtendedProfile>;
      const nextPhotoKey =
        resolvedPhotoStorageKey || existingExt.photoStorageKey || '';

      const mergedResolvedJson: Record<string, unknown> = {
        ...existingResolvedJson,
        ...fields,
        _portfolioProfile: {
          ...existingExt,
          ...(data.portfolioProfile || {}),
          photoStorageKey: nextPhotoKey,
          _autoSyncedFromDocs: true,
        },
      };

      const curAddr = decryptSecret(cur.addressEncrypted);
      const curFatherId = decryptSecret(cur.fatherIdEncrypted);
      const curMotherId = decryptSecret(cur.motherIdEncrypted);

      await db
        .update(students)
        .set({
          passportNumber: passportNum || cur.passportNumber,
          surname: surname || cur.surname,
          givenName: givenName || cur.givenName,
          fullName: fullName !== 'UNNAMED STUDENT' ? fullName : cur.fullName,
          nationality: fieldVal(fields, 'nationality') || cur.nationality,
          placeOfBirth: fieldVal(fields, 'placeOfBirth') || cur.placeOfBirth,
          dateOfBirth: dobVal || cur.dateOfBirth,
          passportIssueDate: fieldVal(fields, 'passportIssueDate') || cur.passportIssueDate,
          passportExpiryDate: fieldVal(fields, 'passportExpiryDate') || cur.passportExpiryDate,
          phone: fieldVal(fields, 'phone') || cur.phone,
          email: fieldVal(fields, 'email') || cur.email,
          addressEncrypted: encryptSecret(fieldVal(fields, 'address') || curAddr),
          fatherName: fieldVal(fields, 'fatherName') || cur.fatherName,
          fatherDob: fieldVal(fields, 'fatherDob') || cur.fatherDob,
          fatherIdEncrypted: encryptSecret(fieldVal(fields, 'fatherIdOrPassport') || curFatherId),
          motherName: fieldVal(fields, 'motherName') || cur.motherName,
          motherDob: fieldVal(fields, 'motherDob') || cur.motherDob,
          motherIdEncrypted: encryptSecret(fieldVal(fields, 'motherIdOrPassport') || curMotherId),
          institutionName: fieldVal(fields, 'institutionName') || cur.institutionName,
          subjectMajor: fieldVal(fields, 'subjectMajor') || cur.subjectMajor,
          educationDuration: fieldVal(fields, 'duration') || cur.educationDuration,
          resolvedFieldsJson: mergedResolvedJson,
          updatedAt: new Date(),
        })
        .where(eq(students.id, cur.id));

      if (docsToPersist.length > 0) {
        await db.insert(studentDocuments).values(
          docsToPersist.map((doc) => ({
            studentId: cur.id,
            fileName: doc.fileName,
            mimeType: doc.mimeType,
            fileSizeBytes: doc.fileSizeBytes,
            documentType: doc.documentType,
            storageKey: doc.storageKey,
          }))
        );
      }

      if (keysToDeleteAfterSave.length > 0) {
        void Promise.all(
          keysToDeleteAfterSave.map((k) => fileStorage.deleteObject(k).catch(() => {}))
        );
      }

      const existingApp = await db
        .select()
        .from(applications)
        .where(
          and(
            eq(applications.studentId, cur.id),
            eq(applications.universityId, uniRow.id),
            eq(applications.majorId, majorRow.id)
          )
        )
        .limit(1);

      let applicationId = existingApp[0]?.id;
      if (!applicationId) {
        const [newApp] = await db
          .insert(applications)
          .values({
            studentId: cur.id,
            universityId: uniRow.id,
            majorId: majorRow.id,
            universityName: uniRow.name,
            majorName: majorRow.name,
            status: 'Draft',
            portalUrl: data.portalUrl || uniRow.defaultPortalUrl || '',
            portalUsernameEncrypted: encryptSecret(data.portalUsername),
            portalPasswordEncrypted: encryptSecret(data.portalPassword),
          })
          .returning();
        applicationId = newApp.id;
      }

      await writeAuditLog({
        actorUid: req.staffUser!.uid,
        actorEmail: req.staffUser!.email,
        action: 'STUDENT_MERGED',
        entityType: 'student',
        entityId: String(cur.id),
        details: `Merged scan into ${fullName} (${passportNum || 'No Passport'}) -> ${uniRow.name}`,
      });

      return res.status(200).json({
        studentId: cur.id,
        applicationId,
        merged: true,
        purgedHeavyDocsCount: keysToDeleteAfterSave.length,
      });
    }

    // Duplicate Passport / Name+DOB Guard before inserting a new student
    if (!data.allowDuplicate) {
      const duplicate = await findDuplicateStudent({
        passportNumber: passportNum,
        fullName,
        dateOfBirth: dobVal,
      });
      if (duplicate) {
        return res.status(409).json({
          code: 'DUPLICATE_STUDENT',
          error:
            duplicate.matchReason === 'passport'
              ? `A student portfolio with passport "${duplicate.passportNumber}" already exists (${duplicate.fullName}).`
              : `A student portfolio for "${duplicate.fullName}" (DOB ${duplicate.dateOfBirth}) already exists.`,
          duplicateStudent: duplicate,
        });
      }
    }

    const resolvedJsonPayload: Record<string, unknown> = {
      ...fields,
      ...(data.portfolioProfile || resolvedPhotoStorageKey
        ? {
            _portfolioProfile: {
              ...(data.portfolioProfile || {}),
              photoStorageKey: resolvedPhotoStorageKey,
              _autoSyncedFromDocs: true,
              _photoOnlyStorageMode: keepPhotoOnly,
            },
          }
        : {}),
    };

    const [createdStudent] = await db
      .insert(students)
      .values({
        passportNumber: passportNum,
        surname,
        givenName,
        fullName,
        nationality: fieldVal(fields, 'nationality'),
        placeOfBirth: fieldVal(fields, 'placeOfBirth'),
        dateOfBirth: dobVal,
        passportIssueDate: fieldVal(fields, 'passportIssueDate'),
        passportExpiryDate: fieldVal(fields, 'passportExpiryDate'),
        phone: fieldVal(fields, 'phone'),
        email: fieldVal(fields, 'email'),
        addressEncrypted: encryptSecret(fieldVal(fields, 'address')),
        fatherName: fieldVal(fields, 'fatherName'),
        fatherDob: fieldVal(fields, 'fatherDob'),
        fatherIdEncrypted: encryptSecret(fieldVal(fields, 'fatherIdOrPassport')),
        motherName: fieldVal(fields, 'motherName'),
        motherDob: fieldVal(fields, 'motherDob'),
        motherIdEncrypted: encryptSecret(fieldVal(fields, 'motherIdOrPassport')),
        institutionName: fieldVal(fields, 'institutionName'),
        subjectMajor: fieldVal(fields, 'subjectMajor'),
        educationLevel: '',
        educationDuration: fieldVal(fields, 'duration'),
        resolvedFieldsJson: resolvedJsonPayload,
        createdByUid: req.staffUser!.uid,
      })
      .returning();

    if (docsToPersist.length > 0) {
      await db.insert(studentDocuments).values(
        docsToPersist.map((doc) => ({
          studentId: createdStudent.id,
          fileName: doc.fileName,
          mimeType: doc.mimeType,
          fileSizeBytes: doc.fileSizeBytes,
          documentType: doc.documentType,
          storageKey: doc.storageKey,
        }))
      );
    }

    // Delete heavy scan files immediately when Photo+Text Only Storage Mode is ON
    if (keysToDeleteAfterSave.length > 0) {
      void Promise.all(
        keysToDeleteAfterSave.map((k) => fileStorage.deleteObject(k).catch(() => {}))
      );
    }

    const portalUrl = data.portalUrl || uniRow.defaultPortalUrl || '';
    const [createdApp] = await db
      .insert(applications)
      .values({
        studentId: createdStudent.id,
        universityId: uniRow.id,
        majorId: majorRow.id,
        universityName: uniRow.name,
        majorName: majorRow.name,
        status: 'Draft',
        portalUrl,
        portalUsernameEncrypted: encryptSecret(data.portalUsername),
        portalPasswordEncrypted: encryptSecret(data.portalPassword),
      })
      .returning();

    await writeAuditLog({
      actorUid: req.staffUser!.uid,
      actorEmail: req.staffUser!.email,
      action: 'STUDENT_CREATED',
      entityType: 'student',
      entityId: String(createdStudent.id),
      details: `Created portfolio for ${fullName} (${createdStudent.passportNumber || 'No Passport'}) -> ${uniRow.name} / ${majorRow.name}${
        keepPhotoOnly && keysToDeleteAfterSave.length > 0
          ? ` (Photo+Text mode: deleted ${keysToDeleteAfterSave.length} raw scan file(s))`
          : ''
      }`,
    });

    return res.status(201).json({
      studentId: createdStudent.id,
      applicationId: createdApp.id,
      purgedHeavyDocsCount: keysToDeleteAfterSave.length,
    });
  });

  app.get('/api/students/:id', requireAuth, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid student ID.' });
    }

    const found = await db
      .select()
      .from(students)
      .where(and(eq(students.id, id), isNull(students.deletedAt)))
      .limit(1);
    if (found.length === 0) {
      return res.status(404).json({ error: 'Student portfolio not found.' });
    }

    const s = found[0];
    const [docs, apps, logs, allUnis, allOfflineForms] = await Promise.all([
      db
        .select()
        .from(studentDocuments)
        .where(eq(studentDocuments.studentId, id))
        .orderBy(desc(studentDocuments.createdAt)),
      db
        .select()
        .from(applications)
        .where(eq(applications.studentId, id))
        .orderBy(desc(applications.createdAt)),
      db
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.entityId, String(id)))
        .orderBy(desc(auditLogs.createdAt))
        .limit(25),
      db.select().from(universities),
      db
        .select({
          id: universityOfflineForms.id,
          universityId: universityOfflineForms.universityId,
          universityName: universityOfflineForms.universityName,
        })
        .from(universityOfflineForms)
        .where(isNull(universityOfflineForms.deletedAt)),
    ]);

    const uniById = new Map(allUnis.map((u) => [u.id, u]));
    const decryptedAddress = decryptSecret(s.addressEncrypted);
    const decryptedFatherId = decryptSecret(s.fatherIdEncrypted);
    const decryptedMotherId = decryptSecret(s.motherIdEncrypted);
    const profileExt = buildPortfolioProfileFromStudent(s, {
      address: decryptedAddress,
      fatherIdOrPassport: decryptedFatherId,
      motherIdOrPassport: decryptedMotherId,
    });
    const combinedFullName =
      [s.surname, s.givenName].filter(Boolean).join(' ') || s.fullName;

    const rawResolvedJson = (s.resolvedFieldsJson || {}) as Record<string, unknown>;
    const storedExt = (rawResolvedJson._portfolioProfile || {}) as Record<string, unknown>;
    const hasFormOrCv = docs.some(
      (d) =>
        d.documentType === 'Application Form' ||
        isResumeOrCvFilename(d.fileName)
    );
    const missingKeyFormFields =
      !profileExt.gender ||
      !profileExt.religion ||
      !profileExt.maritalStatus ||
      !profileExt.educationHistory[1]?.universityName;
    const needsDocumentSync = Boolean(
      !storedExt._autoSyncedFromDocs && hasFormOrCv && missingKeyFormFields
    );

    const effectiveAddress =
      decryptedAddress.trim() ||
      buildFallbackAddressFromBirthplace(s.placeOfBirth, profileExt.country || s.nationality).address;

    return res.json({
      student: {
        id: s.id,
        passportNumber: s.passportNumber,
        surname: s.surname,
        givenName: s.givenName,
        fullName: s.fullName || combinedFullName,
        gender: profileExt.gender,
        religion: profileExt.religion,
        maritalStatus: profileExt.maritalStatus,
        nationality: s.nationality,
        country: profileExt.country,
        currentOccupation: profileExt.currentOccupation,
        drugHistory: profileExt.drugHistory || 'NO',
        physicalStatus: profileExt.physicalStatus || 'HEALTHY',
        placeOfBirth: s.placeOfBirth,
        dateOfBirth: s.dateOfBirth,
        passportIssueDate: s.passportIssueDate,
        passportExpiryDate: s.passportExpiryDate,
        phone: s.phone,
        email: s.email,
        address: effectiveAddress,
        addressCountry: profileExt.addressCountry,
        addressProvince: profileExt.addressProvince || '',
        addressCity: profileExt.addressCity,
        addressZip: profileExt.addressZip,
        fatherName: s.fatherName,
        fatherDob: s.fatherDob,
        fatherIdOrPassport: decryptedFatherId,
        motherName: s.motherName,
        motherDob: s.motherDob,
        motherIdOrPassport: decryptedMotherId,
        institutionName: s.institutionName,
        subjectMajor: s.subjectMajor,
        educationLevel: s.educationLevel,
        educationDuration: s.educationDuration,
        educationHistory: profileExt.educationHistory,
        familyMembers: profileExt.familyMembers,
        referee: profileExt.referee,
        financialSupport: profileExt.financialSupport,
        documentValidity: profileExt.documentValidity || [],
        englishProficiency: profileExt.englishProficiency,
        cscaScoreReport: profileExt.cscaScoreReport,
        studentInChina: profileExt.studentInChina || 'no',
        chineseStudyCertificate: profileExt.chineseStudyCertificate,
        chineseVisa: profileExt.chineseVisa,
        photoStorageKey: (() => {
          const picked = pickBestStudentPhotoDoc(docs, profileExt.photoStorageKey);
          return picked ? picked.storageKey : '';
        })(),
        photoUrl: (() => {
          const picked = pickBestStudentPhotoDoc(docs, profileExt.photoStorageKey);
          return picked
            ? `/api/documents/file?key=${encodeURIComponent(picked.storageKey)}`
            : '';
        })(),
        resolvedFields: s.resolvedFieldsJson as ResolvedFieldsMap,
        documents: docs.map((d) => ({
          id: d.id,
          studentId: d.studentId,
          fileName: d.fileName,
          mimeType: d.mimeType,
          fileSizeBytes: d.fileSizeBytes,
          documentType: d.documentType,
          storageKey: d.storageKey,
          previewUrl: `/api/documents/file?key=${encodeURIComponent(d.storageKey)}`,
          createdAt: d.createdAt.toISOString(),
        })),
        applications: apps.map((a) => {
          const uni = uniById.get(a.universityId);
          const matchedForms = findMatchingOfflineFormsForUniversity(
            allOfflineForms,
            a.universityId,
            a.universityName
          );
          return {
            id: a.id,
            studentId: a.studentId,
            universityId: a.universityId,
            majorId: a.majorId,
            universityName: a.universityName,
            majorName: a.majorName,
            status: a.status as ApplicationStatus,
            portalUrl: a.portalUrl || uni?.defaultPortalUrl || '',
            hasCredentials: Boolean(
              a.portalUsernameEncrypted ||
                a.portalPasswordEncrypted ||
                uni?.defaultUsernameEncrypted ||
                uni?.defaultPasswordEncrypted
            ),
            hasOfflineForms: matchedForms.length > 0,
            offlineFormsCount: matchedForms.length,
            appliedAt: a.appliedAt ? a.appliedAt.toISOString() : null,
            createdAt: a.createdAt.toISOString(),
            updatedAt: a.updatedAt.toISOString(),
          };
        }),
        auditLogs: logs.map((l) => ({
          ...l,
          createdAt: l.createdAt.toISOString(),
        })),
        needsDocumentSync,
        createdAt: s.createdAt.toISOString(),
        updatedAt: s.updatedAt.toISOString(),
      },
    });
  });

  app.patch('/api/students/:id', requireAuth, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid student ID.' });
    }
    const parsed = UpdateStudentSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid update payload.' });
    }

    const existing = await db
      .select()
      .from(students)
      .where(and(eq(students.id, id), isNull(students.deletedAt)))
      .limit(1);
    if (!existing[0]) {
      return res.status(404).json({ error: 'Student not found.' });
    }

    const cur = existing[0];
    const d = parsed.data;
    const nextGiven = d.givenName ?? cur.givenName;
    const nextSurname = d.surname ?? cur.surname;
    const nextFullName =
      d.fullName !== undefined && d.fullName.trim()
        ? d.fullName.trim()
        : [nextSurname, nextGiven].filter(Boolean).join(' ') || cur.fullName;

    const currentExt = buildPortfolioProfileFromStudent(cur, {
      address: decryptSecret(cur.addressEncrypted),
      fatherIdOrPassport: decryptSecret(cur.fatherIdEncrypted),
      motherIdOrPassport: decryptSecret(cur.motherIdEncrypted),
    });

    const nextEduHistory =
      d.educationHistory && d.educationHistory.length > 0
        ? d.educationHistory
        : currentExt.educationHistory;
    const nextFamily =
      d.familyMembers && d.familyMembers.length > 0
        ? d.familyMembers
        : currentExt.familyMembers;

    const seniorRow = nextEduHistory[0];
    const fatherRow = nextFamily.find((m) => m.relation.toUpperCase() === 'FATHER') || nextFamily[0];
    const motherRow = nextFamily.find((m) => m.relation.toUpperCase() === 'MOTHER') || nextFamily[1];

    const nextFatherName = d.fatherName ?? fatherRow?.name ?? cur.fatherName;
    const nextFatherDob = d.fatherDob ?? fatherRow?.dateOfBirth ?? cur.fatherDob;
    const nextFatherId =
      d.fatherIdOrPassport ?? fatherRow?.idOrPassportNumber;

    const nextMotherName = d.motherName ?? motherRow?.name ?? cur.motherName;
    const nextMotherDob = d.motherDob ?? motherRow?.dateOfBirth ?? cur.motherDob;
    const nextMotherId =
      d.motherIdOrPassport ?? motherRow?.idOrPassportNumber;

    const nextInstitution = d.institutionName ?? seniorRow?.universityName ?? cur.institutionName;
    const nextMajor = d.subjectMajor ?? seniorRow?.major ?? cur.subjectMajor;
    const nextDuration = d.educationDuration ?? seniorRow?.studyDuration ?? cur.educationDuration;

    const baseFin = d.financialSupport ?? currentExt.financialSupport;
    const savedFinRelation = (baseFin?.relation || 'FATHER').trim().toUpperCase() || 'FATHER';
    const nextFinancialSupport: FinancialSupportProfile =
      savedFinRelation === 'FATHER'
        ? {
            supporterName: nextFatherName || baseFin?.supporterName || '',
            relation: 'FATHER',
            occupation: fatherRow?.occupation || baseFin?.occupation || '',
            workUnit: fatherRow?.organization || baseFin?.workUnit || '',
            phone: fatherRow?.phone || baseFin?.phone || d.phone || cur.phone || '',
            email: fatherRow?.email || baseFin?.email || d.email || cur.email || '',
            address:
              fatherRow?.address ||
              baseFin?.address ||
              d.address ||
              decryptSecret(cur.addressEncrypted) ||
              '',
          }
        : {
            supporterName: baseFin?.supporterName || nextFatherName || '',
            relation: savedFinRelation,
            occupation: baseFin?.occupation || '',
            workUnit: baseFin?.workUnit || '',
            phone: baseFin?.phone || '',
            email: baseFin?.email || '',
            address: baseFin?.address || '',
          };

    const todayIso = getTodayIsoDate();
    const compCfgPatch = getRuntimeCrmConfig().compliance;
    const nextDocumentValidity: DocumentValidityRecord[] | undefined =
      d.documentValidity !== undefined
        ? d.documentValidity.map((rec) =>
            evaluateDocumentValidity({
              docKind: rec.docKind,
              fileName: rec.fileName || '',
              issueDate: rec.issueDate || null,
              expiryDate: rec.expiryDate || null,
              validityMonths: rec.validityMonths ?? null,
              alertMonths:
                rec.docKind === 'non_criminal'
                  ? compCfgPatch.nonCriminalAlertMonths
                  : compCfgPatch.medicalAlertMonths,
              referenceDateIso: todayIso,
            })
          )
        : currentExt.documentValidity;

    const nextEnglishProficiency: EnglishProficiencyRecord | undefined =
      d.englishProficiency === null
        ? undefined
        : d.englishProficiency !== undefined
        ? normalizeEnglishProficiencyRecord(
            d.englishProficiency as unknown as Record<string, unknown>,
            d.englishProficiency.sourceFileName
          ) ?? undefined
        : currentExt.englishProficiency;

    const nextCscaScoreReport: CscaScoreReportRecord | undefined =
      d.cscaScoreReport === null
        ? undefined
        : d.cscaScoreReport !== undefined
        ? normalizeCscaScoreReportRecord(
            d.cscaScoreReport as unknown as Record<string, unknown>,
            d.cscaScoreReport.sourceFileName
          ) ?? undefined
        : currentExt.cscaScoreReport;

    const nextChineseStudyCertificate: ChineseStudyCertificateRecord | undefined =
      d.chineseStudyCertificate === null
        ? undefined
        : d.chineseStudyCertificate !== undefined
        ? normalizeChineseStudyCertificateRecord(
            d.chineseStudyCertificate as unknown as Record<string, unknown>,
            d.chineseStudyCertificate.sourceFileName
          ) ?? undefined
        : currentExt.chineseStudyCertificate;

    const nextChineseVisa: ChineseVisaRecord | undefined =
      d.chineseVisa === null
        ? undefined
        : d.chineseVisa !== undefined
        ? normalizeChineseVisaRecord(
            d.chineseVisa as unknown as Record<string, unknown>,
            d.chineseVisa.sourceFileName
          ) ?? undefined
        : currentExt.chineseVisa;

    const nextStudentInChina: StudentInChinaStatus =
      d.studentInChina !== undefined
        ? d.studentInChina
        : nextChineseStudyCertificate || nextChineseVisa
        ? 'yes'
        : currentExt.studentInChina || 'no';

    const nextExtProfile: PortfolioExtendedProfile = {
      gender: d.gender ?? currentExt.gender,
      religion: d.religion ?? currentExt.religion,
      maritalStatus: d.maritalStatus ?? currentExt.maritalStatus,
      country: d.country ?? currentExt.country,
      currentOccupation: d.currentOccupation ?? currentExt.currentOccupation,
      drugHistory: d.drugHistory ?? currentExt.drugHistory ?? 'NO',
      physicalStatus: d.physicalStatus ?? currentExt.physicalStatus ?? 'HEALTHY',
      addressCountry: d.addressCountry ?? currentExt.addressCountry,
      addressProvince: d.addressProvince ?? currentExt.addressProvince ?? '',
      addressCity: d.addressCity ?? currentExt.addressCity,
      addressZip: d.addressZip ?? currentExt.addressZip,
      educationHistory: nextEduHistory,
      familyMembers: nextFamily,
      referee: d.referee ?? currentExt.referee ?? { ...(getRuntimeCrmConfig().referee || DEFAULT_REFEREE_PROFILE) },
      financialSupport: nextFinancialSupport,
      ...(nextDocumentValidity && nextDocumentValidity.length > 0
        ? { documentValidity: nextDocumentValidity }
        : {}),
      ...(nextEnglishProficiency ? { englishProficiency: nextEnglishProficiency } : {}),
      ...(nextCscaScoreReport ? { cscaScoreReport: nextCscaScoreReport } : {}),
      studentInChina: nextStudentInChina,
      ...(nextChineseStudyCertificate
        ? { chineseStudyCertificate: nextChineseStudyCertificate }
        : {}),
      ...(nextChineseVisa ? { chineseVisa: nextChineseVisa } : {}),
      photoStorageKey: d.photoStorageKey ?? currentExt.photoStorageKey ?? '',
    };

    const existingResolvedJson = (cur.resolvedFieldsJson || {}) as Record<string, unknown>;
    const updatedResolvedJson = {
      ...existingResolvedJson,
      _portfolioProfile: {
        ...nextExtProfile,
        _autoSyncedFromDocs: true,
      },
    };

    await db
      .update(students)
      .set({
        passportNumber: d.passportNumber ?? cur.passportNumber,
        surname: nextSurname,
        givenName: nextGiven,
        fullName: nextFullName,
        nationality: d.nationality ?? cur.nationality,
        placeOfBirth: d.placeOfBirth ?? cur.placeOfBirth,
        dateOfBirth: d.dateOfBirth ?? cur.dateOfBirth,
        passportIssueDate: d.passportIssueDate ?? cur.passportIssueDate,
        passportExpiryDate: d.passportExpiryDate ?? cur.passportExpiryDate,
        phone: d.phone ?? cur.phone,
        email: d.email ?? cur.email,
        addressEncrypted:
          d.address !== undefined ? encryptSecret(d.address) : cur.addressEncrypted,
        fatherName: nextFatherName,
        fatherDob: nextFatherDob,
        fatherIdEncrypted:
          nextFatherId !== undefined ? encryptSecret(nextFatherId) : cur.fatherIdEncrypted,
        motherName: nextMotherName,
        motherDob: nextMotherDob,
        motherIdEncrypted:
          nextMotherId !== undefined ? encryptSecret(nextMotherId) : cur.motherIdEncrypted,
        institutionName: nextInstitution,
        subjectMajor: nextMajor,
        educationLevel: d.educationLevel ?? cur.educationLevel,
        educationDuration: nextDuration,
        resolvedFieldsJson: updatedResolvedJson,
        updatedAt: new Date(),
      })
      .where(eq(students.id, id));

    await writeAuditLog({
      actorUid: req.staffUser!.uid,
      actorEmail: req.staffUser!.email,
      action: 'STUDENT_UPDATED',
      entityType: 'student',
      entityId: String(id),
      details: `Updated fields: ${Object.keys(d).join(', ')}`,
    });

    return res.json({ ok: true });
  });

  // Upload or replace Student Profile Photo (used automatically in CRM Profile Pic & Offline Forms)
  app.post(
    '/api/students/:id/photo',
    requireAuth,
    (req, res, next) => {
      upload.single('photo')(req, res, (err: unknown) => {
        if (err) {
          return res.status(400).json({
            error: err instanceof Error ? err.message : 'Photo upload failed.',
          });
        }
        next();
      });
    },
    async (req, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'Invalid student ID.' });
      }
      const file = req.file;
      if (!file) {
        return res.status(400).json({ error: 'Please choose an image file (JPG, PNG, or WEBP).' });
      }
      const ext = path.extname(file.originalname).toLowerCase() || '.jpg';
      if (!['.jpg', '.jpeg', '.png', '.webp'].includes(ext) || !file.mimetype.startsWith('image/')) {
        return res.status(400).json({ error: 'Only JPG, PNG, or WEBP photos are supported.' });
      }
      const av = await scanFileForViruses(file.buffer, file.originalname);
      if (!av.clean) {
        return res.status(400).json({ error: av.reason || 'Rejected photo upload.' });
      }

      const existing = await db
        .select()
        .from(students)
        .where(and(eq(students.id, id), isNull(students.deletedAt)))
        .limit(1);
      if (!existing[0]) {
        return res.status(404).json({ error: 'Student not found.' });
      }
      const cur = existing[0];

      const stored = await fileStorage.putObject(
        file.buffer,
        `Student_Photo_${id}${ext}`,
        'student-photos'
      );

      await db.insert(studentDocuments).values({
        studentId: id,
        fileName: `Student_Photo${ext}`,
        mimeType: file.mimetype,
        fileSizeBytes: file.size,
        documentType: 'Student Photo',
        storageKey: stored.storageKey,
      });

      const currentExt = buildPortfolioProfileFromStudent(cur, {
        address: decryptSecret(cur.addressEncrypted),
        fatherIdOrPassport: decryptSecret(cur.fatherIdEncrypted),
        motherIdOrPassport: decryptSecret(cur.motherIdEncrypted),
      });
      const existingResolvedJson = (cur.resolvedFieldsJson || {}) as Record<string, unknown>;
      await db
        .update(students)
        .set({
          resolvedFieldsJson: {
            ...existingResolvedJson,
            _portfolioProfile: {
              ...currentExt,
              photoStorageKey: stored.storageKey,
            },
          },
          updatedAt: new Date(),
        })
        .where(eq(students.id, id));

      await writeAuditLog({
        actorUid: req.staffUser!.uid,
        actorEmail: req.staffUser!.email,
        action: 'STUDENT_PHOTO_UPDATED',
        entityType: 'student',
        entityId: String(id),
        details: `Updated profile photo for ${cur.fullName} (${file.originalname})`,
      });

      return res.json({
        ok: true,
        photoStorageKey: stored.storageKey,
        photoUrl: `/api/documents/file?key=${encodeURIComponent(stored.storageKey)}`,
      });
    }
  );

  // Clear Student Profile Photo
  app.delete('/api/students/:id/photo', requireAuth, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid student ID.' });
    }
    const existing = await db
      .select()
      .from(students)
      .where(and(eq(students.id, id), isNull(students.deletedAt)))
      .limit(1);
    if (!existing[0]) {
      return res.status(404).json({ error: 'Student not found.' });
    }
    const cur = existing[0];
    const currentExt = buildPortfolioProfileFromStudent(cur, {
      address: decryptSecret(cur.addressEncrypted),
      fatherIdOrPassport: decryptSecret(cur.fatherIdEncrypted),
      motherIdOrPassport: decryptSecret(cur.motherIdEncrypted),
    });
    const existingResolvedJson = (cur.resolvedFieldsJson || {}) as Record<string, unknown>;
    await db
      .update(students)
      .set({
        resolvedFieldsJson: {
          ...existingResolvedJson,
          _portfolioProfile: {
            ...currentExt,
            photoStorageKey: '__NONE__',
          },
        },
        updatedAt: new Date(),
      })
      .where(eq(students.id, id));

    return res.json({ ok: true });
  });

  // Soft-delete multiple students into 30-day Trash (pass ?permanent=true to purge immediately)
  app.post('/api/students/delete-bundle', requireAuth, async (req, res) => {
    const schema = z.object({
      studentIds: z.array(z.number().int().positive()).min(1).max(250),
      permanent: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Valid studentIds array is required.' });
    }

    const foundStudents = await db
      .select()
      .from(students)
      .where(inArray(students.id, parsed.data.studentIds));

    if (foundStudents.length === 0) {
      return res.status(404).json({ error: 'No matching students found.' });
    }

    const idsToDelete = foundStudents.map((s) => s.id);
    const permanent = parsed.data.permanent === true || req.query.permanent === 'true';

    if (permanent) {
      await permanentlyPurgeStudents(idsToDelete);
    } else {
      await db
        .update(students)
        .set({ deletedAt: new Date(), deletedByUid: req.staffUser!.uid })
        .where(inArray(students.id, idsToDelete));
    }

    await writeAuditLog({
      actorUid: req.staffUser!.uid,
      actorEmail: req.staffUser!.email,
      action: permanent ? 'STUDENTS_PERMANENT_DELETED' : 'STUDENTS_MOVED_TO_TRASH',
      entityType: 'student',
      entityId: idsToDelete.join(','),
      details: `${permanent ? 'Permanently deleted' : 'Moved to Trash (30d)'} ${foundStudents.length} student file(s): ${foundStudents
        .map((s) => s.fullName)
        .slice(0, 5)
        .join(', ')}${foundStudents.length > 5 ? '...' : ''}`,
    });

    return res.json({ ok: true, deletedIds: idsToDelete, softDeleted: !permanent });
  });

  // Soft-delete single student into 30-day Trash (pass ?permanent=true to purge immediately)
  app.delete('/api/students/:id', requireAuth, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid student ID.' });
    }

    const existing = await db.select().from(students).where(eq(students.id, id)).limit(1);
    if (!existing[0]) {
      return res.status(404).json({ error: 'Student not found.' });
    }
    const target = existing[0];
    const permanent = req.query.permanent === 'true';

    if (permanent) {
      await permanentlyPurgeStudents([id]);
    } else {
      await db
        .update(students)
        .set({ deletedAt: new Date(), deletedByUid: req.staffUser!.uid })
        .where(eq(students.id, id));
    }

    await writeAuditLog({
      actorUid: req.staffUser!.uid,
      actorEmail: req.staffUser!.email,
      action: permanent ? 'STUDENT_PERMANENT_DELETED' : 'STUDENT_MOVED_TO_TRASH',
      entityType: 'student',
      entityId: String(id),
      details: `${permanent ? 'Permanently deleted' : 'Moved to Trash (30d)'} student file: ${target.fullName} (${target.passportNumber || 'NO PASSPORT'})`,
    });

    return res.json({ ok: true, deletedId: id, softDeleted: !permanent });
  });

  // Re-extract personal, address, education, and family details from archived Application Form / CV / Passport
  app.post('/api/students/:id/sync-from-documents', requireAuth, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid student ID.' });
    }

    const existing = await db
      .select()
      .from(students)
      .where(and(eq(students.id, id), isNull(students.deletedAt)))
      .limit(1);
    if (!existing[0]) {
      return res.status(404).json({ error: 'Student not found.' });
    }

    const cur = existing[0];
    const docs = await db
      .select()
      .from(studentDocuments)
      .where(eq(studentDocuments.studentId, id));

    const targetDocs = docs.filter(
      (d) =>
        d.documentType === 'Application Form' ||
        isResumeOrCvFilename(d.fileName) ||
        d.documentType === 'Passport' ||
        d.documentType === 'Certificate' ||
        d.documentType === 'Transcript' ||
        isMedicalFilename(d.fileName) ||
        isNonCriminalFilename(d.fileName) ||
        isEnglishProficiencyFilename(d.fileName) ||
        isCscaScoreFilename(d.fileName) ||
        isChineseStudyCertificateFilename(d.fileName) ||
        isChineseVisaFilename(d.fileName)
    );

    const upperTrim = (val: unknown): string =>
      typeof val === 'string' && val.trim() ? val.trim().replace(/\s+/g, ' ').toUpperCase() : '';

    const decryptedAddress = decryptSecret(cur.addressEncrypted);
    const decryptedFatherId = decryptSecret(cur.fatherIdEncrypted);
    const decryptedMotherId = decryptSecret(cur.motherIdEncrypted);
    const currentExt = buildPortfolioProfileFromStudent(cur, {
      address: decryptedAddress,
      fatherIdOrPassport: decryptedFatherId,
      motherIdOrPassport: decryptedMotherId,
    });

    const extractor = createMultimodalExtractor();

    // Order Application Form first, then CV/Resume, then Passport, then Certificate/Transcript
    const orderedDocs = [...targetDocs].sort((a, b) => {
      const rank = (d: typeof a) =>
        d.documentType === 'Application Form'
          ? 0
          : isResumeOrCvFilename(d.fileName)
          ? 1
          : d.documentType === 'Passport'
          ? 2
          : 3;
      return rank(a) - rank(b);
    });

    const extractedByDoc: Array<{ doc: typeof orderedDocs[number]; raw: Record<string, unknown> }> = [];
    await Promise.allSettled(
      orderedDocs.map(async (d, idx) => {
        try {
          const buf = await fileStorage.getObject(d.storageKey);
          const docType: DocumentType = VALID_DOC_TYPE_SET.has(d.documentType)
            ? (d.documentType as DocumentType)
            : 'Other';
          const payload: DocumentInputPayload = {
            tempId: String(d.id),
            fileName: d.fileName,
            mimeType: d.mimeType || 'application/octet-stream',
            buffer: buf,
            requestedType: docType,
          };
          const raw = await extractor.extractPrimaryDocument(payload, docType);
          if (raw && typeof raw === 'object') {
            extractedByDoc[idx] = { doc: d, raw };
          }
        } catch (err) {
          console.warn(`Sync document extraction skipped for ${d.fileName}:`, err);
        }
      })
    );

    const validExtractions = extractedByDoc.filter(Boolean);
    const formOrCvExtractions = validExtractions.filter(
      (e) => e.doc.documentType === 'Application Form' || isResumeOrCvFilename(e.doc.fileName)
    );
    const passportExtraction = validExtractions.find((e) => e.doc.documentType === 'Passport');
    const eduExtractions = validExtractions.filter(
      (e) => e.doc.documentType === 'Certificate' || e.doc.documentType === 'Transcript'
    );

    const pickFromDocs = (key: string): string => {
      for (const item of formOrCvExtractions) {
        const val = upperTrim(item.raw[key]);
        if (val) return val;
      }
      return '';
    };

    const pRaw = (passportExtraction?.raw || {}) as PassportVisualExtraction;
    const pMrz =
      pRaw.mrzLine1 && pRaw.mrzLine2 ? parseTd3Mrz(pRaw.mrzLine1, pRaw.mrzLine2) : null;

    let updatedFieldsCount = 0;
    const mergeStr = (currentVal: string, candidateVal: string): string => {
      if (currentVal.trim()) return currentVal;
      if (candidateVal.trim()) {
        updatedFieldsCount++;
        return candidateVal.trim();
      }
      return '';
    };

    const nextNationality = mergeStr(
      cur.nationality,
      upperTrim(pRaw.nationality) || pickFromDocs('nationality')
    );
    const nextPlaceOfBirth = mergeStr(
      cur.placeOfBirth,
      upperTrim(pRaw.placeOfBirth) || pickFromDocs('placeOfBirth')
    );
    const nextDob = mergeStr(
      cur.dateOfBirth,
      normalizeIsoDate(pRaw.dateOfBirth) ||
        pMrz?.dateOfBirth ||
        normalizeIsoDate(pickFromDocs('dateOfBirth')) ||
        ''
    );

    const nextGender = mergeStr(
      currentExt.gender,
      pickFromDocs('gender') || upperTrim(pRaw.gender) || pMrz?.gender || ''
    );
    const nextReligion = mergeStr(currentExt.religion, pickFromDocs('religion'));
    const nextMaritalStatus = mergeStr(currentExt.maritalStatus, pickFromDocs('maritalStatus'));
    const nextOccupation =
      currentExt.currentOccupation && currentExt.currentOccupation !== 'STUDENT'
        ? currentExt.currentOccupation
        : pickFromDocs('currentOccupation') || currentExt.currentOccupation || 'STUDENT';

    const extractedCountry = nationalityToCountryName(
      pickFromDocs('country') || pickFromDocs('addressCountry') || nextNationality
    );
    const nextCountry = currentExt.country
      ? nationalityToCountryName(currentExt.country)
      : mergeStr('', extractedCountry);

    const extractedAddrCountry = nationalityToCountryName(
      pickFromDocs('addressCountry') || pickFromDocs('country') || nextNationality
    );
    const nextAddrCountry = currentExt.addressCountry
      ? nationalityToCountryName(currentExt.addressCountry)
      : mergeStr('', extractedAddrCountry);

    let usedAddrFallback = false;
    let nextAddress = mergeStr(decryptedAddress, pickFromDocs('address'));
    if (!nextAddress.trim()) {
      const fb = buildFallbackAddressFromBirthplace(nextPlaceOfBirth, nextCountry || nextNationality);
      if (fb.address) {
        nextAddress = fb.address;
        usedAddrFallback = true;
        updatedFieldsCount++;
      }
    }

    const nextAddrCity = mergeStr(
      currentExt.addressCity,
      pickFromDocs('addressCity') || inferCityFromPlaceOrAddress(nextPlaceOfBirth, nextAddress)
    );
    const nextAddrZip = mergeStr(
      currentExt.addressZip,
      pickFromDocs('addressZip') || (usedAddrFallback ? '00000' : '')
    );
    const nextPhone = mergeStr(
      cur.phone,
      normalizePhoneValue(pickFromDocs('phone')) || ''
    );
    const txtEmails = Array.from(
      new Set(
        docs
          .map((d) => extractEmailFromTextFilename(d.fileName))
          .filter((e): e is string => Boolean(e))
      )
    );
    const nextEmail = mergeStr(cur.email, txtEmails.length === 1 ? txtEmails[0] : '');

    const existingSenior = currentExt.educationHistory[0] || {
      universityName: cur.institutionName || '',
      studyDuration: cur.educationDuration || '',
      major: cur.subjectMajor || '',
      educationStatus: 'SENIOR HIGH',
    };
    const existingJunior = currentExt.educationHistory[1] || {
      universityName: '',
      studyDuration: '',
      major: '',
      educationStatus: 'JUNIOR HIGH',
    };

    let detectedEduLevel = cur.educationLevel || 'unknown';
    let docSeniorSchool = pickFromDocs('seniorHighName');
    let docSeniorDuration = pickFromDocs('seniorHighDuration');
    let docSeniorMajor = pickFromDocs('seniorHighMajor');
    let docJuniorSchool = pickFromDocs('juniorHighName');
    let docJuniorDuration = pickFromDocs('juniorHighDuration');
    let docJuniorMajor = pickFromDocs('juniorHighMajor');

    for (const item of eduExtractions) {
      const raw = item.raw;
      const lvl =
        typeof raw.educationLevel === 'string' && raw.educationLevel !== 'unknown'
          ? raw.educationLevel
          : normalizeEducationLevel(item.doc.fileName);
      if (detectedEduLevel === 'unknown' && lvl !== 'unknown') {
        detectedEduLevel = lvl;
      }
      const inst = upperTrim(raw.institutionName);
      const maj = upperTrim(raw.subjectMajor);
      const start = normalizeIsoDate(raw.explicitStartDate as string | undefined);
      const end = normalizeFlexibleCompletionDate(raw.graduationOrEndDate as string | undefined);
      const validStart =
        start && end && (Date.parse(end) - Date.parse(start)) / 86400000 >= 270
          ? start
          : null;
      let dur = '';
      if (validStart && end) {
        dur = `${validStart} TO ${end}`;
      } else if (end) {
        const resDur = await educationDurationService.resolveDurationYears(
          nextCountry || nextNationality || 'international',
          lvl === 'unknown' ? 'senior_high' : lvl
        );
        const fmt = formatDurationString(null, end, resDur.durationYears);
        if (fmt.duration) dur = fmt.duration.toUpperCase();
      }

      if (lvl === 'junior_high') {
        if (inst && !docJuniorSchool) docJuniorSchool = inst;
        if (dur && !docJuniorDuration) docJuniorDuration = dur;
        if (maj && !docJuniorMajor) docJuniorMajor = maj;
      } else {
        if (inst && !docSeniorSchool) docSeniorSchool = inst;
        if (dur && !docSeniorDuration) docSeniorDuration = dur;
        if (maj && !docSeniorMajor) docSeniorMajor = maj;
      }
    }

    // Also repair existing Senior High duration if it was an exam window (< 270 days)
    let resolvedSeniorDuration = existingSenior.studyDuration;
    if (resolvedSeniorDuration) {
      const parts = resolvedSeniorDuration.match(/\d{4}-\d{2}-\d{2}/g);
      if (parts && parts.length >= 2) {
        const dDiff = (Date.parse(parts[1]) - Date.parse(parts[0])) / 86400000;
        if (dDiff < 270 && docSeniorDuration) {
          resolvedSeniorDuration = docSeniorDuration;
        }
      }
    } else {
      resolvedSeniorDuration = mergeStr('', docSeniorDuration);
    }

    const normEduLevel = normalizeEducationLevel(
      detectedEduLevel === 'unknown' ? existingSenior.educationStatus || 'senior_high' : detectedEduLevel
    );
    let juniorYearsResolved: number | undefined;
    if (normEduLevel === 'senior_high' || normEduLevel === 'diploma' || normEduLevel === 'unknown') {
      const jrMeta = await educationDurationService.resolveDurationYears(
        nextCountry || nextNationality || 'international',
        'junior_high'
      );
      juniorYearsResolved = jrMeta.durationYears;
    }

    const cascaded = computeJuniorHighFromSenior({
      seniorSchool: mergeStr(existingSenior.universityName, docSeniorSchool),
      seniorDuration: resolvedSeniorDuration,
      seniorMajor: mergeStr(existingSenior.major, docSeniorMajor),
      seniorStatus: existingSenior.educationStatus,
      juniorSchool: mergeStr(existingJunior.universityName, docJuniorSchool),
      juniorDuration: mergeStr(existingJunior.studyDuration, docJuniorDuration),
      juniorMajor: mergeStr(existingJunior.major, docJuniorMajor),
      eduLevel: detectedEduLevel,
      countryOrNationality: nextCountry || nextNationality || 'international',
      juniorYearsOverride: juniorYearsResolved,
    });

    const higherExistingRows = currentExt.educationHistory.filter((r) => {
      const lvl = normalizeEducationLevel(r.educationStatus || '');
      return lvl === 'phd' || lvl === 'master' || lvl === 'bachelor';
    });

    const nextEduHistory: EducationHistoryRow[] = [
      ...higherExistingRows,
      cascaded.seniorRow,
      cascaded.juniorRow,
    ];

    const existingFather = currentExt.familyMembers[0] || {
      relation: 'FATHER',
      name: cur.fatherName || '',
      occupation: '',
      organization: '',
      dateOfBirth: cur.fatherDob || '',
      idOrPassportNumber: decryptedFatherId || '',
    };
    const existingMother = currentExt.familyMembers[1] || {
      relation: 'MOTHER',
      name: cur.motherName || '',
      occupation: '',
      organization: '',
      dateOfBirth: cur.motherDob || '',
      idOrPassportNumber: decryptedMotherId || '',
    };

    const nextFatherName = mergeStr(existingFather.name, pickFromDocs('fatherName'));
    const nextFatherDob = mergeStr(
      existingFather.dateOfBirth,
      normalizeIsoDate(pickFromDocs('fatherDob')) || ''
    );
    const nextFatherId = mergeStr(
      existingFather.idOrPassportNumber,
      pickFromDocs('fatherIdOrPassport')
    );

    const nextMotherName = mergeStr(existingMother.name, pickFromDocs('motherName'));
    const nextMotherDob = mergeStr(
      existingMother.dateOfBirth,
      normalizeIsoDate(pickFromDocs('motherDob')) || ''
    );
    const nextMotherId = mergeStr(
      existingMother.idOrPassportNumber,
      pickFromDocs('motherIdOrPassport')
    );

    const sharedFamilyPhone =
      existingFather.phone || existingMother.phone || nextPhone || '';
    const sharedFamilyEmail =
      existingFather.email || existingMother.email || nextEmail || '';
    const sharedFamilyAddress =
      existingFather.address || existingMother.address || nextAddress || '';

    const nextFatherOccupation = mergeStr(
      existingFather.occupation,
      pickFromDocs('fatherOccupation')
    );
    const nextFatherOrganization = mergeStr(
      existingFather.organization,
      pickFromDocs('fatherOrganization')
    );

    const nextFamily: FamilyMemberRow[] = [
      {
        relation: 'FATHER',
        name: nextFatherName,
        occupation: nextFatherOccupation,
        organization: nextFatherOrganization,
        dateOfBirth: nextFatherDob,
        idOrPassportNumber: nextFatherId,
        phone: sharedFamilyPhone,
        email: sharedFamilyEmail,
        address: sharedFamilyAddress,
      },
      {
        relation: 'MOTHER',
        name: nextMotherName,
        occupation: mergeStr(existingMother.occupation, pickFromDocs('motherOccupation')),
        organization: mergeStr(existingMother.organization, pickFromDocs('motherOrganization')),
        dateOfBirth: nextMotherDob,
        idOrPassportNumber: nextMotherId,
        phone: sharedFamilyPhone,
        email: sharedFamilyEmail,
        address: sharedFamilyAddress,
      },
    ];

    const syncTodayIso = getTodayIsoDate();
    const syncedValidityByKind = new Map<ComplianceDocKind, DocumentValidityRecord>(
      (currentExt.documentValidity || []).map((r) => [r.docKind, r])
    );
    let syncedEnglishProficiency: EnglishProficiencyRecord | undefined =
      currentExt.englishProficiency;
    let syncedCscaScoreReport: CscaScoreReportRecord | undefined =
      currentExt.cscaScoreReport;
    let syncedChineseStudyCertificate: ChineseStudyCertificateRecord | undefined =
      currentExt.chineseStudyCertificate;
    let syncedChineseVisa: ChineseVisaRecord | undefined =
      currentExt.chineseVisa;

    for (const item of validExtractions) {
      const raw = item.raw;
      const rawCategory =
        typeof raw.docCategory === 'string' ? raw.docCategory.trim().toLowerCase() : '';
      const isMed = rawCategory === 'medical' || isMedicalFilename(item.doc.fileName);
      const isNonCrim =
        rawCategory === 'non_criminal' || isNonCriminalFilename(item.doc.fileName);
      const isEng =
        rawCategory === 'english_proficiency' ||
        isEnglishProficiencyFilename(item.doc.fileName) ||
        Boolean(raw.englishProficiency && typeof raw.englishProficiency === 'object');
      const isCsca =
        rawCategory === 'csca_score_report' ||
        isCscaScoreFilename(item.doc.fileName) ||
        Boolean(raw.cscaScoreReport && typeof raw.cscaScoreReport === 'object');
      const isChineseStudy =
        rawCategory === 'chinese_study_certificate' ||
        isChineseStudyCertificateFilename(item.doc.fileName) ||
        Boolean(raw.chineseStudyCertificate && typeof raw.chineseStudyCertificate === 'object');
      const isChineseVisa =
        rawCategory === 'chinese_visa' ||
        isChineseVisaFilename(item.doc.fileName) ||
        Boolean(raw.chineseVisa && typeof raw.chineseVisa === 'object');

      const issueIso =
        normalizeIsoDate(raw.issueDate as string | undefined) ||
        (typeof raw.issueDate === 'string' ? raw.issueDate.trim() : '');
      const expiryIso =
        normalizeIsoDate(raw.expiryDate as string | undefined) ||
        (typeof raw.expiryDate === 'string' ? raw.expiryDate.trim() : '');
      const validMonths =
        typeof raw.validityMonths === 'number' && Number.isFinite(raw.validityMonths)
          ? raw.validityMonths
          : null;

      if (isMed || isNonCrim) {
        const kind: ComplianceDocKind = isMed ? 'medical' : 'non_criminal';
        const compCfgSync = getRuntimeCrmConfig().compliance;
        const evaluated = evaluateDocumentValidity({
          docKind: kind,
          fileName: item.doc.fileName,
          issueDate: issueIso || null,
          expiryDate: expiryIso || null,
          validityMonths:
            validMonths ??
            (kind === 'non_criminal'
              ? compCfgSync.defaultNonCriminalValidityMonths
              : compCfgSync.defaultMedicalValidityMonths),
          alertMonths:
            kind === 'non_criminal'
              ? compCfgSync.nonCriminalAlertMonths
              : compCfgSync.medicalAlertMonths,
          referenceDateIso: syncTodayIso,
        });
        const prevRec = syncedValidityByKind.get(kind);
        if (!prevRec || (evaluated.expiryDate && !prevRec.expiryDate) || !prevRec.issueDate) {
          syncedValidityByKind.set(kind, evaluated);
          updatedFieldsCount++;
        }
      }

      if (isEng) {
        const parsedEng = normalizeEnglishProficiencyRecord(raw, item.doc.fileName);
        if (parsedEng && !syncedEnglishProficiency) {
          parsedEng.testDate =
            normalizeIsoDate(parsedEng.testDate) || parsedEng.testDate || issueIso;
          parsedEng.expiryDate =
            normalizeIsoDate(parsedEng.expiryDate) || parsedEng.expiryDate || expiryIso;
          syncedEnglishProficiency = parsedEng;
          updatedFieldsCount++;
        }
      }

      if (isCsca) {
        const parsedCsca = normalizeCscaScoreReportRecord(raw, item.doc.fileName);
        if (
          parsedCsca &&
          (!syncedCscaScoreReport ||
            (syncedCscaScoreReport.subjects.length === 0 && parsedCsca.subjects.length > 0))
        ) {
          parsedCsca.testDate = normalizeIsoDate(parsedCsca.testDate) || parsedCsca.testDate;
          parsedCsca.issueDate =
            normalizeIsoDate(parsedCsca.issueDate) || parsedCsca.issueDate || issueIso;
          parsedCsca.dateOfBirth =
            normalizeIsoDate(parsedCsca.dateOfBirth) || parsedCsca.dateOfBirth;
          syncedCscaScoreReport = parsedCsca;
          updatedFieldsCount++;
        }
      }

      if (isChineseStudy) {
        const parsedStudy = normalizeChineseStudyCertificateRecord(raw, item.doc.fileName);
        if (
          parsedStudy &&
          (!syncedChineseStudyCertificate ||
            (!syncedChineseStudyCertificate.universityName && Boolean(parsedStudy.universityName)))
        ) {
          parsedStudy.enrollmentDate =
            normalizeIsoDate(parsedStudy.enrollmentDate) || parsedStudy.enrollmentDate;
          parsedStudy.expectedGraduationDate =
            normalizeIsoDate(parsedStudy.expectedGraduationDate) ||
            parsedStudy.expectedGraduationDate;
          parsedStudy.issueDate =
            normalizeIsoDate(parsedStudy.issueDate) || parsedStudy.issueDate || issueIso;
          syncedChineseStudyCertificate = parsedStudy;
          updatedFieldsCount++;
        }
      }

      if (isChineseVisa) {
        const parsedVisa = normalizeChineseVisaRecord(raw, item.doc.fileName);
        if (
          parsedVisa &&
          (!syncedChineseVisa || (!syncedChineseVisa.visaNumber && Boolean(parsedVisa.visaNumber)))
        ) {
          parsedVisa.issueDate =
            normalizeIsoDate(parsedVisa.issueDate) || parsedVisa.issueDate || issueIso;
          parsedVisa.expiryDate =
            normalizeIsoDate(parsedVisa.expiryDate) || parsedVisa.expiryDate || expiryIso;
          syncedChineseVisa = parsedVisa;
          updatedFieldsCount++;
        }
      }
    }

    const mergedDocumentValidity = Array.from(syncedValidityByKind.values()).sort((a, b) =>
      a.docKind.localeCompare(b.docKind)
    );
    const syncedStudentInChina: StudentInChinaStatus =
      syncedChineseStudyCertificate || syncedChineseVisa
        ? 'yes'
        : currentExt.studentInChina || 'no';

    const existingFin = currentExt.financialSupport;
    const nextProfileExt: PortfolioExtendedProfile = {
      gender: nextGender,
      religion: nextReligion,
      maritalStatus: nextMaritalStatus,
      country: nextCountry,
      currentOccupation: nextOccupation,
      drugHistory: currentExt.drugHistory || pickFromDocs('drugHistory') || 'NO',
      physicalStatus: currentExt.physicalStatus || pickFromDocs('physicalStatus') || 'HEALTHY',
      addressCountry: nextAddrCountry,
      addressProvince: mergeStr(currentExt.addressProvince || '', pickFromDocs('addressProvince')),
      addressCity: nextAddrCity,
      addressZip: nextAddrZip,
      educationHistory: nextEduHistory,
      familyMembers: nextFamily,
      referee: currentExt.referee || { ...(getRuntimeCrmConfig().referee || DEFAULT_REFEREE_PROFILE) },
      financialSupport: {
        supporterName: mergeStr(existingFin?.supporterName || '', nextFatherName),
        relation: existingFin?.relation || 'FATHER',
        occupation: mergeStr(existingFin?.occupation || '', nextFatherOccupation),
        workUnit: mergeStr(existingFin?.workUnit || '', nextFatherOrganization),
        phone: mergeStr(existingFin?.phone || '', sharedFamilyPhone),
        email: mergeStr(existingFin?.email || '', sharedFamilyEmail),
        address: mergeStr(existingFin?.address || '', sharedFamilyAddress),
      },
      ...(mergedDocumentValidity.length > 0
        ? { documentValidity: mergedDocumentValidity }
        : {}),
      ...(syncedEnglishProficiency ? { englishProficiency: syncedEnglishProficiency } : {}),
      ...(syncedCscaScoreReport ? { cscaScoreReport: syncedCscaScoreReport } : {}),
      studentInChina: syncedStudentInChina,
      ...(syncedChineseStudyCertificate
        ? { chineseStudyCertificate: syncedChineseStudyCertificate }
        : {}),
      ...(syncedChineseVisa ? { chineseVisa: syncedChineseVisa } : {}),
    };

    const existingResolvedJson = (cur.resolvedFieldsJson || {}) as Record<string, unknown>;
    const updatedResolvedJson = {
      ...existingResolvedJson,
      _portfolioProfile: {
        ...nextProfileExt,
        _autoSyncedFromDocs: true,
      },
    };

    await db
      .update(students)
      .set({
        nationality: nextNationality,
        placeOfBirth: nextPlaceOfBirth,
        dateOfBirth: nextDob,
        phone: nextPhone,
        email: nextEmail,
        addressEncrypted: encryptSecret(nextAddress),
        fatherName: nextFatherName,
        fatherDob: nextFatherDob,
        fatherIdEncrypted: encryptSecret(nextFatherId),
        motherName: nextMotherName,
        motherDob: nextMotherDob,
        motherIdEncrypted: encryptSecret(nextMotherId),
        institutionName: nextEduHistory[0]?.universityName || cur.institutionName,
        subjectMajor: nextEduHistory[0]?.major || cur.subjectMajor,
        educationLevel: detectedEduLevel !== 'unknown' ? detectedEduLevel : cur.educationLevel,
        educationDuration: nextEduHistory[0]?.studyDuration || cur.educationDuration,
        resolvedFieldsJson: updatedResolvedJson,
        updatedAt: new Date(),
      })
      .where(eq(students.id, id));

    await writeAuditLog({
      actorUid: req.staffUser!.uid,
      actorEmail: req.staffUser!.email,
      action: 'PORTFOLIO_SYNCED_FROM_DOCS',
      entityType: 'student',
      entityId: String(id),
      details: `Extracted ${updatedFieldsCount} field(s) from ${orderedDocs.length} archived Form/CV/Passport doc(s)`,
    });

    return res.json({
      ok: true,
      updatedFieldsCount,
      scannedDocs: orderedDocs.map((d) => d.fileName),
    });
  });

  // Add another University Application to an existing Student
  app.post('/api/students/:id/applications', requireAuth, async (req, res) => {
    const studentId = Number(req.params.id);
    if (!Number.isInteger(studentId) || studentId <= 0) {
      return res.status(400).json({ error: 'Invalid student ID.' });
    }
    const parsed = CreateApplicationSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid application payload.' });
    }

    const { uniRow, majorRow } = await resolveUniversityAndMajor(parsed.data);
    if (!uniRow || !majorRow) {
      return res.status(400).json({ error: 'University and Major are required.' });
    }

    const [created] = await db
      .insert(applications)
      .values({
        studentId,
        universityId: uniRow.id,
        majorId: majorRow.id,
        universityName: uniRow.name,
        majorName: majorRow.name,
        status: parsed.data.status,
        portalUrl: parsed.data.portalUrl || uniRow.defaultPortalUrl || '',
        portalUsernameEncrypted: encryptSecret(parsed.data.portalUsername),
        portalPasswordEncrypted: encryptSecret(parsed.data.portalPassword),
      })
      .returning();

    await writeAuditLog({
      actorUid: req.staffUser!.uid,
      actorEmail: req.staffUser!.email,
      action: 'APPLICATION_CREATED',
      entityType: 'student',
      entityId: String(studentId),
      details: `Added application #${created.id}: ${uniRow.name} / ${majorRow.name}`,
    });

    return res.status(201).json({ applicationId: created.id });
  });

  app.patch('/api/applications/:id', requireAuth, async (req, res) => {
    const appId = Number(req.params.id);
    if (!Number.isInteger(appId) || appId <= 0) {
      return res.status(400).json({ error: 'Invalid application ID.' });
    }
    const parsed = UpdateApplicationSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid application update.' });
    }

    const existing = await db
      .select()
      .from(applications)
      .where(eq(applications.id, appId))
      .limit(1);
    if (!existing[0]) {
      return res.status(404).json({ error: 'Application not found.' });
    }

    const d = parsed.data;
    let nextUniversityId = existing[0].universityId;
    let nextUniversityName = existing[0].universityName;
    if (d.universityId && d.universityId !== existing[0].universityId) {
      const uniRows = await db
        .select()
        .from(universities)
        .where(eq(universities.id, d.universityId))
        .limit(1);
      if (!uniRows[0]) {
        return res.status(400).json({ error: 'Selected university not found.' });
      }
      nextUniversityId = uniRows[0].id;
      nextUniversityName = uniRows[0].name;
    }

    let nextMajorId = existing[0].majorId;
    let nextMajorName = existing[0].majorName;
    if (d.majorId && d.majorId !== existing[0].majorId) {
      const majorRows = await db
        .select()
        .from(majors)
        .where(eq(majors.id, d.majorId))
        .limit(1);
      if (!majorRows[0]) {
        return res.status(400).json({ error: 'Selected major not found.' });
      }
      nextMajorId = majorRows[0].id;
      nextMajorName = majorRows[0].name;
    }

    await db
      .update(applications)
      .set({
        status: d.status ?? existing[0].status,
        universityId: nextUniversityId,
        universityName: nextUniversityName,
        majorId: nextMajorId,
        majorName: nextMajorName,
        portalUrl: d.portalUrl ?? existing[0].portalUrl,
        portalUsernameEncrypted:
          d.portalUsername !== undefined
            ? encryptSecret(d.portalUsername)
            : existing[0].portalUsernameEncrypted,
        portalPasswordEncrypted:
          d.portalPassword !== undefined
            ? encryptSecret(d.portalPassword)
            : existing[0].portalPasswordEncrypted,
        appliedAt:
          d.status && d.status !== 'Draft' && d.status !== 'Rejected' && !existing[0].appliedAt
            ? new Date()
            : existing[0].appliedAt,
        updatedAt: new Date(),
      })
      .where(eq(applications.id, appId));

    await writeAuditLog({
      actorUid: req.staffUser!.uid,
      actorEmail: req.staffUser!.email,
      action: 'APPLICATION_STATUS_UPDATED',
      entityType: 'student',
      entityId: String(existing[0].studentId),
      details: `Application #${appId} (${nextUniversityName} / ${nextMajorName}) updated`,
    });

    return res.json({ ok: true });
  });

  // Bulk status update for Students Workspace multi-select toolbar
  app.post('/api/applications/bulk-status', requireAuth, async (req, res) => {
    const schema = z.object({
      studentIds: z.array(z.number().int().positive()).min(1).max(250),
      status: APPLICATION_STATUS_ZOD,
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Valid studentIds and status are required.' });
    }

    const { studentIds, status } = parsed.data;
    const allApps = await db
      .select()
      .from(applications)
      .where(inArray(applications.studentId, studentIds))
      .orderBy(desc(applications.createdAt));

    const primaryAppIds: number[] = [];
    const seenStudents = new Set<number>();
    for (const a of allApps) {
      if (!seenStudents.has(a.studentId)) {
        seenStudents.add(a.studentId);
        primaryAppIds.push(a.id);
      }
    }

    if (primaryAppIds.length === 0) {
      return res.status(404).json({ error: 'No applications found for selected students.' });
    }

    await db
      .update(applications)
      .set({
        status,
        ...(status !== 'Draft' && status !== 'Rejected' ? { appliedAt: new Date() } : {}),
        updatedAt: new Date(),
      })
      .where(inArray(applications.id, primaryAppIds));

    await writeAuditLog({
      actorUid: req.staffUser!.uid,
      actorEmail: req.staffUser!.email,
      action: 'APPLICATIONS_BULK_STATUS_UPDATED',
      entityType: 'application',
      entityId: primaryAppIds.join(','),
      details: `Updated ${primaryAppIds.length} student application(s) to ${status}`,
    });

    return res.json({ ok: true, updatedCount: primaryAppIds.length, status });
  });

  // On-demand credential decryption for "Apply" button (auto-inherits from University Excel Vault when needed)
  app.post(
    '/api/applications/:id/reveal-credentials',
    requireAuth,
    secretLimiter,
    async (req, res) => {
      const appId = Number(req.params.id);
      if (!Number.isInteger(appId) || appId <= 0) {
        return res.status(400).json({ error: 'Invalid application ID.' });
      }
      const found = await db
        .select()
        .from(applications)
        .where(eq(applications.id, appId))
        .limit(1);
      if (!found[0]) {
        return res.status(404).json({ error: 'Application not found.' });
      }

      const appRow = found[0];
      const uniRows = await db
        .select()
        .from(universities)
        .where(eq(universities.id, appRow.universityId))
        .limit(1);
      const resolved = resolveApplicationPortalDetails(appRow, uniRows[0]);

      await writeAuditLog({
        actorUid: req.staffUser!.uid,
        actorEmail: req.staffUser!.email,
        action: 'CREDENTIALS_REVEALED',
        entityType: 'student',
        entityId: String(appRow.studentId),
        details: `Portal credentials decrypted for ${appRow.universityName} (App #${appId}${resolved.usedVaultFallback ? ', via Excel Vault' : ''})`,
      });

      return res.json({
        applicationId: appRow.id,
        universityName: appRow.universityName,
        majorName: appRow.majorName,
        portalUrl: resolved.portalUrl,
        portalUsername: resolved.portalUsername,
        portalPassword: resolved.portalPassword,
        usedVaultFallback: resolved.usedVaultFallback,
        universityNotes: resolved.universityNotes,
        extraMeta: resolved.extraMeta,
        additionalAccounts: resolved.additionalAccounts,
      });
    }
  );

  // --- PHASE-2 BROWSER EXTENSION AUTOFILL & UNIAPPLY SYNC API ---
  async function loadAutofillProfileForStudent(studentId: number) {
    const found = await db
      .select()
      .from(students)
      .where(and(eq(students.id, studentId), isNull(students.deletedAt)))
      .limit(1);
    if (!found[0]) return null;
    const s = found[0];
    const [apps, allUnis] = await Promise.all([
      db
        .select()
        .from(applications)
        .where(eq(applications.studentId, studentId))
        .orderBy(desc(applications.createdAt)),
      db.select().from(universities),
    ]);
    const uniById = new Map(allUnis.map((u) => [u.id, u]));

    const decryptedAddress = decryptSecret(s.addressEncrypted);
    const decryptedFatherId = decryptSecret(s.fatherIdEncrypted);
    const decryptedMotherId = decryptSecret(s.motherIdEncrypted);
    const profileExt = buildPortfolioProfileFromStudent(s, {
      address: decryptedAddress,
      fatherIdOrPassport: decryptedFatherId,
      motherIdOrPassport: decryptedMotherId,
    });

    const effectiveAddress =
      decryptedAddress.trim() ||
      buildFallbackAddressFromBirthplace(s.placeOfBirth, profileExt.country || s.nationality)
        .address;

    const nativeLangInfo = deriveNativeLanguage(profileExt.country || s.nationality);
    const filteredEduHistory = profileExt.educationHistory.filter((edu) =>
      Boolean(
        edu &&
          (edu.universityName?.trim() ||
            edu.major?.trim() ||
            edu.studyDuration?.trim())
      )
    );
    const seniorHigh = deriveSeniorHighSummary({
      institutionName: s.institutionName,
      subjectMajor: s.subjectMajor,
      duration: s.educationDuration,
      history: filteredEduHistory,
    });
    const activeWork = Array.isArray(profileExt.workExperience)
      ? profileExt.workExperience.filter((w) =>
          Boolean(
            w &&
              (w.company?.trim() ||
                w.workEngaged?.trim() ||
                w.position?.trim() ||
                w.duration?.trim() ||
                w.achievements?.trim())
          )
        )
      : [];
    const employerOrInstitution =
      String(activeWork[0]?.company || '').trim() ||
      seniorHigh.schoolName ||
      String(s.institutionName || '').trim();

    return {
      schemaVersion: '2026-01',
      studentId: s.id,
      passport: {
        passportNumber: s.passportNumber,
        passportType: 'Ordinary Passport',
        surname: s.surname,
        givenName: s.givenName,
        fullName: s.fullName,
        gender: profileExt.gender,
        religion: profileExt.religion,
        maritalStatus: profileExt.maritalStatus,
        nationality: s.nationality,
        country: profileExt.country,
        nativeLanguage: nativeLangInfo.primary,
        nativeLanguageCandidates: nativeLangInfo.candidates,
        currentOccupation: profileExt.currentOccupation || 'STUDENT',
        drugHistory: profileExt.drugHistory || 'NO',
        physicalStatus: profileExt.physicalStatus || 'HEALTHY',
        placeOfBirth: s.placeOfBirth,
        dateOfBirth: s.dateOfBirth,
        issueDate: s.passportIssueDate,
        expiryDate: s.passportExpiryDate,
      },
      contact: {
        phone: s.phone,
        email: s.email,
        generatedPortalPassword: derivePortalAccountPassword(s.email, s.passportNumber),
        address: effectiveAddress,
        addressCountry: profileExt.addressCountry,
        addressProvince: profileExt.addressProvince || '',
        addressCity: profileExt.addressCity,
        addressZip: profileExt.addressZip,
      },
      parents: {
        father: {
          name: s.fatherName,
          dateOfBirth: s.fatherDob,
          idOrPassportNumber: decryptedFatherId,
          occupation: profileExt.familyMembers[0]?.occupation || '',
          organization: profileExt.familyMembers[0]?.organization || '',
          phone: profileExt.familyMembers[0]?.phone || s.phone,
          email: profileExt.familyMembers[0]?.email || s.email,
          address: profileExt.familyMembers[0]?.address || effectiveAddress,
        },
        mother: {
          name: s.motherName,
          dateOfBirth: s.motherDob,
          idOrPassportNumber: decryptedMotherId,
          occupation: profileExt.familyMembers[1]?.occupation || '',
          organization: profileExt.familyMembers[1]?.organization || '',
          phone: profileExt.familyMembers[1]?.phone || s.phone,
          email: profileExt.familyMembers[1]?.email || s.email,
          address: profileExt.familyMembers[1]?.address || effectiveAddress,
        },
      },
      familyMembers: profileExt.familyMembers.filter((fm) =>
        Boolean(
          fm &&
            (fm.name?.trim() ||
              fm.occupation?.trim() ||
              fm.organization?.trim() ||
              fm.idOrPassportNumber?.trim() ||
              fm.dateOfBirth?.trim())
        )
      ),
      education: {
        institutionName: s.institutionName,
        subjectMajor: s.subjectMajor,
        duration: s.educationDuration,
        highestDegree: seniorHigh.educationStatus || 'SENIOR HIGH',
        seniorHigh,
        history: filteredEduHistory,
      },
      employerOrInstitution,
      workExperience: activeWork,
      englishProficiency: profileExt.englishProficiency || null,
      cscaScoreReport: profileExt.cscaScoreReport || null,
      studentInChina: profileExt.studentInChina || 'no',
      chineseStudyCertificate: profileExt.chineseStudyCertificate || null,
      chineseVisa: profileExt.chineseVisa || null,
      referee: profileExt.referee || getRuntimeCrmConfig().referee || DEFAULT_REFEREE_PROFILE,
      financialSupport: profileExt.financialSupport,
      applications: apps.map((a) => {
        const resolved = resolveApplicationPortalDetails(a, uniById.get(a.universityId));
        return {
          applicationId: a.id,
          universityName: a.universityName,
          majorName: a.majorName,
          status: a.status,
          portalUrl: resolved.portalUrl,
          notes: resolved.universityNotes,
          credentials: {
            username: resolved.portalUsername,
            password: resolved.portalPassword,
          },
        };
      }),
    };
  }

  app.options('/api/extension/students', extensionCors);
  app.get(
    '/api/extension/students',
    extensionCors,
    requireAuthOrExtension,
    async (_req, res) => {
      try {
        const [studRows, appRows] = await Promise.all([
          db
            .select()
            .from(students)
            .where(isNull(students.deletedAt))
            .orderBy(desc(students.updatedAt))
            .limit(250),
          db.select().from(applications).orderBy(desc(applications.updatedAt)),
        ]);

        const primaryAppByStudent = new Map<number, typeof applications.$inferSelect>();
        for (const a of appRows) {
          if (!primaryAppByStudent.has(a.studentId)) {
            primaryAppByStudent.set(a.studentId, a);
          }
        }

        const list = studRows.map((s) => {
          const app = primaryAppByStudent.get(s.id);
          const resolvedJson = (s.resolvedFieldsJson || {}) as Record<string, unknown>;
          const storedExt = (resolvedJson._portfolioProfile || {}) as Record<string, unknown>;
          const eng = storedExt.englishProficiency as
            | { testType?: string; overallScore?: string }
            | undefined;
          const englishSummary = eng?.testType
            ? `${eng.testType}${eng.overallScore ? ` ${eng.overallScore}` : ''}`
            : '';
          const countryName = String(storedExt.country || s.nationality || '').trim();
          const uniName = app?.universityName || '';

          return {
            id: s.id,
            fullName: s.fullName || [s.surname, s.givenName].filter(Boolean).join(' ') || 'Student',
            passportNumber: s.passportNumber || '',
            nationality: s.nationality || countryName,
            countryCode: deriveCountryCode(countryName),
            universityName: uniName,
            universityCode: deriveUniversityShortCode(uniName),
            majorName: app?.majorName || s.subjectMajor || '',
            status: app?.status || 'Draft',
            englishSummary,
            applicationId: app?.id || null,
            portalUrl: app?.portalUrl || '',
          };
        });

        return res.json({ students: list });
      } catch (err) {
        return res.status(500).json({
          error: err instanceof Error ? err.message : 'Failed to sync CRM students.',
        });
      }
    }
  );

  app.options('/api/extension/map-fields', extensionCors);
  app.post(
    '/api/extension/map-fields',
    extensionCors,
    requireAuthOrExtension,
    async (req, res) => {
      try {
        const studentId = Number(req.body?.studentId);
        if (!Number.isInteger(studentId) || studentId <= 0) {
          return res.status(400).json({ error: 'Valid studentId is required.' });
        }
        const profile = await loadAutofillProfileForStudent(studentId);
        if (!profile) {
          return res.status(404).json({ error: 'Student not found.' });
        }
        const rawFields: unknown[] = Array.isArray(req.body?.fields) ? req.body.fields : [];
        const fields: ExtensionPortalFieldInput[] = rawFields
          .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === 'object'))
          .slice(0, 60)
          .map((f) => ({
            key: String(f.key || '').trim().slice(0, 40),
            label: String(f.label || '').trim().slice(0, 180),
            nameAttr: typeof f.nameAttr === 'string' ? f.nameAttr.trim().slice(0, 120) : '',
            idAttr: typeof f.idAttr === 'string' ? f.idAttr.trim().slice(0, 120) : '',
            sectionHeading:
              typeof f.sectionHeading === 'string' ? f.sectionHeading.trim().slice(0, 120) : '',
            tagName: String(f.tagName || 'INPUT').trim().slice(0, 32),
            inputType: String(f.inputType || 'text').trim().slice(0, 32),
            placeholder: typeof f.placeholder === 'string' ? f.placeholder.trim().slice(0, 140) : '',
            currentValue: typeof f.currentValue === 'string' ? f.currentValue.trim().slice(0, 140) : '',
            isDefaultTodayDate: Boolean(f.isDefaultTodayDate),
            options: Array.isArray(f.options)
              ? f.options
                  .filter((o: unknown): o is string => typeof o === 'string')
                  .map((o) => o.slice(0, 140))
                  .slice(0, 120)
              : undefined,
          }))
          .filter((f: ExtensionPortalFieldInput) =>
            Boolean(f.key && (f.label || f.placeholder || f.nameAttr || f.idAttr))
          );

        if (fields.length === 0) {
          return res.json({ mappings: [], skippedLowConfidenceKeys: [], fromCacheCount: 0 });
        }

        const rawIntent = typeof req.body?.pageIntent === 'string' ? req.body.pageIntent : '';
        const pageIntent: PortalPageIntent =
          rawIntent === 'LOGIN_PAGE' ||
          rawIntent === 'CREATE_STUDENT_ACCOUNT_PAGE' ||
          rawIntent === 'SEARCH_OR_LIST_PAGE' ||
          rawIntent === 'APPLICATION_FORM_PAGE'
            ? rawIntent
            : 'APPLICATION_FORM_PAGE';

        const aiRes = await mapPortalFieldsWithAI({
          profile: profile as unknown as Record<string, unknown>,
          pageTitle: typeof req.body?.pageTitle === 'string' ? req.body.pageTitle.slice(0, 200) : undefined,
          pageUrl: typeof req.body?.pageUrl === 'string' ? req.body.pageUrl.slice(0, 500) : undefined,
          pageIntent,
          fields,
        });

        return res.json(aiRes);
      } catch (err) {
        return res.status(500).json({
          error: err instanceof Error ? err.message : 'Failed to analyze portal fields.',
        });
      }
    }
  );

  app.options('/api/students/:id/autofill-profile', extensionCors);
  app.get(
    '/api/students/:id/autofill-profile',
    extensionCors,
    requireAuthOrExtension,
    async (req, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'Invalid student ID.' });
      }
      const payload = await loadAutofillProfileForStudent(id);
      if (!payload) {
        return res.status(404).json({ error: 'Student not found.' });
      }

      await writeAuditLog({
        actorUid: req.staffUser!.uid,
        actorEmail: req.staffUser!.email,
        action: 'AUTOFILL_READ',
        entityType: 'student',
        entityId: String(id),
        details: 'Phase-2 autofill profile fetched',
      });

      return res.json(payload);
    }
  );

  app.options('/api/applications/:id', extensionCors);
  app.get(
    '/api/applications/:id',
    extensionCors,
    requireAuthOrExtension,
    async (req, res) => {
      const appId = Number(req.params.id);
      if (!Number.isInteger(appId) || appId <= 0) {
        return res.status(400).json({ error: 'Invalid application ID.' });
      }
      const found = await db
        .select()
        .from(applications)
        .where(eq(applications.id, appId))
        .limit(1);
      if (!found[0]) {
        return res.status(404).json({ error: 'Application not found.' });
      }
      const a = found[0];
      const uniRows = await db
        .select()
        .from(universities)
        .where(eq(universities.id, a.universityId))
        .limit(1);
      const resolved = resolveApplicationPortalDetails(a, uniRows[0]);

      return res.json({
        applicationId: a.id,
        studentId: a.studentId,
        universityName: a.universityName,
        majorName: a.majorName,
        status: a.status,
        portalUrl: resolved.portalUrl,
        notes: resolved.universityNotes,
        credentials: {
          username: resolved.portalUsername,
          password: resolved.portalPassword,
        },
      });
    }
  );

  app.post('/api/students/:id/portfolio-key', requireAuth, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid student ID.' });
    }
    const found = await db
      .select({
        id: students.id,
        fullName: students.fullName,
        surname: students.surname,
        givenName: students.givenName,
      })
      .from(students)
      .where(and(eq(students.id, id), isNull(students.deletedAt)))
      .limit(1);
    if (!found[0]) {
      return res.status(404).json({ error: 'Student portfolio not found.' });
    }

    const user = req.staffUser!;
    const ttlSeconds = 90 * 24 * 3600;
    const key = signPortfolioSyncKey(
      {
        studentId: id,
        uid: user.uid,
        email: user.email,
      },
      ttlSeconds
    );
    const host = req.get('host');
    const protoHeader = (req.get('x-forwarded-proto') || req.protocol || 'https')
      .split(',')[0]
      .trim();
    const apiOrigin = host ? `${protoHeader}://${host}` : '';
    const endpoint = apiOrigin ? `${apiOrigin}/api/extension/portfolio-sync` : '/api/extension/portfolio-sync';
    const directUrl = `${endpoint}?key=${encodeURIComponent(key)}`;

    return res.json({
      key,
      studentId: id,
      fullName:
        found[0].fullName ||
        [found[0].surname, found[0].givenName].filter(Boolean).join(' ') ||
        `Student #${id}`,
      expiresInSeconds: ttlSeconds,
      expiresAt: new Date(Date.now() + ttlSeconds * 1000).toISOString(),
      endpoint,
      directUrl,
    });
  });

  app.options('/api/extension/portfolio-sync', extensionCors);
  const handlePortfolioSyncRequest = async (req: express.Request, res: express.Response) => {
    try {
      const authHeader = req.headers.authorization;
      const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const headerKey =
        typeof req.headers['x-portfolio-key'] === 'string'
          ? req.headers['x-portfolio-key'].trim()
          : '';
      const queryKey = typeof req.query.key === 'string' ? req.query.key.trim() : '';
      const bodyKey = typeof req.body?.key === 'string' ? req.body.key.trim() : '';

      const rawKey = queryKey || headerKey || bodyKey || bearer;
      if (!rawKey) {
        return res.status(401).json({
          error: 'Portfolio Sync Key is required (pass ?key=pk_..., X-Portfolio-Key header, or Bearer pk_...).',
        });
      }

      let targetStudentId: number | null = null;
      if (rawKey.startsWith('pk_')) {
        const verified = verifyPortfolioSyncKey(rawKey);
        if (!verified) {
          return res.status(401).json({ error: 'Invalid or expired Portfolio Sync Key.' });
        }
        targetStudentId = verified.studentId;
      } else if (rawKey.startsWith('ext_')) {
        const extPayload = verifyExtensionToken(rawKey);
        const requestedId = Number(req.query.studentId || req.body?.studentId);
        if (!extPayload || !Number.isInteger(requestedId) || requestedId <= 0) {
          return res.status(401).json({
            error: 'Valid Portfolio Sync Key (pk_...) or extension token + studentId is required.',
          });
        }
        targetStudentId = requestedId;
      } else {
        return res.status(401).json({ error: 'Unrecognized Portfolio Sync Key format.' });
      }

      const payload = await loadAutofillProfileForStudent(targetStudentId);
      if (!payload) {
        return res.status(404).json({ error: 'Student portfolio not found.' });
      }

      return res.json({
        ok: true,
        syncedAt: new Date().toISOString(),
        studentId: payload.studentId,
        fullName: payload.passport.fullName,
        passportNumber: payload.passport.passportNumber,
        portfolio: payload,
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to sync student portfolio.',
      });
    }
  };
  app.get('/api/extension/portfolio-sync', extensionCors, handlePortfolioSyncRequest);
  app.post('/api/extension/portfolio-sync', extensionCors, handlePortfolioSyncRequest);

  // Import multi-page university portal capture from Chrome Extension into CRM Portal Files
  app.options('/api/extension/portal-import', extensionCors);
  app.post(
    '/api/extension/portal-import',
    extensionCors,
    requireAuthOrExtension,
    async (req, res) => {
      try {
        const rawBody = req.body as {
          portalUrl?: string;
          pages?: Array<{
            url?: string;
            title?: string;
            scannedAt?: string;
            fields?: Array<{ label: string; name?: string; value: string }>;
            tables?: string[][][];
          }>;
        };

        const pages = Array.isArray(rawBody?.pages) ? rawBody.pages : [];
        if (pages.length === 0) {
          return res.status(400).json({ error: 'No scanned portal pages provided.' });
        }

        const normalized = await normalizePortalScanToPortfolio({
          portalUrl: rawBody.portalUrl,
          pages,
        });
        const ctx = normalized.context;
        const seniorEdu = ctx.profileExt.educationHistory[0];
        const father = ctx.profileExt.familyMembers[0];
        const mother = ctx.profileExt.familyMembers[1];

        const nowIso = new Date().toISOString();
        const portalMeta = {
          source: 'portal_extension',
          hasPortalScan: true,
          portalDomain: normalized.portalDomain,
          scannedPagesCount: normalized.scannedPagesCount,
          scannedAt: nowIso,
        };

        const resolvedFieldsPayload: Record<string, unknown> = {
          _portfolioProfile: {
            ...ctx.profileExt,
            _autoSyncedFromDocs: true,
          },
          _portalMeta: portalMeta,
        };

        const makeField = (key: string, label: string, val: string, group: string) => {
          if (!val) return;
          resolvedFieldsPayload[key] = {
            key,
            label,
            group,
            value: val,
            confidence: 0.92,
            source_document: normalized.portalDomain || 'University Portal',
            source_type: 'primary',
            status: 'OK',
          };
        };

        makeField('passportNumber', 'Passport Number', ctx.passportNumber, 'passport');
        makeField('surname', 'Surname', ctx.surname, 'passport');
        makeField('givenName', 'Given Name', ctx.givenName, 'passport');
        makeField('nationality', 'Nationality', ctx.nationality, 'passport');
        makeField('placeOfBirth', 'Place of Birth', ctx.placeOfBirth, 'passport');
        makeField('dateOfBirth', 'Date of Birth', ctx.dateOfBirth, 'passport');
        makeField('passportIssueDate', 'Passport Issue Date', ctx.passportIssueDate, 'passport');
        makeField('passportExpiryDate', 'Passport Expiry Date', ctx.passportExpiryDate, 'passport');
        makeField('phone', 'Phone', ctx.phone, 'contact');
        makeField('email', 'Email', ctx.email, 'contact');
        makeField('address', 'Address', ctx.address, 'contact');
        makeField('fatherName', "Father's Name", father?.name || '', 'parents');
        makeField('fatherDob', "Father's DOB", father?.dateOfBirth || '', 'parents');
        makeField('fatherIdOrPassport', "Father's ID/Passport", father?.idOrPassportNumber || '', 'parents');
        makeField('motherName', "Mother's Name", mother?.name || '', 'parents');
        makeField('motherDob', "Mother's DOB", mother?.dateOfBirth || '', 'parents');
        makeField('motherIdOrPassport', "Mother's ID/Passport", mother?.idOrPassportNumber || '', 'parents');
        makeField('institutionName', 'Institution Name', seniorEdu?.universityName || '', 'education');
        makeField('subjectMajor', 'Subject / Major', ctx.targetMajor || seniorEdu?.major || '', 'education');
        makeField('duration', 'Study Duration', seniorEdu?.studyDuration || '', 'education');

        // Match existing student by passport number if already in CRM so portal scan merges non-destructively
        const passportClean = ctx.passportNumber.trim();
        let targetStudentId: number | null = null;
        if (passportClean) {
          const existing = await db
            .select()
            .from(students)
            .where(and(eq(students.passportNumber, passportClean), isNull(students.deletedAt)))
            .limit(1);
          if (existing[0]) {
            const ex = existing[0];
            const exJson =
              ex.resolvedFieldsJson && typeof ex.resolvedFieldsJson === 'object'
                ? (ex.resolvedFieldsJson as Record<string, unknown>)
                : {};
            const exMeta = (exJson._portalMeta as Record<string, unknown>) || {};
            const exProfile = (exJson._portfolioProfile as PortfolioExtendedProfile | undefined);

            const mergedProfile: PortfolioExtendedProfile = {
              gender: exProfile?.gender || ctx.profileExt.gender,
              religion: exProfile?.religion || ctx.profileExt.religion,
              maritalStatus: exProfile?.maritalStatus || ctx.profileExt.maritalStatus,
              country: exProfile?.country || ctx.profileExt.country,
              currentOccupation: exProfile?.currentOccupation || ctx.profileExt.currentOccupation,
              addressCountry: exProfile?.addressCountry || ctx.profileExt.addressCountry,
              addressCity: exProfile?.addressCity || ctx.profileExt.addressCity,
              addressZip: exProfile?.addressZip || ctx.profileExt.addressZip,
              educationHistory:
                exProfile?.educationHistory && exProfile.educationHistory.length > 0
                  ? exProfile.educationHistory
                  : ctx.profileExt.educationHistory,
              familyMembers:
                exProfile?.familyMembers && exProfile.familyMembers.length > 0
                  ? exProfile.familyMembers.map((fm, idx) => ({
                      relation: fm.relation || ctx.profileExt.familyMembers[idx]?.relation || '',
                      name: fm.name || ctx.profileExt.familyMembers[idx]?.name || '',
                      occupation:
                        fm.occupation || ctx.profileExt.familyMembers[idx]?.occupation || '',
                      organization:
                        fm.organization || ctx.profileExt.familyMembers[idx]?.organization || '',
                      dateOfBirth:
                        fm.dateOfBirth || ctx.profileExt.familyMembers[idx]?.dateOfBirth || '',
                      idOrPassportNumber:
                        fm.idOrPassportNumber ||
                        ctx.profileExt.familyMembers[idx]?.idOrPassportNumber ||
                        '',
                    }))
                  : ctx.profileExt.familyMembers,
            };

            const existingAddr = decryptSecret(ex.addressEncrypted);
            const existingFatherId = decryptSecret(ex.fatherIdEncrypted);
            const existingMotherId = decryptSecret(ex.motherIdEncrypted);

            await db
              .update(students)
              .set({
                surname: ex.surname || ctx.surname,
                givenName: ex.givenName || ctx.givenName,
                fullName: ex.fullName || ctx.fullName || 'PORTAL STUDENT',
                nationality: ex.nationality || ctx.nationality,
                placeOfBirth: ex.placeOfBirth || ctx.placeOfBirth,
                dateOfBirth: ex.dateOfBirth || ctx.dateOfBirth,
                passportIssueDate: ex.passportIssueDate || ctx.passportIssueDate,
                passportExpiryDate: ex.passportExpiryDate || ctx.passportExpiryDate,
                phone: ex.phone || ctx.phone,
                email: ex.email || ctx.email,
                addressEncrypted: existingAddr ? ex.addressEncrypted : encryptSecret(ctx.address),
                fatherName: ex.fatherName || father?.name || '',
                fatherDob: ex.fatherDob || father?.dateOfBirth || '',
                fatherIdEncrypted: existingFatherId
                  ? ex.fatherIdEncrypted
                  : encryptSecret(father?.idOrPassportNumber || ''),
                motherName: ex.motherName || mother?.name || '',
                motherDob: ex.motherDob || mother?.dateOfBirth || '',
                motherIdEncrypted: existingMotherId
                  ? ex.motherIdEncrypted
                  : encryptSecret(mother?.idOrPassportNumber || ''),
                institutionName: ex.institutionName || seniorEdu?.universityName || '',
                subjectMajor: ex.subjectMajor || ctx.targetMajor || seniorEdu?.major || '',
                educationDuration: ex.educationDuration || seniorEdu?.studyDuration || '',
                resolvedFieldsJson: {
                  ...resolvedFieldsPayload,
                  ...exJson,
                  _portfolioProfile: mergedProfile,
                  _portalMeta: {
                    ...exMeta,
                    hasPortalScan: true,
                    portalDomain: normalized.portalDomain,
                    scannedPagesCount: normalized.scannedPagesCount,
                    scannedAt: nowIso,
                  },
                },
                updatedAt: new Date(),
              })
              .where(eq(students.id, ex.id));

            targetStudentId = ex.id;
          }
        }

        const displayFullName =
          ctx.fullName ||
          [ctx.surname, ctx.givenName].filter(Boolean).join(' ') ||
          `Portal Student (${normalized.portalDomain || 'Captured'})`;

        if (!targetStudentId) {
          const [created] = await db
            .insert(students)
            .values({
              passportNumber: passportClean,
              surname: ctx.surname,
              givenName: ctx.givenName,
              fullName: displayFullName,
              nationality: ctx.nationality,
              placeOfBirth: ctx.placeOfBirth,
              dateOfBirth: ctx.dateOfBirth,
              passportIssueDate: ctx.passportIssueDate,
              passportExpiryDate: ctx.passportExpiryDate,
              phone: ctx.phone,
              email: ctx.email,
              addressEncrypted: encryptSecret(ctx.address),
              fatherName: father?.name || '',
              fatherDob: father?.dateOfBirth || '',
              fatherIdEncrypted: encryptSecret(father?.idOrPassportNumber || ''),
              motherName: mother?.name || '',
              motherDob: mother?.dateOfBirth || '',
              motherIdEncrypted: encryptSecret(mother?.idOrPassportNumber || ''),
              institutionName: seniorEdu?.universityName || '',
              subjectMajor: ctx.targetMajor || seniorEdu?.major || '',
              educationLevel: '',
              educationDuration: seniorEdu?.studyDuration || '',
              resolvedFieldsJson: resolvedFieldsPayload,
              createdByUid: req.staffUser!.uid,
            })
            .returning();
          targetStudentId = created.id;

          const { uniRow, majorRow } = await resolveUniversityAndMajor({
            newUniversityName: ctx.targetUniversity || normalized.portalDomain || 'University Portal',
            newMajorName: ctx.targetMajor || 'General Program',
          });
          if (uniRow && majorRow) {
            await db.insert(applications).values({
              studentId: created.id,
              universityId: uniRow.id,
              majorId: majorRow.id,
              universityName: uniRow.name,
              majorName: majorRow.name,
              status: 'Draft',
              portalUrl: rawBody.portalUrl || uniRow.defaultPortalUrl || '',
            });
          }
        }

        await writeAuditLog({
          actorUid: req.staffUser!.uid,
          actorEmail: req.staffUser!.email,
          action: 'PORTAL_SCAN_IMPORTED',
          entityType: 'student',
          entityId: String(targetStudentId),
          details: `Imported ${normalized.scannedPagesCount} portal page(s) from ${normalized.portalDomain || 'university portal'} for ${displayFullName}`,
        });

        return res.status(201).json({
          studentId: targetStudentId,
          fullName: displayFullName,
          passportNumber: passportClean,
          portalDomain: normalized.portalDomain,
          scannedPagesCount: normalized.scannedPagesCount,
        });
      } catch (err) {
        return res.status(500).json({
          error: err instanceof Error ? err.message : 'Failed to import portal scan.',
        });
      }
    }
  );

  // --- HIDDEN UNIVERSITY PORTAL EXCEL VAULT (ADMIN ONLY) ---
  app.get('/api/admin/universities/vault', requireAuth, requireAdmin, async (_req, res) => {
    const rows = await db.select().from(universities).orderBy(universities.name);
    return res.json({
      universities: rows.map((u) => {
        const extraAccounts = parseAdditionalAccounts(u.additionalAccountsEncrypted);
        return {
          id: u.id,
          name: u.name,
          country: u.country,
          city: u.city,
          defaultPortalUrl: u.defaultPortalUrl,
          hasCredentials: Boolean(
            u.defaultUsernameEncrypted || u.defaultPasswordEncrypted
          ),
          notes: u.notes || '',
          extraMeta: (u.extraMetaJson as Record<string, string> | null) || {},
          additionalAccountsCount: extraAccounts.length,
          updatedAt: u.updatedAt.toISOString(),
        };
      }),
    });
  });

  app.post(
    '/api/admin/universities/import-excel',
    requireAuth,
    requireAdmin,
    excelUpload.single('file'),
    async (req, res) => {
      try {
        const file = req.file;
        if (!file) {
          return res.status(400).json({ error: 'Please select an Excel (.xlsx) or CSV file to upload.' });
        }
        const ext = path.extname(file.originalname).toLowerCase();
        if (!['.xlsx', '.xls', '.csv', '.txt'].includes(ext)) {
          return res.status(400).json({
            error: 'Unsupported spreadsheet format. Please upload .xlsx or .csv.',
          });
        }

        const avCheck = await scanFileForViruses(file.buffer, file.originalname);
        if (!avCheck.clean) {
          return res.status(400).json({ error: avCheck.reason || 'Spreadsheet rejected.' });
        }

        const parsed = await parseUniversityExcelBuffer(file.buffer, file.originalname);
        if (parsed.rows.length === 0) {
          return res.status(400).json({
            error:
              parsed.warnings[0] ||
              'Could not find university login rows inside the uploaded spreadsheet.',
          });
        }

        const existingUnis = await db.select().from(universities);
        const existingByMergeKey = new Map<string, typeof existingUnis[number]>();
        for (const u of existingUnis) {
          existingByMergeKey.set(normalizeUniversityMergeKey(u.name), u);
        }

        let createdCount = 0;
        let updatedCount = 0;

        for (const row of parsed.rows) {
          const mergeKey = normalizeUniversityMergeKey(row.universityName);
          const existing = existingByMergeKey.get(mergeKey);

          const hasExtraAccounts = row.additionalAccounts.length > 0;
          const additionalEnc = hasExtraAccounts
            ? encryptSecret(JSON.stringify(row.additionalAccounts))
            : '';

          if (existing) {
            const nextExtraMeta = {
              ...((existing.extraMetaJson as Record<string, string> | null) || {}),
              ...row.extraMeta,
            };
            await db
              .update(universities)
              .set({
                country: row.country || existing.country,
                city: row.city || existing.city,
                defaultPortalUrl: row.portalUrl || existing.defaultPortalUrl,
                defaultUsernameEncrypted: row.username
                  ? encryptSecret(row.username)
                  : existing.defaultUsernameEncrypted,
                defaultPasswordEncrypted: row.password
                  ? encryptSecret(row.password)
                  : existing.defaultPasswordEncrypted,
                notes: row.notes || existing.notes,
                extraMetaJson:
                  Object.keys(nextExtraMeta).length > 0 ? nextExtraMeta : existing.extraMetaJson,
                additionalAccountsEncrypted: additionalEnc || existing.additionalAccountsEncrypted,
                updatedAt: new Date(),
              })
              .where(eq(universities.id, existing.id));
            updatedCount++;
          } else {
            const [inserted] = await db
              .insert(universities)
              .values({
                name: row.universityName,
                country: row.country || 'China',
                city: row.city || '',
                defaultPortalUrl: row.portalUrl,
                defaultUsernameEncrypted: encryptSecret(row.username),
                defaultPasswordEncrypted: encryptSecret(row.password),
                notes: row.notes,
                extraMetaJson: Object.keys(row.extraMeta).length > 0 ? row.extraMeta : null,
                additionalAccountsEncrypted: additionalEnc,
              })
              .returning();
            existingByMergeKey.set(mergeKey, inserted);
            createdCount++;
          }
        }

        await writeAuditLog({
          actorUid: req.staffUser!.uid,
          actorEmail: req.staffUser!.email,
          action: 'UNIVERSITY_EXCEL_IMPORTED',
          entityType: 'university_vault',
          entityId: file.originalname,
          details: `Analyzed "${file.originalname}" (${parsed.sheetsProcessed.length} sheet(s)): ${createdCount} created, ${updatedCount} updated`,
        });

        return res.json({
          ok: true,
          fileName: file.originalname,
          createdCount,
          updatedCount,
          totalImported: parsed.rows.length,
          totalDataRowsScanned: parsed.totalDataRowsScanned,
          skippedRows: parsed.skippedRows,
          sheetsProcessed: parsed.sheetsProcessed,
          detectedMappings: parsed.detectedMappings,
          warnings: parsed.warnings,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Excel import failed.';
        return res.status(400).json({ error: msg });
      }
    }
  );

  app.post(
    '/api/admin/universities/:id/reveal-vault',
    requireAuth,
    requireAdmin,
    secretLimiter,
    async (req, res) => {
      const uniId = Number(req.params.id);
      if (!Number.isInteger(uniId) || uniId <= 0) {
        return res.status(400).json({ error: 'Invalid university ID.' });
      }
      const found = await db
        .select()
        .from(universities)
        .where(eq(universities.id, uniId))
        .limit(1);
      if (!found[0]) {
        return res.status(404).json({ error: 'University not found.' });
      }
      const u = found[0];
      await writeAuditLog({
        actorUid: req.staffUser!.uid,
        actorEmail: req.staffUser!.email,
        action: 'UNIVERSITY_VAULT_REVEALED',
        entityType: 'university_vault',
        entityId: String(u.id),
        details: `Master portal credentials viewed for ${u.name}`,
      });
      return res.json({
        id: u.id,
        name: u.name,
        portalUrl: u.defaultPortalUrl,
        username: decryptSecret(u.defaultUsernameEncrypted),
        password: decryptSecret(u.defaultPasswordEncrypted),
        notes: u.notes || '',
        extraMeta: (u.extraMetaJson as Record<string, string> | null) || {},
        additionalAccounts: parseAdditionalAccounts(u.additionalAccountsEncrypted),
      });
    }
  );

  app.post('/api/admin/universities', requireAuth, requireAdmin, async (req, res) => {
    const schema = z.object({
      name: z.string().trim().min(2).max(200),
      country: z.string().trim().max(100).default('China'),
      city: z.string().trim().max(100).default(''),
      portalUrl: z.string().trim().max(500).default(''),
      username: z.string().trim().max(255).default(''),
      password: z.string().max(255).default(''),
      notes: z.string().max(2000).default(''),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid university data.' });
    }
    const d = parsed.data;
    const cleanUrl = d.portalUrl ? sanitizePortalUrl(d.portalUrl) : '';
    const existing = await db
      .select()
      .from(universities)
      .where(ilike(universities.name, d.name))
      .limit(1);

    if (existing[0]) {
      return res.status(409).json({ error: `University "${existing[0].name}" already exists.` });
    }

    const [created] = await db
      .insert(universities)
      .values({
        name: d.name,
        country: d.country || 'China',
        city: d.city || '',
        defaultPortalUrl: cleanUrl,
        defaultUsernameEncrypted: d.username ? encryptSecret(d.username) : '',
        defaultPasswordEncrypted: d.password ? encryptSecret(d.password) : '',
        notes: d.notes || '',
      })
      .returning();

    await writeAuditLog({
      actorUid: req.staffUser!.uid,
      actorEmail: req.staffUser!.email,
      action: 'UNIVERSITY_CREATED',
      entityType: 'university_vault',
      entityId: String(created.id),
      details: `Created university "${created.name}" (${created.country}${created.city ? `, ${created.city}` : ''})`,
    });

    return res.status(201).json({
      university: {
        id: created.id,
        name: created.name,
        country: created.country,
        city: created.city,
        defaultPortalUrl: created.defaultPortalUrl,
        hasCredentials: Boolean(created.defaultUsernameEncrypted || created.defaultPasswordEncrypted),
        notes: created.notes || '',
      },
    });
  });

  app.put('/api/admin/universities/:id/vault', requireAuth, requireAdmin, async (req, res) => {
    const uniId = Number(req.params.id);
    if (!Number.isInteger(uniId) || uniId <= 0) {
      return res.status(400).json({ error: 'Invalid university ID.' });
    }
    const schema = z.object({
      name: z.string().trim().min(2).max(200).optional(),
      country: z.string().trim().max(100).optional(),
      city: z.string().trim().max(100).optional(),
      portalUrl: z.string().trim().max(500).optional(),
      username: z.string().trim().max(255).optional(),
      password: z.string().max(255).optional(),
      notes: z.string().max(2000).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid university update.' });
    }

    const existing = await db
      .select()
      .from(universities)
      .where(eq(universities.id, uniId))
      .limit(1);
    if (!existing[0]) {
      return res.status(404).json({ error: 'University not found.' });
    }

    const d = parsed.data;
    const nextName = d.name || existing[0].name;
    const cleanUrl =
      d.portalUrl !== undefined
        ? d.portalUrl
          ? sanitizePortalUrl(d.portalUrl)
          : ''
        : existing[0].defaultPortalUrl;

    await db
      .update(universities)
      .set({
        name: nextName,
        country: d.country !== undefined ? d.country : existing[0].country,
        city: d.city !== undefined ? d.city : existing[0].city,
        defaultPortalUrl: cleanUrl,
        defaultUsernameEncrypted:
          d.username !== undefined
            ? encryptSecret(d.username)
            : existing[0].defaultUsernameEncrypted,
        defaultPasswordEncrypted:
          d.password !== undefined
            ? encryptSecret(d.password)
            : existing[0].defaultPasswordEncrypted,
        notes: d.notes !== undefined ? d.notes : existing[0].notes,
        updatedAt: new Date(),
      })
      .where(eq(universities.id, uniId));

    if (nextName !== existing[0].name) {
      await Promise.all([
        db
          .update(applications)
          .set({ universityName: nextName, updatedAt: new Date() })
          .where(eq(applications.universityId, uniId)),
        db
          .update(universityOfflineForms)
          .set({ universityName: nextName, updatedAt: new Date() })
          .where(eq(universityOfflineForms.universityId, uniId)),
      ]);
    }

    await writeAuditLog({
      actorUid: req.staffUser!.uid,
      actorEmail: req.staffUser!.email,
      action: 'UNIVERSITY_VAULT_UPDATED',
      entityType: 'university_vault',
      entityId: String(uniId),
      details: `Updated settings/vault for ${nextName}`,
    });

    return res.json({ ok: true });
  });

  app.delete('/api/admin/universities/:id', requireAuth, requireAdmin, async (req, res) => {
    const uniId = Number(req.params.id);
    if (!Number.isInteger(uniId) || uniId <= 0) {
      return res.status(400).json({ error: 'Invalid university ID.' });
    }
    const existing = await db
      .select()
      .from(universities)
      .where(eq(universities.id, uniId))
      .limit(1);
    if (!existing[0]) {
      return res.status(404).json({ error: 'University not found.' });
    }

    await db
      .update(universityOfflineForms)
      .set({ universityId: null, updatedAt: new Date() })
      .where(eq(universityOfflineForms.universityId, uniId));
    await db.delete(applications).where(eq(applications.universityId, uniId));
    await db.delete(universities).where(eq(universities.id, uniId));

    await writeAuditLog({
      actorUid: req.staffUser!.uid,
      actorEmail: req.staffUser!.email,
      action: 'UNIVERSITY_DELETED',
      entityType: 'university_vault',
      entityId: String(uniId),
      details: `Deleted university "${existing[0].name}" and unlinked applications`,
    });

    return res.json({ ok: true, deletedId: uniId });
  });

  // --- ADMIN SETTINGS: SCHOLARO DURATION CACHE & AUDIT LOGS ---
  app.get('/api/admin/durations', requireAuth, async (_req, res) => {
    const rows = await db
      .select()
      .from(educationDurationCache)
      .orderBy(educationDurationCache.countryKey, educationDurationCache.levelKey);
    res.json({
      durations: rows.map((r) => ({
        ...r,
        updatedAt: r.updatedAt.toISOString(),
      })),
    });
  });

  app.put('/api/admin/durations', requireAuth, requireAdmin, async (req, res) => {
    const parsed = UpsertDurationSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid duration rule.' });
    }
    const countryKey = parsed.data.countryKey.toLowerCase().replace(/\s+/g, '-');
    const [row] = await db
      .insert(educationDurationCache)
      .values({
        countryKey,
        levelKey: parsed.data.levelKey,
        durationYears: parsed.data.durationYears,
        source: 'admin_override',
        sourceUrl: 'https://www.scholaro.com/',
        notes: parsed.data.notes,
      })
      .onConflictDoUpdate({
        target: [educationDurationCache.countryKey, educationDurationCache.levelKey],
        set: {
          durationYears: parsed.data.durationYears,
          source: 'admin_override',
          notes: parsed.data.notes,
          updatedAt: new Date(),
        },
      })
      .returning();

    await writeAuditLog({
      actorUid: req.staffUser!.uid,
      actorEmail: req.staffUser!.email,
      action: 'DURATION_CACHE_UPDATED',
      entityType: 'duration_cache',
      entityId: String(row.id),
      details: `${countryKey} / ${parsed.data.levelKey} -> ${parsed.data.durationYears} yrs`,
    });

    return res.json({ duration: row });
  });

  app.delete('/api/admin/durations/:id', requireAuth, requireAdmin, async (req, res) => {
    const durId = Number(req.params.id);
    if (!Number.isInteger(durId) || durId <= 0) {
      return res.status(400).json({ error: 'Invalid duration entry ID.' });
    }
    const found = await db
      .select()
      .from(educationDurationCache)
      .where(eq(educationDurationCache.id, durId))
      .limit(1);
    if (!found[0]) {
      return res.status(404).json({ error: 'Duration entry not found.' });
    }
    await db.delete(educationDurationCache).where(eq(educationDurationCache.id, durId));
    await writeAuditLog({
      actorUid: req.staffUser!.uid,
      actorEmail: req.staffUser!.email,
      action: 'DURATION_CACHE_DELETED',
      entityType: 'duration_cache',
      entityId: String(durId),
      details: `Deleted duration rule ${found[0].countryKey} / ${found[0].levelKey} (${found[0].durationYears} yrs)`,
    });
    return res.json({ ok: true, deletedId: durId });
  });

  app.get('/api/admin/audit-logs', requireAuth, requireAdmin, async (_req, res) => {
    const rows = await db
      .select()
      .from(auditLogs)
      .orderBy(desc(auditLogs.createdAt))
      .limit(200);
    res.json({
      auditLogs: rows.map((l) => ({
        ...l,
        createdAt: l.createdAt.toISOString(),
      })),
    });
  });

  app.delete('/api/admin/audit-logs/:id', requireAuth, requireAdmin, async (req, res) => {
    const logId = Number(req.params.id);
    if (!Number.isInteger(logId) || logId <= 0) {
      return res.status(400).json({ error: 'Invalid audit log ID.' });
    }
    await db.delete(auditLogs).where(eq(auditLogs.id, logId));
    return res.json({ ok: true, deletedId: logId });
  });

  app.delete('/api/admin/audit-logs', requireAuth, requireAdmin, async (req, res) => {
    await db.delete(auditLogs);
    await writeAuditLog({
      actorUid: req.staffUser!.uid,
      actorEmail: req.staffUser!.email,
      action: 'AUDIT_LOGS_CLEARED',
      entityType: 'audit_logs',
      entityId: 'all',
      details: 'Cleared historical audit logs from Control Panel',
    });
    return res.json({ ok: true });
  });

  // --- CONTROL PANEL: STAFF USERS & ROLES ---
  app.get('/api/admin/users', requireAuth, requireAdmin, async (_req, res) => {
    const rows = await db.select().from(users).orderBy(asc(users.createdAt));
    return res.json({
      users: rows.map((u) => ({
        id: u.id,
        uid: u.uid,
        email: u.email,
        displayName: u.displayName,
        role: u.role === 'admin' ? 'admin' : 'staff',
        createdAt: u.createdAt.toISOString(),
      })),
    });
  });

  app.post('/api/admin/users', requireAuth, requireAdmin, async (req, res) => {
    const schema = z.object({
      email: z.string().trim().email().max(200),
      displayName: z.string().trim().min(1).max(120),
      role: z.enum(['admin', 'staff']).default('staff'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid staff user data.' });
    }
    const cleanEmail = parsed.data.email.toLowerCase();
    const existing = await db
      .select()
      .from(users)
      .where(ilike(users.email, cleanEmail))
      .limit(1);
    if (existing[0]) {
      return res.status(409).json({ error: `Account "${cleanEmail}" already exists.` });
    }
    const [created] = await db
      .insert(users)
      .values({
        uid: `invited:${cleanEmail}`,
        email: cleanEmail,
        displayName: parsed.data.displayName,
        role: parsed.data.role,
      })
      .returning();

    await writeAuditLog({
      actorUid: req.staffUser!.uid,
      actorEmail: req.staffUser!.email,
      action: 'STAFF_USER_ADDED',
      entityType: 'user',
      entityId: String(created.id),
      details: `Added staff account ${created.email} (${created.role})`,
    });

    return res.status(201).json({
      user: {
        id: created.id,
        uid: created.uid,
        email: created.email,
        displayName: created.displayName,
        role: created.role === 'admin' ? 'admin' : 'staff',
        createdAt: created.createdAt.toISOString(),
      },
    });
  });

  app.patch('/api/admin/users/:id', requireAuth, requireAdmin, async (req, res) => {
    const userId = Number(req.params.id);
    if (!Number.isInteger(userId) || userId <= 0) {
      return res.status(400).json({ error: 'Invalid user ID.' });
    }
    const schema = z.object({
      displayName: z.string().trim().min(1).max(120).optional(),
      role: z.enum(['admin', 'staff']).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid staff update payload.' });
    }
    const found = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!found[0]) {
      return res.status(404).json({ error: 'Staff user not found.' });
    }
    const target = found[0];
    const nextRole = parsed.data.role ?? (target.role === 'admin' ? 'admin' : 'staff');

    if (
      target.email.toLowerCase() === 'tuhinahamedbd3@gmail.com' &&
      nextRole !== 'admin'
    ) {
      return res.status(400).json({ error: 'Primary bootstrap admin cannot be demoted.' });
    }
    if (target.role === 'admin' && nextRole !== 'admin') {
      const admins = await db.select().from(users).where(eq(users.role, 'admin'));
      if (admins.length <= 1) {
        return res.status(400).json({ error: 'At least one admin must remain in the system.' });
      }
    }

    const [updated] = await db
      .update(users)
      .set({
        displayName: parsed.data.displayName ?? target.displayName,
        role: nextRole,
      })
      .where(eq(users.id, userId))
      .returning();

    await writeAuditLog({
      actorUid: req.staffUser!.uid,
      actorEmail: req.staffUser!.email,
      action: 'STAFF_USER_UPDATED',
      entityType: 'user',
      entityId: String(userId),
      details: `Updated ${updated.email} -> role: ${updated.role}, name: ${updated.displayName}`,
    });

    return res.json({
      user: {
        id: updated.id,
        uid: updated.uid,
        email: updated.email,
        displayName: updated.displayName,
        role: updated.role === 'admin' ? 'admin' : 'staff',
        createdAt: updated.createdAt.toISOString(),
      },
    });
  });

  app.delete('/api/admin/users/:id', requireAuth, requireAdmin, async (req, res) => {
    const userId = Number(req.params.id);
    if (!Number.isInteger(userId) || userId <= 0) {
      return res.status(400).json({ error: 'Invalid user ID.' });
    }
    const found = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!found[0]) {
      return res.status(404).json({ error: 'Staff user not found.' });
    }
    const target = found[0];
    if (target.uid === req.staffUser!.uid) {
      return res.status(400).json({ error: 'You cannot delete your own active session account.' });
    }
    if (target.email.toLowerCase() === 'tuhinahamedbd3@gmail.com') {
      return res.status(400).json({ error: 'Primary bootstrap admin cannot be deleted.' });
    }
    if (target.role === 'admin') {
      const admins = await db.select().from(users).where(eq(users.role, 'admin'));
      if (admins.length <= 1) {
        return res.status(400).json({ error: 'Cannot delete the final remaining admin.' });
      }
    }

    await db.delete(users).where(eq(users.id, userId));
    await writeAuditLog({
      actorUid: req.staffUser!.uid,
      actorEmail: req.staffUser!.email,
      action: 'STAFF_USER_DELETED',
      entityType: 'user',
      entityId: String(userId),
      details: `Removed staff user ${target.email} (${target.role})`,
    });
    return res.json({ ok: true, deletedId: userId });
  });

  // --- CONTROL PANEL: GLOBAL SYSTEM CONFIG, HEALTH SUMMARY & FULL BACKUP ---
  app.get('/api/control-panel/config', requireAuth, async (req, res) => {
    const config = getRuntimeCrmConfig();
    const isAdmin = req.staffUser?.role === 'admin';
    if (!isAdmin) {
      return res.json({ config, summary: null });
    }
    const [
      studRows,
      uniRows,
      majorRows,
      formRows,
      durRows,
      userRows,
      logRows,
    ] = await Promise.all([
      db.select({ id: students.id }).from(students).where(isNull(students.deletedAt)),
      db
        .select({
          id: universities.id,
          u: universities.defaultUsernameEncrypted,
          p: universities.defaultPasswordEncrypted,
        })
        .from(universities),
      db.select({ id: majors.id }).from(majors),
      db
        .select({ id: universityOfflineForms.id })
        .from(universityOfflineForms)
        .where(isNull(universityOfflineForms.deletedAt)),
      db.select({ id: educationDurationCache.id }).from(educationDurationCache),
      db.select({ id: users.id }).from(users),
      db.select({ id: auditLogs.id }).from(auditLogs),
    ]);

    return res.json({
      config,
      summary: {
        counts: {
          students: studRows.length,
          universities: uniRows.length,
          majors: majorRows.length,
          offlineForms: formRows.length,
          durations: durRows.length,
          staffUsers: userRows.length,
          auditLogs: logRows.length,
          universitiesWithCredentials: uniRows.filter((u) => Boolean(u.u || u.p)).length,
        },
        runtime: {
          dbConnected: true,
          encryptionReady: Boolean(process.env.CRM_ENCRYPTION_KEY || process.env.SESSION_SECRET || true),
          geminiConfigured: Boolean(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY),
          openaiConfigured: Boolean(process.env.OPENAI_API_KEY),
          activeProvider: config.aiEngine.provider,
          activeModel: config.aiEngine.primaryModel,
        },
      },
    });
  });

  app.put('/api/control-panel/config', requireAuth, requireAdmin, async (req, res) => {
    const body = req.body as Partial<CrmControlConfig> | undefined;
    if (!body || typeof body !== 'object') {
      return res.status(400).json({ error: 'Invalid configuration payload.' });
    }
    const saved = await saveCrmConfigToDb(body, req.staffUser!.uid);
    await writeAuditLog({
      actorUid: req.staffUser!.uid,
      actorEmail: req.staffUser!.email,
      action: 'CONTROL_PANEL_CONFIG_UPDATED',
      entityType: 'control_panel',
      entityId: 'global_config',
      details: `Updated Control Panel config (Provider: ${saved.aiEngine.provider}/${saved.aiEngine.primaryModel}, Rules: ${saved.offlineFormRules.filter((r) => r.enabled).length}/${saved.offlineFormRules.length})`,
    });
    return res.json({ ok: true, config: saved });
  });

  app.post('/api/control-panel/config/reset', requireAuth, requireAdmin, async (req, res) => {
    const config = await resetCrmConfigInDb(req.staffUser!.uid);
    await writeAuditLog({
      actorUid: req.staffUser!.uid,
      actorEmail: req.staffUser!.email,
      action: 'CONTROL_PANEL_CONFIG_RESET',
      entityType: 'control_panel',
      entityId: 'global_config',
      details: 'Reset Control Panel configuration to factory defaults',
    });
    return res.json({ ok: true, config });
  });

  app.get('/api/control-panel/backup', requireAuth, requireAdmin, async (req, res) => {
    const [studRows, uniRows, majorRows, formRows, durRows, appRows] = await Promise.all([
      db.select().from(students).where(isNull(students.deletedAt)).orderBy(desc(students.createdAt)),
      db.select().from(universities).orderBy(universities.name),
      db.select().from(majors).orderBy(majors.name),
      db
        .select()
        .from(universityOfflineForms)
        .where(isNull(universityOfflineForms.deletedAt))
        .orderBy(universityOfflineForms.id),
      db.select().from(educationDurationCache).orderBy(educationDurationCache.countryKey),
      db.select().from(applications).orderBy(applications.id),
    ]);

    await writeAuditLog({
      actorUid: req.staffUser!.uid,
      actorEmail: req.staffUser!.email,
      action: 'CRM_BACKUP_EXPORTED',
      entityType: 'control_panel',
      entityId: 'backup',
      details: `Exported CRM backup (${studRows.length} students, ${uniRows.length} universities, ${formRows.length} forms)`,
    });

    return res.json({
      exportedAt: new Date().toISOString(),
      config: getRuntimeCrmConfig(),
      universities: uniRows.map((u) => ({
        id: u.id,
        name: u.name,
        country: u.country,
        city: u.city,
        defaultPortalUrl: u.defaultPortalUrl,
        notes: u.notes,
      })),
      majors: majorRows,
      durations: durRows,
      offlineForms: formRows.map((f) => ({
        id: f.id,
        universityName: f.universityName,
        majorName: f.majorName,
        formTitle: f.formTitle,
        fillPrompt: f.fillPrompt,
        fileName: f.fileName,
        fileFormat: f.fileFormat,
        slots: f.slotsJson,
      })),
      students: studRows.map((s) => ({
        id: s.id,
        passportNumber: s.passportNumber,
        fullName: s.fullName,
        nationality: s.nationality,
        dateOfBirth: s.dateOfBirth,
        email: s.email,
        phone: s.phone,
        institutionName: s.institutionName,
        subjectMajor: s.subjectMajor,
        educationLevel: s.educationLevel,
        educationDuration: s.educationDuration,
      })),
      applications: appRows.map((a) => ({
        id: a.id,
        studentId: a.studentId,
        universityId: a.universityId,
        majorId: a.majorId,
        universityName: a.universityName,
        majorName: a.majorName,
        status: a.status,
      })),
    });
  });

  // --- UNIVERSITY OFFLINE FORMS (HIGHLIGHT, ANALYZE & AUTO-FILL) ---
  app.get('/api/offline-forms', requireAuth, async (req, res) => {
    try {
      const [rows, trashRows] = await Promise.all([
        db
          .select()
          .from(universityOfflineForms)
          .where(isNull(universityOfflineForms.deletedAt))
          .orderBy(desc(universityOfflineForms.updatedAt)),
        db
          .select({ id: universityOfflineForms.id })
          .from(universityOfflineForms)
          .where(isNotNull(universityOfflineForms.deletedAt)),
      ]);

      return res.json({
        trashCount: trashRows.length,
        forms: rows.map((f) => ({
          id: f.id,
          universityId: f.universityId,
          universityName: f.universityName,
          majorName: f.majorName || '',
          formTitle: f.formTitle,
          fillPrompt: f.fillPrompt || '',
          fileName: f.fileName,
          mimeType: f.mimeType,
          fileFormat: f.fileFormat,
          storageKey: f.storageKey,
          fileUrl: `/api/documents/file?key=${encodeURIComponent(f.storageKey)}`,
          pageCount: f.pageCount,
          slots: Array.isArray(f.slotsJson) ? f.slotsJson : [],
          createdByUid: f.createdByUid,
          createdAt: f.createdAt.toISOString(),
          updatedAt: f.updatedAt.toISOString(),
        })),
      });
    } catch (err) {
      console.error('GET /api/offline-forms error:', err);
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load offline forms.',
      });
    }
  });

  function shouldAutoReanalyzeDocxSlots(
    slots: OfflineFormSlot[],
    fillPrompt?: string,
    formMeta?: { formTitle?: string; universityName?: string; fileName?: string }
  ): boolean {
    if (!Array.isArray(slots) || slots.length < 6) return true;
    const allowCheckboxes = Boolean(
      fillPrompt && /(?:checkbox|check\s*box|tick\b|☑|打勾|勾选)/i.test(fillPrompt)
    );
    if (
      !allowCheckboxes &&
      slots.some((s) => s.mappedFieldKey.startsWith('checkbox'))
    ) {
      return true;
    }
    if (
      slots.some(
        (s) =>
          /months?\s*\/\s*years?|studied\s+in/i.test(
            `${s.detectedLabel || ''} ${s.docxLabelPrefix || ''}`
          ) && s.mappedFieldKey === 'country'
      )
    ) {
      return true;
    }
    if (
      slots.some(
        (s) =>
          /^(?:address|addr|地址|住址)/i.test((s.docxLabelPrefix || s.detectedLabel || '').trim()) &&
          s.mappedFieldKey === 'phone'
      )
    ) {
      return true;
    }
    if (
      slots.some(
        (s) =>
          /(?:当前学习|current\s*institution|enrolled\s*\/?\s*employed)/i.test(
            `${s.detectedLabel || ''} ${s.docxLabelPrefix || ''}`
          ) && s.mappedFieldKey === 'custom'
      )
    ) {
      return true;
    }
    if (
      slots.some(
        (s) =>
          /(?:work\s*experience|工作经历|从事工作|工作单位)/i.test(
            `${s.detectedLabel || ''} ${s.docxLabelPrefix || ''}`
          ) &&
          s.mappedFieldKey === 'custom'
      )
    ) {
      return true;
    }
    if (
      slots.some(
        (s) =>
          /(?:tel\s*&\s*e?-?mail|联系电话和邮箱)/i.test(
            `${s.detectedLabel || ''} ${s.docxLabelPrefix || ''}`
          ) &&
          (s.mappedFieldKey === 'fatherOccupation' || s.mappedFieldKey === 'motherOccupation')
      )
    ) {
      return true;
    }
    if (
      slots.some((s) =>
        /admissions@|gjjyxy@|\.edu\.cn|sjzmc\.cn|百色市|contact\s*information|联系方式/i.test(
          `${s.detectedLabel || ''} ${s.docxLabelPrefix || ''} ${s.docxTargetText || ''}`
        )
      )
    ) {
      return true;
    }
    if (
      slots.some(
        (s) =>
          /emergency\s*contact|紧急联系人/i.test(
            `${s.detectedLabel || ''} ${s.docxLabelPrefix || ''}`
          ) && s.mappedFieldKey.startsWith('referee')
      )
    ) {
      return true;
    }
    if (
      slots.some(
        (s) =>
          (s.mappedFieldKey === 'dateOfBirth' || s.mappedFieldKey === 'passportExpiryDate') &&
          /(?:月.*日|month.*day.*year)/i.test(
            `${s.detectedLabel || ''} ${s.docxLabelPrefix || ''}`
          )
      )
    ) {
      return true;
    }
    if (
      slots.some((s) => s.mappedFieldKey === 'dobMonth') &&
      !slots.some((s) => s.mappedFieldKey === 'dobDay')
    ) {
      return true;
    }
    if (
      slots.some((s) => s.mappedFieldKey === 'passportExpiryMonth') &&
      !slots.some((s) => s.mappedFieldKey === 'passportNumber')
    ) {
      return true;
    }
    if (
      slots.some(
        (s) =>
          s.mappedFieldKey === 'currentOccupation' &&
          (s.docxTargetText || '').startsWith('__UNDERSCORE_BLANK__')
      )
    ) {
      return true;
    }
    if (
      slots.some(
        (s) =>
          s.mappedFieldKey === 'custom' &&
          /(?:if\s*inconsistent|如不一致|日期\s*[:：]?\s*date|申请日期)/i.test(
            `${s.detectedLabel || ''} ${s.docxLabelPrefix || ''}`
          )
      )
    ) {
      return true;
    }
    if (
      slots.some((s) =>
        /guangzhou|guangdong|广州市越秀区|mmarufbd@|510098/i.test(
          `${s.detectedLabel || ''} ${s.docxLabelPrefix || ''} ${s.docxTargetText || ''}`
        )
      )
    ) {
      return true;
    }
    if (
      slots.some(
        (s) =>
          (s.mappedFieldKey === 'gender' || s.mappedFieldKey === 'maritalStatus') &&
          s.docxReplaceMode !== 'checkbox' &&
          /:p:\d+$/.test(s.docxLocator || '') &&
          /(?:男|女|单身|已婚|未婚|male|female|single|married|gender|marital)/i.test(
            `${s.docxTargetText || ''} ${s.detectedLabel || ''}`
          )
      )
    ) {
      return true;
    }
    if (
      slots.some(
        (s) =>
          /:hl:1$/.test(s.docxLocator || '') &&
          s.mappedFieldKey === 'country' &&
          /^country/i.test((s.detectedLabel || '').trim())
      )
    ) {
      return true;
    }
    const hasBrokenSlashOrToPrefix = slots.some((s) => {
      const target = s.docxTargetText || '';
      const isBlankMarker =
        target.startsWith('__UNDERLINE_BLANK__') || target.startsWith('__UNDERSCORE_BLANK__');
      const pref = (s.docxLabelPrefix || '').trim();
      return (
        isBlankMarker &&
        (pref === '/' || /^to$/i.test(pref)) &&
        typeof s.docxLabelOccurrence !== 'number'
      );
    });
    if (hasBrokenSlashOrToPrefix) {
      return true;
    }

    const metaText = `${formMeta?.universityName || ''} ${formMeta?.formTitle || ''} ${formMeta?.fileName || ''}`;
    const isLnpuMeta = /liaoning|petrochemical|\blnpu\b|辽宁石油化工/i.test(metaText);
    const hasLnpuLabelClues = slots.some((s) =>
      /签署日期|study\s+at\s+liaoning|\(\s*parent[\u2019']?s\s*name|（\s*家长姓名|学习时间|学习期限|本人正式授权|护照号/i.test(
        `${s.detectedLabel || ''} ${s.docxLabelPrefix || ''}`
      )
    );
    const passportCount = slots.filter((s) => s.mappedFieldKey === 'passportNumber').length;
    const hasStudyStartDay = slots.some((s) => s.mappedFieldKey === 'studyStartDay');
    const hasFatherId = slots.some((s) => s.mappedFieldKey === 'fatherIdOrPassport');
    const hasTargetUni = slots.some((s) => s.mappedFieldKey === 'targetUniversity');

    if (
      slots.some((s) => s.mappedFieldKey === 'fatherNationality') &&
      slots.some((s) => s.mappedFieldKey === 'sponsorRelation') &&
      !slots.some((s) => s.mappedFieldKey === 'fatherGender' || s.mappedFieldKey === 'sponsorGenderCheckText') &&
      slots.filter((s) => s.mappedFieldKey === 'gender').length >= 2
    ) {
      return true;
    }
    if (
      isLnpuMeta &&
      (!hasStudyStartDay || !hasFatherId || hasTargetUni || passportCount >= 4)
    ) {
      return true;
    }
    if (
      hasLnpuLabelClues &&
      (!hasStudyStartDay || !hasFatherId || hasTargetUni || passportCount >= 4)
    ) {
      return true;
    }
    if (passportCount >= 5 && hasTargetUni) {
      return true;
    }
    return false;
  }

  app.get('/api/offline-forms/trash', requireAuth, async (_req, res) => {
    const trashed = await db
      .select()
      .from(universityOfflineForms)
      .where(isNotNull(universityOfflineForms.deletedAt))
      .orderBy(desc(universityOfflineForms.deletedAt));
    const nowMs = Date.now();
    return res.json({
      forms: trashed.map((f) => {
        const deletedMs = f.deletedAt ? f.deletedAt.getTime() : nowMs;
        const elapsedDays = Math.floor((nowMs - deletedMs) / 86400000);
        return {
          id: f.id,
          universityName: f.universityName,
          formTitle: f.formTitle,
          fileName: f.fileName,
          fileFormat: f.fileFormat,
          deletedAt: (f.deletedAt || new Date()).toISOString(),
          daysLeft: Math.max(0, 30 - elapsedDays),
        };
      }),
    });
  });

  app.post('/api/offline-forms/:id/restore', requireAuth, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid offline form ID.' });
    }
    const found = await db
      .select()
      .from(universityOfflineForms)
      .where(and(eq(universityOfflineForms.id, id), isNotNull(universityOfflineForms.deletedAt)))
      .limit(1);
    if (!found[0]) {
      return res.status(404).json({ error: 'Trashed offline form not found.' });
    }
    await db
      .update(universityOfflineForms)
      .set({ deletedAt: null, deletedByUid: '', updatedAt: new Date() })
      .where(eq(universityOfflineForms.id, id));
    await writeAuditLog({
      actorUid: req.staffUser!.uid,
      actorEmail: req.staffUser!.email,
      action: 'OFFLINE_FORM_RESTORED',
      entityType: 'offline_form',
      entityId: String(id),
      details: `Restored offline form "${found[0].formTitle}" from Trash`,
    });
    return res.json({ ok: true, restoredId: id });
  });

  app.delete('/api/offline-forms/:id/permanent', requireAuth, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid offline form ID.' });
    }
    const found = await db
      .select()
      .from(universityOfflineForms)
      .where(eq(universityOfflineForms.id, id))
      .limit(1);
    if (!found[0]) {
      return res.status(404).json({ error: 'Offline form not found.' });
    }
    await permanentlyPurgeOfflineForms([id]);
    await writeAuditLog({
      actorUid: req.staffUser!.uid,
      actorEmail: req.staffUser!.email,
      action: 'OFFLINE_FORM_PERMANENT_DELETED',
      entityType: 'offline_form',
      entityId: String(id),
      details: `Permanently purged offline form "${found[0].formTitle}"`,
    });
    return res.json({ ok: true, deletedId: id });
  });

  app.get('/api/offline-forms/:id', requireAuth, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid offline form ID.' });
    }
    const found = await db
      .select()
      .from(universityOfflineForms)
      .where(and(eq(universityOfflineForms.id, id), isNull(universityOfflineForms.deletedAt)))
      .limit(1);
    if (!found[0]) {
      return res.status(404).json({ error: 'Offline form template not found.' });
    }
    const f = found[0];
    let currentSlots = (Array.isArray(f.slotsJson) ? f.slotsJson : []) as OfflineFormSlot[];
    let docxBlocks = undefined;
    if (f.fileFormat === 'docx') {
      try {
        const buf = await fileStorage.getObject(f.storageKey);
        const parsed = await parseDocxFormStructure(buf);
        docxBlocks = parsed.blocks;
        if (
          shouldAutoReanalyzeDocxSlots(currentSlots, f.fillPrompt || undefined, {
            formTitle: f.formTitle,
            universityName: f.universityName,
            fileName: f.fileName,
          })
        ) {
          const detected = await autoDetectOfflineFormSpotsWithAI({
            fileFormat: 'docx',
            fileBuffer: buf,
            mimeType: f.mimeType,
            fileName: f.fileName,
            fillPrompt: f.fillPrompt || undefined,
          });
          if (detected.length > 0) {
            currentSlots = detected;
            await db
              .update(universityOfflineForms)
              .set({ slotsJson: detected, updatedAt: new Date() })
              .where(eq(universityOfflineForms.id, f.id));
          }
        }
      } catch (err) {
        console.warn('Unable to parse DOCX blocks for offline form', id, err);
      }
    }
    return res.json({
      form: {
        id: f.id,
        universityId: f.universityId,
        universityName: f.universityName,
        majorName: f.majorName || '',
        formTitle: f.formTitle,
        fillPrompt: f.fillPrompt || '',
        fileName: f.fileName,
        mimeType: f.mimeType,
        fileFormat: f.fileFormat,
        storageKey: f.storageKey,
        fileUrl: `/api/documents/file?key=${encodeURIComponent(f.storageKey)}`,
        pageCount: f.pageCount,
        slots: currentSlots,
        docxBlocks,
        createdByUid: f.createdByUid,
        createdAt: f.createdAt.toISOString(),
        updatedAt: f.updatedAt.toISOString(),
      },
    });
  });

  const resolveOfflineFormUploadTargets = async (
    universityIdRaw: number,
    universityNameRaw: string,
    majorNameRaw: string
  ): Promise<{ universityId: number | null; universityName: string; majorName: string }> => {
    let universityId: number | null =
      Number.isInteger(universityIdRaw) && universityIdRaw > 0 ? universityIdRaw : null;
    let universityName = universityNameRaw.trim();
    if (universityId && !universityName) {
      const uRow = await db
        .select()
        .from(universities)
        .where(eq(universities.id, universityId))
        .limit(1);
      if (uRow[0]) universityName = uRow[0].name;
    }
    if (!universityName) {
      universityName = 'General University';
    }

    if (!universityId && universityName !== 'General University') {
      const existingUni = await db
        .select()
        .from(universities)
        .where(ilike(universities.name, universityName))
        .limit(1);
      if (existingUni[0]) {
        universityId = existingUni[0].id;
        universityName = existingUni[0].name;
      } else {
        const [newUni] = await db
          .insert(universities)
          .values({ name: universityName, country: 'China' })
          .onConflictDoNothing()
          .returning();
        if (newUni) {
          universityId = newUni.id;
          universityName = newUni.name;
        } else {
          const fallbackUni = await db
            .select()
            .from(universities)
            .where(ilike(universities.name, universityName))
            .limit(1);
          if (fallbackUni[0]) {
            universityId = fallbackUni[0].id;
            universityName = fallbackUni[0].name;
          }
        }
      }
    }

    const majorName = majorNameRaw.trim();
    if (majorName) {
      const existingMaj = await db
        .select()
        .from(majors)
        .where(ilike(majors.name, majorName))
        .limit(1);
      if (!existingMaj[0]) {
        await db
          .insert(majors)
          .values({ name: majorName, degreeLevel: 'Bachelor' })
          .onConflictDoNothing();
      }
    }

    return { universityId, universityName, majorName };
  };

  const processAndSaveOfflineFormFile = async (params: {
    file: Express.Multer.File;
    universityId: number | null;
    universityName: string;
    majorName: string;
    fillPrompt: string;
    formTitle: string;
    actorUid: string;
    actorEmail: string;
  }) => {
    const {
      file,
      universityId,
      universityName,
      majorName,
      fillPrompt,
      formTitle,
      actorUid,
      actorEmail,
    } = params;

    const ext = path.extname(file.originalname).toLowerCase();
    if (!['.doc', '.docx', '.pdf', '.jpg', '.jpeg', '.png', '.webp'].includes(ext)) {
      const err = new Error(
        `Unsupported format for "${file.originalname}". Supported formats: .doc, .docx, .pdf, .jpg, .png, .webp.`
      ) as Error & { statusCode?: number };
      err.statusCode = 400;
      throw err;
    }

    const avCheck = await scanFileForViruses(file.buffer, file.originalname);
    if (!avCheck.clean) {
      const err = new Error(avCheck.reason || 'File rejected by safety check.') as Error & {
        statusCode?: number;
      };
      err.statusCode = 400;
      throw err;
    }

    let normalized;
    try {
      normalized = await normalizeUploadedOfflineFormBuffer({
        fileBuffer: file.buffer,
        fileName: file.originalname,
        mimeType: file.mimetype || 'application/octet-stream',
      });
    } catch (e) {
      const err = new Error(
        e instanceof Error
          ? e.message
          : 'Unsupported Word format. Please Save As .docx and upload again.'
      ) as Error & { statusCode?: number };
      err.statusCode = 400;
      throw err;
    }

    const workingBuffer = normalized.buffer;
    const workingFileName = normalized.fileName;
    const workingMimeType = normalized.mimeType;
    const fileFormat = normalized.fileFormat;

    let pageCount = 1;
    let initialSlots: OfflineFormSlot[] = [];
    let docxBlocks = undefined;

    if (fileFormat === 'pdf') {
      try {
        const pdfDoc = await PDFDocument.load(workingBuffer, { ignoreEncryption: true });
        pageCount = Math.max(1, pdfDoc.getPageCount());
      } catch {
        pageCount = 1;
      }
      if (!fillPrompt) {
        try {
          initialSlots = await extractYellowHighlightsFromPdf(workingBuffer);
        } catch {
          initialSlots = [];
        }
      }
    } else if (fileFormat === 'docx') {
      try {
        const parsedDocx = await parseDocxFormStructure(workingBuffer);
        docxBlocks = parsedDocx.blocks;
        initialSlots = parsedDocx.suggestedSlots;
      } catch (e) {
        const err = new Error(
          e instanceof Error
            ? e.message
            : 'Unable to read Word form structure. Ensure it is a valid .doc or .docx file.'
        ) as Error & { statusCode?: number };
        err.statusCode = 400;
        throw err;
      }
    }

    if (fileFormat === 'docx' || fillPrompt || initialSlots.length === 0) {
      try {
        const aiSlots = await autoDetectOfflineFormSpotsWithAI({
          fileFormat,
          fileBuffer: workingBuffer,
          mimeType: workingMimeType,
          fileName: workingFileName,
          fillPrompt: fillPrompt || undefined,
        });
        if (aiSlots.length > 0) {
          initialSlots = aiSlots;
        }
      } catch (e) {
        console.warn('Offline form AI detection fallback:', e);
      }
    }

    initialSlots = applyPermanentOfflineFormRulesToSlots(
      initialSlots,
      fillPrompt || undefined
    );

    const stored = await fileStorage.putObject(workingBuffer, workingFileName, 'offline-forms');

    const [created] = await db
      .insert(universityOfflineForms)
      .values({
        universityId,
        universityName,
        majorName,
        formTitle,
        fillPrompt,
        fileName: workingFileName,
        mimeType: workingMimeType,
        fileFormat,
        storageKey: stored.storageKey,
        pageCount,
        slotsJson: initialSlots,
        createdByUid: actorUid,
      })
      .returning();

    await writeAuditLog({
      actorUid,
      actorEmail,
      action: 'OFFLINE_FORM_UPLOADED',
      entityType: 'offline_form',
      entityId: String(created.id),
      details: `Uploaded offline form "${formTitle}" (${fileFormat.toUpperCase()}) for ${universityName}`,
    });

    return {
      id: created.id,
      universityId: created.universityId,
      universityName: created.universityName,
      majorName: created.majorName || '',
      formTitle: created.formTitle,
      fillPrompt: created.fillPrompt || '',
      fileName: created.fileName,
      mimeType: created.mimeType,
      fileFormat: created.fileFormat,
      storageKey: created.storageKey,
      fileUrl: `/api/documents/file?key=${encodeURIComponent(created.storageKey)}`,
      pageCount: created.pageCount,
      slots: initialSlots,
      docxBlocks,
      createdByUid: created.createdByUid,
      createdAt: created.createdAt.toISOString(),
      updatedAt: created.updatedAt.toISOString(),
    };
  };

  app.post(
    '/api/offline-forms/upload',
    requireAuth,
    upload.single('file'),
    async (req, res) => {
      try {
        const file = req.file;
        if (!file) {
          return res.status(400).json({
            error: 'Upload a University Offline Application Form (.docx, .pdf, .jpg, or .png).',
          });
        }

        const targets = await resolveOfflineFormUploadTargets(
          Number(req.body?.universityId),
          String(req.body?.universityName || ''),
          String(req.body?.majorName || '')
        );
        const fillPrompt = String(req.body?.fillPrompt || '').trim();
        const cleanedBaseName = path.basename(
          file.originalname,
          path.extname(file.originalname)
        ).trim();
        const formTitle =
          String(req.body?.formTitle || '').trim() ||
          cleanedBaseName ||
          `${targets.universityName} Offline Application Form`;

        const form = await processAndSaveOfflineFormFile({
          file,
          universityId: targets.universityId,
          universityName: targets.universityName,
          majorName: targets.majorName,
          fillPrompt,
          formTitle,
          actorUid: req.staffUser!.uid,
          actorEmail: req.staffUser!.email,
        });

        return res.status(201).json({ form });
      } catch (err) {
        const statusCode =
          err && typeof err === 'object' && 'statusCode' in err && Number((err as { statusCode?: number }).statusCode) === 400
            ? 400
            : 500;
        if (statusCode === 500) {
          console.error('POST /api/offline-forms/upload error:', err);
        }
        return res.status(statusCode).json({
          error: err instanceof Error ? err.message : 'Failed to upload offline form.',
        });
      }
    }
  );

  app.post(
    '/api/offline-forms/upload-batch',
    requireAuth,
    upload.array('files', 25),
    async (req, res) => {
      try {
        const files = (Array.isArray(req.files) ? req.files : []) as Express.Multer.File[];
        if (files.length === 0) {
          return res.status(400).json({
            error: 'Upload at least one University Offline Application Form (.doc, .docx, .pdf, or image).',
          });
        }

        const targets = await resolveOfflineFormUploadTargets(
          Number(req.body?.universityId),
          String(req.body?.universityName || ''),
          String(req.body?.majorName || '')
        );
        const fillPrompt = String(req.body?.fillPrompt || '').trim();
        let customTitles: string[] = [];
        if (typeof req.body?.formTitles === 'string' && req.body.formTitles.trim()) {
          try {
            const parsed = JSON.parse(req.body.formTitles);
            if (Array.isArray(parsed)) {
              customTitles = parsed.map((v) => (typeof v === 'string' ? v.trim() : ''));
            }
          } catch {
            customTitles = [];
          }
        }

        const savedForms = [];
        const errors: Array<{ fileName: string; error: string }> = [];

        for (let i = 0; i < files.length; i++) {
          const f = files[i];
          const cleanedBaseName = path.basename(
            f.originalname,
            path.extname(f.originalname)
          ).trim();
          const formTitle =
            customTitles[i] ||
            cleanedBaseName ||
            `${targets.universityName} Form ${i + 1}`;
          try {
            const saved = await processAndSaveOfflineFormFile({
              file: f,
              universityId: targets.universityId,
              universityName: targets.universityName,
              majorName: targets.majorName,
              fillPrompt,
              formTitle,
              actorUid: req.staffUser!.uid,
              actorEmail: req.staffUser!.email,
            });
            savedForms.push(saved);
          } catch (fileErr) {
            errors.push({
              fileName: f.originalname,
              error: fileErr instanceof Error ? fileErr.message : 'Failed to upload file.',
            });
          }
        }

        if (savedForms.length === 0 && errors.length > 0) {
          return res.status(400).json({
            error: errors[0].error,
            forms: [],
            errors,
          });
        }

        return res.status(201).json({
          forms: savedForms,
          errors,
        });
      } catch (err) {
        console.error('POST /api/offline-forms/upload-batch error:', err);
        return res.status(500).json({
          error: err instanceof Error ? err.message : 'Failed to upload university forms.',
        });
      }
    }
  );

  app.post('/api/offline-forms/:id/auto-detect', requireAuth, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid offline form ID.' });
    }
    const found = await db
      .select()
      .from(universityOfflineForms)
      .where(eq(universityOfflineForms.id, id))
      .limit(1);
    if (!found[0]) {
      return res.status(404).json({ error: 'Offline form not found.' });
    }
    const f = found[0];
    try {
      const buf = await fileStorage.getObject(f.storageKey);
      const effectivePrompt =
        typeof req.body?.fillPrompt === 'string'
          ? req.body.fillPrompt.trim() || undefined
          : f.fillPrompt || undefined;
      const detectedSlots = applyPermanentOfflineFormRulesToSlots(
        await autoDetectOfflineFormSpotsWithAI({
          fileFormat: f.fileFormat as 'docx' | 'pdf' | 'image',
          fileBuffer: buf,
          mimeType: f.mimeType,
          fileName: f.fileName,
          fillPrompt: effectivePrompt,
        }),
        effectivePrompt
      );

      await db
        .update(universityOfflineForms)
        .set({ slotsJson: detectedSlots, updatedAt: new Date() })
        .where(eq(universityOfflineForms.id, id));

      await writeAuditLog({
        actorUid: req.staffUser!.uid,
        actorEmail: req.staffUser!.email,
        action: 'OFFLINE_FORM_AUTO_DETECTED',
        entityType: 'offline_form',
        entityId: String(id),
        details: `Re-analyzed "${f.formTitle}" (${detectedSlots.length} field(s))`,
      });

      return res.json({ slots: detectedSlots });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'AI blank spot detection failed.',
      });
    }
  });

  app.post('/api/offline-forms/:id/analyze', requireAuth, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid offline form ID.' });
    }
    const found = await db
      .select()
      .from(universityOfflineForms)
      .where(eq(universityOfflineForms.id, id))
      .limit(1);
    if (!found[0]) {
      return res.status(404).json({ error: 'Offline form not found.' });
    }
    const f = found[0];
    const incomingSlots = Array.isArray(req.body?.slots)
      ? (req.body.slots as OfflineFormSlot[])
      : (f.slotsJson as OfflineFormSlot[]);

    if (!Array.isArray(incomingSlots) || incomingSlots.length === 0) {
      return res.status(400).json({
        error: 'Highlight at least one blank spot/box on the form before analyzing.',
      });
    }

    try {
      const buf = await fileStorage.getObject(f.storageKey);
      let docxPlainText: string | undefined;
      if (f.fileFormat === 'docx') {
        const parsed = await parseDocxFormStructure(buf);
        docxPlainText = parsed.plainTextSummary;
      }

      const analyzedPrompt =
        typeof req.body?.fillPrompt === 'string' ? req.body.fillPrompt : f.fillPrompt || undefined;
      const analyzedSlots = applyPermanentOfflineFormRulesToSlots(
        await analyzeOfflineFormSlotsWithAI({
          fileFormat: f.fileFormat as 'docx' | 'pdf' | 'image',
          fileBuffer: buf,
          mimeType: f.mimeType,
          fileName: f.fileName,
          slots: incomingSlots,
          docxPlainText,
          fillPrompt: analyzedPrompt,
        }),
        analyzedPrompt
      );

      await db
        .update(universityOfflineForms)
        .set({ slotsJson: analyzedSlots, updatedAt: new Date() })
        .where(eq(universityOfflineForms.id, id));

      await writeAuditLog({
        actorUid: req.staffUser!.uid,
        actorEmail: req.staffUser!.email,
        action: 'OFFLINE_FORM_ANALYZED',
        entityType: 'offline_form',
        entityId: String(id),
        details: `Analyzed ${analyzedSlots.length} highlighted field(s) for ${f.universityName}`,
      });

      return res.json({ slots: analyzedSlots });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to analyze highlighted boxes.',
      });
    }
  });

  app.patch('/api/offline-forms/:id', requireAuth, requireAdmin, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid offline form ID.' });
    }
    const schema = z.object({
      formTitle: z.string().trim().min(1).max(200).optional(),
      universityName: z.string().trim().min(1).max(200).optional(),
      majorName: z.string().trim().max(200).optional(),
      fillPrompt: z.string().max(4000).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid offline form update.' });
    }
    const found = await db
      .select()
      .from(universityOfflineForms)
      .where(eq(universityOfflineForms.id, id))
      .limit(1);
    if (!found[0]) {
      return res.status(404).json({ error: 'Offline form not found.' });
    }
    const d = parsed.data;
    let nextUniId = found[0].universityId;
    if (d.universityName && d.universityName !== found[0].universityName) {
      const uniMatch = await db
        .select()
        .from(universities)
        .where(ilike(universities.name, d.universityName))
        .limit(1);
      nextUniId = uniMatch[0]?.id ?? null;
    }

    const [updated] = await db
      .update(universityOfflineForms)
      .set({
        formTitle: d.formTitle ?? found[0].formTitle,
        universityName: d.universityName ?? found[0].universityName,
        universityId: nextUniId,
        majorName: d.majorName !== undefined ? d.majorName : found[0].majorName,
        fillPrompt: d.fillPrompt !== undefined ? d.fillPrompt : found[0].fillPrompt,
        updatedAt: new Date(),
      })
      .where(eq(universityOfflineForms.id, id))
      .returning();

    await writeAuditLog({
      actorUid: req.staffUser!.uid,
      actorEmail: req.staffUser!.email,
      action: 'OFFLINE_FORM_UPDATED',
      entityType: 'offline_form',
      entityId: String(id),
      details: `Updated offline form "${updated.formTitle}" for ${updated.universityName}`,
    });

    return res.json({ ok: true, form: updated });
  });

  app.put('/api/offline-forms/:id/slots', requireAuth, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid offline form ID.' });
    }
    const slots = Array.isArray(req.body?.slots) ? (req.body.slots as OfflineFormSlot[]) : [];
    const nextUniversityName =
      typeof req.body?.universityName === 'string' && req.body.universityName.trim()
        ? req.body.universityName.trim()
        : undefined;
    const nextFormTitle =
      typeof req.body?.formTitle === 'string' && req.body.formTitle.trim()
        ? req.body.formTitle.trim()
        : undefined;
    const nextFillPrompt =
      typeof req.body?.fillPrompt === 'string' ? req.body.fillPrompt.trim() : undefined;

    await db
      .update(universityOfflineForms)
      .set({
        slotsJson: slots,
        ...(nextUniversityName ? { universityName: nextUniversityName } : {}),
        ...(nextFormTitle ? { formTitle: nextFormTitle } : {}),
        ...(nextFillPrompt !== undefined ? { fillPrompt: nextFillPrompt } : {}),
        updatedAt: new Date(),
      })
      .where(eq(universityOfflineForms.id, id));

    return res.json({ ok: true, slots });
  });

  app.post('/api/offline-forms/delete-bundle', requireAuth, async (req, res) => {
    const schema = z.object({
      formIds: z.array(z.number().int().positive()).min(1).max(100),
      permanent: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Valid formIds array is required.' });
    }
    const found = await db
      .select()
      .from(universityOfflineForms)
      .where(inArray(universityOfflineForms.id, parsed.data.formIds));

    if (found.length === 0) {
      return res.status(404).json({ error: 'No matching offline forms found.' });
    }

    const idsToDelete = found.map((f) => f.id);
    const permanent = parsed.data.permanent === true || req.query.permanent === 'true';

    if (permanent) {
      await permanentlyPurgeOfflineForms(idsToDelete);
    } else {
      await db
        .update(universityOfflineForms)
        .set({ deletedAt: new Date(), deletedByUid: req.staffUser!.uid })
        .where(inArray(universityOfflineForms.id, idsToDelete));
    }

    await writeAuditLog({
      actorUid: req.staffUser!.uid,
      actorEmail: req.staffUser!.email,
      action: permanent ? 'OFFLINE_FORM_BUNDLE_PERMANENT_DELETED' : 'OFFLINE_FORM_BUNDLE_TRASHED',
      entityType: 'offline_form',
      entityId: idsToDelete.join(','),
      details: `${permanent ? 'Permanently deleted' : 'Moved to Trash (30d)'} ${found.length} offline form(s) for ${found[0].universityName}`,
    });

    return res.json({ ok: true, deletedIds: idsToDelete, softDeleted: !permanent });
  });

  app.delete('/api/offline-forms/:id', requireAuth, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid offline form ID.' });
    }
    const found = await db
      .select()
      .from(universityOfflineForms)
      .where(eq(universityOfflineForms.id, id))
      .limit(1);
    if (!found[0]) {
      return res.status(404).json({ error: 'Offline form not found.' });
    }
    const permanent = req.query.permanent === 'true';
    if (permanent) {
      await permanentlyPurgeOfflineForms([id]);
    } else {
      await db
        .update(universityOfflineForms)
        .set({ deletedAt: new Date(), deletedByUid: req.staffUser!.uid })
        .where(eq(universityOfflineForms.id, id));
    }
    await writeAuditLog({
      actorUid: req.staffUser!.uid,
      actorEmail: req.staffUser!.email,
      action: permanent ? 'OFFLINE_FORM_PERMANENT_DELETED' : 'OFFLINE_FORM_TRASHED',
      entityType: 'offline_form',
      entityId: String(id),
      details: `${permanent ? 'Permanently deleted' : 'Moved to Trash (30d)'} offline form "${found[0].formTitle}" (${found[0].fileName}) for ${found[0].universityName}`,
    });
    return res.json({ ok: true, softDeleted: !permanent });
  });

  app.post('/api/offline-forms/:id/fill-preview', requireAuth, async (req, res) => {
    const formId = Number(req.params.id);
    const studentId = Number(req.body?.studentId);
    if (!Number.isInteger(formId) || formId <= 0 || !Number.isInteger(studentId) || studentId <= 0) {
      return res.status(400).json({ error: 'Valid offline form ID and student ID are required.' });
    }

    const [formRows, studentRows, appRows] = await Promise.all([
      db
        .select()
        .from(universityOfflineForms)
        .where(and(eq(universityOfflineForms.id, formId), isNull(universityOfflineForms.deletedAt)))
        .limit(1),
      db
        .select()
        .from(students)
        .where(and(eq(students.id, studentId), isNull(students.deletedAt)))
        .limit(1),
      db
        .select()
        .from(applications)
        .where(eq(applications.studentId, studentId))
        .orderBy(desc(applications.createdAt)),
    ]);

    if (!formRows[0]) return res.status(404).json({ error: 'Offline form template not found.' });
    if (!studentRows[0]) return res.status(404).json({ error: 'Student portfolio not found.' });

    const f = formRows[0];
    const s = studentRows[0];
    let slots = (Array.isArray(f.slotsJson) ? f.slotsJson : []) as OfflineFormSlot[];
    if (
      f.fileFormat === 'docx' &&
      shouldAutoReanalyzeDocxSlots(slots, f.fillPrompt || undefined, {
        formTitle: f.formTitle,
        universityName: f.universityName,
        fileName: f.fileName,
      })
    ) {
      try {
        const buf = await fileStorage.getObject(f.storageKey);
        const detected = await autoDetectOfflineFormSpotsWithAI({
          fileFormat: 'docx',
          fileBuffer: buf,
          mimeType: f.mimeType,
          fileName: f.fileName,
          fillPrompt: f.fillPrompt || undefined,
        });
        if (detected.length > 0) {
          slots = detected;
          await db
            .update(universityOfflineForms)
            .set({ slotsJson: detected, updatedAt: new Date() })
            .where(eq(universityOfflineForms.id, f.id));
        }
      } catch (err) {
        console.warn(`Fill-preview DOCX auto-upgrade failed for form ${f.id}:`, err);
      }
    }
    if (slots.length === 0) {
      return res.status(400).json({
        error: 'This offline form has no highlighted boxes yet. Highlight and analyze fields first.',
      });
    }

    const decryptedAddress = decryptSecret(s.addressEncrypted);
    const decryptedFatherId = decryptSecret(s.fatherIdEncrypted);
    const decryptedMotherId = decryptSecret(s.motherIdEncrypted);
    const profileExt = buildPortfolioProfileFromStudent(s, {
      address: decryptedAddress,
      fatherIdOrPassport: decryptedFatherId,
      motherIdOrPassport: decryptedMotherId,
    });

    const effectiveAddress =
      decryptedAddress.trim() ||
      buildFallbackAddressFromBirthplace(s.placeOfBirth, profileExt.country || s.nationality).address;

    const matchingApp =
      appRows.find((a) =>
        f.universityId
          ? a.universityId === f.universityId
          : a.universityName.toLowerCase().includes(f.universityName.toLowerCase())
      ) || appRows[0];

    const valuesBySlotId = await resolveOfflineFormValuesForStudent(
      slots,
      {
        fullName: s.fullName,
        surname: s.surname,
        givenName: s.givenName,
        passportNumber: s.passportNumber,
        passportIssueDate: s.passportIssueDate,
        passportExpiryDate: s.passportExpiryDate,
        nationality: s.nationality,
        placeOfBirth: s.placeOfBirth,
        dateOfBirth: s.dateOfBirth,
        phone: s.phone,
        email: s.email,
        address: effectiveAddress,
        profileExt,
        targetUniversity: matchingApp?.universityName || f.universityName,
        targetMajor: matchingApp?.majorName || f.majorName || '',
      },
      undefined,
      f.fillPrompt || undefined
    );

    return res.json({
      valuesBySlotId,
      studentName: s.fullName,
      passportNumber: s.passportNumber,
    });
  });

  app.post('/api/offline-forms/:id/download-filled', requireAuth, async (req, res) => {
    const formId = Number(req.params.id);
    const studentId = Number(req.body?.studentId);
    if (!Number.isInteger(formId) || formId <= 0 || !Number.isInteger(studentId) || studentId <= 0) {
      return res.status(400).json({ error: 'Valid offline form ID and student ID are required.' });
    }

    const [formRows, studentRows] = await Promise.all([
      db
        .select()
        .from(universityOfflineForms)
        .where(and(eq(universityOfflineForms.id, formId), isNull(universityOfflineForms.deletedAt)))
        .limit(1),
      db
        .select()
        .from(students)
        .where(and(eq(students.id, studentId), isNull(students.deletedAt)))
        .limit(1),
    ]);
    if (!formRows[0]) return res.status(404).json({ error: 'Offline form template not found.' });
    if (!studentRows[0]) return res.status(404).json({ error: 'Student portfolio not found.' });

    const f = formRows[0];
    const s = studentRows[0];
    let slots = (Array.isArray(f.slotsJson) ? f.slotsJson : []) as OfflineFormSlot[];
    const valuesBySlotId = (req.body?.valuesBySlotId || {}) as Record<string, string>;

    try {
      const [origBuf, studentDocs] = await Promise.all([
        fileStorage.getObject(f.storageKey),
        db.select().from(studentDocuments).where(eq(studentDocuments.studentId, studentId)),
      ]);
      if (
        f.fileFormat === 'docx' &&
        shouldAutoReanalyzeDocxSlots(slots, f.fillPrompt || undefined, {
          formTitle: f.formTitle,
          universityName: f.universityName,
          fileName: f.fileName,
        })
      ) {
        try {
          const detected = await autoDetectOfflineFormSpotsWithAI({
            fileFormat: 'docx',
            fileBuffer: origBuf,
            mimeType: f.mimeType,
            fileName: f.fileName,
            fillPrompt: f.fillPrompt || undefined,
          });
          if (detected.length > 0) {
            slots = detected;
            await db
              .update(universityOfflineForms)
              .set({ slotsJson: detected, updatedAt: new Date() })
              .where(eq(universityOfflineForms.id, f.id));
          }
        } catch (err) {
          console.warn(`Download-filled DOCX auto-upgrade failed for form ${f.id}:`, err);
        }
      }

      let studentPhotoBuffer: Buffer | null = null;
      const needsPhoto = slots.some((sl) => sl.mappedFieldKey === 'studentPhoto');
      if (needsPhoto) {
        const sJson = (s.resolvedFieldsJson || {}) as Record<string, unknown>;
        const sExt = (sJson._portfolioProfile || {}) as { photoStorageKey?: string };
        const photoDoc = pickBestStudentPhotoDoc(studentDocs, sExt.photoStorageKey);
        if (photoDoc) {
          studentPhotoBuffer = await fileStorage.getObject(photoDoc.storageKey).catch(() => null);
        }
      }

      const rendered = await renderFilledOfflineFormBuffer({
        fileFormat: f.fileFormat as 'docx' | 'pdf' | 'image',
        fileBuffer: origBuf,
        mimeType: f.mimeType,
        slots,
        valuesBySlotId,
        studentPhotoBuffer,
      });

      await writeAuditLog({
        actorUid: req.staffUser!.uid,
        actorEmail: req.staffUser!.email,
        action: 'OFFLINE_FORM_FILLED',
        entityType: 'student',
        entityId: String(studentId),
        details: `Generated filled ${rendered.downloadExt.toUpperCase()} offline form "${f.formTitle}" for ${s.fullName}`,
      });

      const safeStudent = s.fullName.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 32) || `Student_${s.id}`;
      const safeUni = f.universityName.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 32) || 'University';
      res.setHeader('Content-Type', rendered.mimeType);
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="FILLED_${safeStudent}_${safeUni}.${rendered.downloadExt}"`
      );
      return res.send(rendered.buffer);
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to generate filled offline form.',
      });
    }
  });

  app.post('/api/offline-forms/parse-text', requireAuth, async (req, res) => {
    const rawText = typeof req.body?.rawText === 'string' ? req.body.rawText : '';
    const targetKeys = Array.isArray(req.body?.targetKeys)
      ? req.body.targetKeys.filter((k: unknown): k is string => typeof k === 'string')
      : [];
    if (!rawText.trim()) {
      return res.status(400).json({ error: 'Paste student information text first.' });
    }
    try {
      const fields = await parseQuickTextToOfflineFieldValues(rawText, targetKeys);
      return res.json({ fields });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to extract information from text.',
      });
    }
  });

  app.post('/api/offline-forms/inspect-bundle', requireAuth, async (req, res) => {
    const rawFormIds = Array.isArray(req.body?.formIds) ? req.body.formIds : [];
    const formIds = rawFormIds
      .map((id: unknown) => Number(id))
      .filter((id: number) => Number.isInteger(id) && id > 0);
    const studentId = req.body?.studentId ? Number(req.body.studentId) : undefined;

    if (formIds.length === 0) {
      return res.status(400).json({ error: 'At least one offline form ID is required.' });
    }

    const formRows = await db
      .select()
      .from(universityOfflineForms)
      .where(and(inArray(universityOfflineForms.id, formIds), isNull(universityOfflineForms.deletedAt)))
      .orderBy(asc(universityOfflineForms.id));

    if (formRows.length === 0) {
      return res.status(404).json({ error: 'Offline form template(s) not found.' });
    }

    let baseCtx: ReturnType<typeof createEmptyStudentFillContext> | undefined;
    let hasStudentPhoto = false;
    let studentName = '';
    let passportNumber = '';

    if (studentId && Number.isInteger(studentId) && studentId > 0) {
      const [studentRows, appRows, docs] = await Promise.all([
        db
          .select()
          .from(students)
          .where(and(eq(students.id, studentId), isNull(students.deletedAt)))
          .limit(1),
        db
          .select()
          .from(applications)
          .where(eq(applications.studentId, studentId))
          .orderBy(desc(applications.createdAt)),
        db.select().from(studentDocuments).where(eq(studentDocuments.studentId, studentId)),
      ]);

      const s = studentRows[0];
      if (!s) {
        return res.status(404).json({ error: 'Student portfolio not found.' });
      }

      studentName = s.fullName;
      passportNumber = s.passportNumber;

      const decryptedAddress = decryptSecret(s.addressEncrypted);
      const decryptedFatherId = decryptSecret(s.fatherIdEncrypted);
      const decryptedMotherId = decryptSecret(s.motherIdEncrypted);
      const profileExt = buildPortfolioProfileFromStudent(s, {
        address: decryptedAddress,
        fatherIdOrPassport: decryptedFatherId,
        motherIdOrPassport: decryptedMotherId,
      });

      const primaryUni = formRows[0];
      const matchingApp =
        appRows.find((a) =>
          primaryUni.universityId
            ? a.universityId === primaryUni.universityId
            : a.universityName.toLowerCase().includes(primaryUni.universityName.toLowerCase())
        ) || appRows[0];

      const photoDoc = pickBestStudentPhotoDoc(docs, profileExt.photoStorageKey);
      hasStudentPhoto = Boolean(photoDoc);

      baseCtx = {
        fullName: s.fullName,
        surname: s.surname,
        givenName: s.givenName,
        passportNumber: s.passportNumber,
        passportIssueDate: s.passportIssueDate,
        passportExpiryDate: s.passportExpiryDate,
        nationality: s.nationality,
        placeOfBirth: s.placeOfBirth,
        dateOfBirth: s.dateOfBirth,
        phone: s.phone,
        email: s.email,
        address: decryptedAddress.trim(),
        profileExt,
        targetUniversity: matchingApp?.universityName || primaryUni.universityName,
        targetMajor: matchingApp?.majorName || primaryUni.majorName || '',
      };
    }

    // Lazily analyze or upgrade stale DOCX slots so old templates (e.g., Youjiang 2-slot or pre-rule Xingtai) work seamlessly
    for (const f of formRows) {
      const existingSlots = Array.isArray(f.slotsJson) ? (f.slotsJson as OfflineFormSlot[]) : [];
      if (
        f.fileFormat === 'docx' &&
        shouldAutoReanalyzeDocxSlots(existingSlots, f.fillPrompt || undefined, {
          formTitle: f.formTitle,
          universityName: f.universityName,
          fileName: f.fileName,
        })
      ) {
        try {
          const buf = await fileStorage.getObject(f.storageKey);
          const detected = await autoDetectOfflineFormSpotsWithAI({
            fileFormat: 'docx',
            fileBuffer: buf,
            mimeType: f.mimeType,
            fileName: f.fileName,
            fillPrompt: f.fillPrompt || undefined,
          });
          if (detected.length > 0) {
            f.slotsJson = detected;
            await db
              .update(universityOfflineForms)
              .set({ slotsJson: detected, updatedAt: new Date() })
              .where(eq(universityOfflineForms.id, f.id));
          }
        } catch (err) {
          console.warn(`Lazy DOCX slot auto-detect failed for form ${f.id}:`, err);
        }
      }
    }

    const fields = inspectRequiredFieldsForBundle(
      formRows.map((f) => ({
        formTitle: f.formTitle,
        slots: (Array.isArray(f.slotsJson) ? f.slotsJson : []) as OfflineFormSlot[],
      })),
      baseCtx,
      hasStudentPhoto
    );

    return res.json({
      fields,
      hasStudentPhoto,
      studentName,
      passportNumber,
      formSummaries: formRows.map((f) => ({
        id: f.id,
        formTitle: f.formTitle,
        universityName: f.universityName,
        majorName: f.majorName || '',
        fillPrompt: f.fillPrompt || '',
        fileFormat: f.fileFormat,
        slotCount: Array.isArray(f.slotsJson) ? f.slotsJson.length : 0,
      })),
    });
  });

  async function generateFilledOfflineFormsDownload(params: {
    formRows: Array<typeof universityOfflineForms.$inferSelect>;
    studentId?: number;
    fieldValues?: Record<string, string>;
    photoBase64?: string;
    mode: 'single' | 'zip';
    staffUser: { uid: string; email: string };
    preferredApp?: { universityName: string; majorName: string } | null;
  }): Promise<{ buffer: Buffer; mimeType: string; downloadName: string }> {
    const {
      formRows,
      studentId,
      fieldValues = {},
      photoBase64 = '',
      mode,
      staffUser,
      preferredApp = null,
    } = params;

    let baseCtx = createEmptyStudentFillContext(
      preferredApp?.universityName || formRows[0].universityName
    );
    let studentPhotoBuffer: Buffer | null = null;
    let displayStudentName = fieldValues.fullName?.trim() || 'Quick_Fill';

    if (studentId && Number.isInteger(studentId) && studentId > 0) {
      const [studentRows, appRows, docs] = await Promise.all([
        db
          .select()
          .from(students)
          .where(and(eq(students.id, studentId), isNull(students.deletedAt)))
          .limit(1),
        db
          .select()
          .from(applications)
          .where(eq(applications.studentId, studentId))
          .orderBy(desc(applications.createdAt)),
        db.select().from(studentDocuments).where(eq(studentDocuments.studentId, studentId)),
      ]);
      const s = studentRows[0];
      if (!s) {
        const err = new Error('Student portfolio not found.') as Error & { statusCode?: number };
        err.statusCode = 404;
        throw err;
      }
      displayStudentName = s.fullName;

      const decryptedAddress = decryptSecret(s.addressEncrypted);
      const decryptedFatherId = decryptSecret(s.fatherIdEncrypted);
      const decryptedMotherId = decryptSecret(s.motherIdEncrypted);
      const profileExt = buildPortfolioProfileFromStudent(s, {
        address: decryptedAddress,
        fatherIdOrPassport: decryptedFatherId,
        motherIdOrPassport: decryptedMotherId,
      });

      const effectiveAddress =
        decryptedAddress.trim() ||
        buildFallbackAddressFromBirthplace(s.placeOfBirth, profileExt.country || s.nationality)
          .address;

      const primaryUni = formRows[0];
      const matchingApp =
        preferredApp ||
        appRows.find((a) =>
          primaryUni.universityId
            ? a.universityId === primaryUni.universityId
            : a.universityName.toLowerCase().includes(primaryUni.universityName.toLowerCase())
        ) ||
        appRows[0];

      baseCtx = {
        fullName: s.fullName,
        surname: s.surname,
        givenName: s.givenName,
        passportNumber: s.passportNumber,
        passportIssueDate: s.passportIssueDate,
        passportExpiryDate: s.passportExpiryDate,
        nationality: s.nationality,
        placeOfBirth: s.placeOfBirth,
        dateOfBirth: s.dateOfBirth,
        phone: s.phone,
        email: s.email,
        address: effectiveAddress,
        profileExt,
        targetUniversity: matchingApp?.universityName || primaryUni.universityName,
        targetMajor: matchingApp?.majorName || primaryUni.majorName || '',
      };

      const photoDoc = pickBestStudentPhotoDoc(docs, profileExt.photoStorageKey);
      if (photoDoc) {
        studentPhotoBuffer = await fileStorage.getObject(photoDoc.storageKey).catch(() => null);
      }
    }

    if (photoBase64) {
      const rawB64 = photoBase64.replace(/^data:[^;]+;base64,/i, '');
      try {
        const decoded = Buffer.from(rawB64, 'base64');
        if (decoded.length > 0) studentPhotoBuffer = decoded;
      } catch {
        // Ignore invalid base64
      }
    }

    const renderedFiles: Array<{
      fileName: string;
      mimeType: string;
      downloadExt: string;
      buffer: Buffer;
    }> = [];

    for (let i = 0; i < formRows.length; i++) {
      const f = formRows[i];
      let slots = (Array.isArray(f.slotsJson) ? f.slotsJson : []) as OfflineFormSlot[];
      const origBuf = await fileStorage.getObject(f.storageKey);
      if (
        f.fileFormat === 'docx' &&
        shouldAutoReanalyzeDocxSlots(slots, f.fillPrompt || undefined, {
          formTitle: f.formTitle,
          universityName: f.universityName,
          fileName: f.fileName,
        })
      ) {
        try {
          const detected = await autoDetectOfflineFormSpotsWithAI({
            fileFormat: 'docx',
            fileBuffer: origBuf,
            mimeType: f.mimeType,
            fileName: f.fileName,
            fillPrompt: f.fillPrompt || undefined,
          });
          if (detected.length > 0) {
            slots = detected;
            await db
              .update(universityOfflineForms)
              .set({ slotsJson: detected, updatedAt: new Date() })
              .where(eq(universityOfflineForms.id, f.id));
          }
        } catch (err) {
          console.warn(`Fill-bundle DOCX auto-detect fallback failed for form ${f.id}:`, err);
        }
      }
      const formCtx =
        !baseCtx.targetMajor && f.majorName
          ? { ...baseCtx, targetMajor: f.majorName }
          : baseCtx;
      const valuesBySlotId = await resolveOfflineFormValuesForStudent(
        slots,
        formCtx,
        fieldValues,
        f.fillPrompt || undefined
      );
      const rendered = await renderFilledOfflineFormBuffer({
        fileFormat: f.fileFormat as 'docx' | 'pdf' | 'image',
        fileBuffer: origBuf,
        mimeType: f.mimeType,
        slots,
        valuesBySlotId,
        studentPhotoBuffer,
      });
      const safeForm =
        f.formTitle.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 42) ||
        `Form_${f.id}`;
      const safeStud =
        displayStudentName.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 28) ||
        'Student';
      renderedFiles.push({
        fileName: `${String(i + 1).padStart(2, '0')}_${safeForm}_${safeStud}.${rendered.downloadExt}`,
        mimeType: rendered.mimeType,
        downloadExt: rendered.downloadExt,
        buffer: rendered.buffer,
      });
    }

    await writeAuditLog({
      actorUid: staffUser.uid,
      actorEmail: staffUser.email,
      action: 'OFFLINE_FORM_FILLED',
      entityType: 'student',
      entityId: studentId ? String(studentId) : 'quick_paste',
      details: `Generated ${renderedFiles.length} filled offline form(s) for ${preferredApp?.universityName || formRows[0].universityName} (${displayStudentName})`,
    });

    const safeUni =
      (preferredApp?.universityName || formRows[0].universityName)
        .replace(/[^a-zA-Z0-9_-]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 32) || 'University';
    const safeStud =
      displayStudentName
        .replace(/[^a-zA-Z0-9_-]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 28) || 'Student';

    if (renderedFiles.length === 1 || mode === 'single') {
      const first = renderedFiles[0];
      return {
        buffer: first.buffer,
        mimeType: first.mimeType,
        downloadName: `FILLED_${safeStud}_${safeUni}.${first.downloadExt}`,
      };
    }

    const zip = new JSZip();
    for (const rf of renderedFiles) {
      zip.file(rf.fileName, rf.buffer);
    }
    const zipBuf = await zip.generateAsync({ type: 'nodebuffer' });
    return {
      buffer: zipBuf,
      mimeType: 'application/zip',
      downloadName: `FILLED_${safeUni}_${safeStud}.zip`,
    };
  }

  app.post('/api/applications/:id/apply-offline-form', requireAuth, async (req, res) => {
    const appId = Number(req.params.id);
    if (!Number.isInteger(appId) || appId <= 0) {
      return res.status(400).json({ error: 'Invalid application ID.' });
    }

    const foundApp = await db
      .select()
      .from(applications)
      .where(eq(applications.id, appId))
      .limit(1);
    if (!foundApp[0]) {
      return res.status(404).json({ error: 'Application not found.' });
    }
    const appRow = foundApp[0];

    const allForms = await db
      .select()
      .from(universityOfflineForms)
      .where(isNull(universityOfflineForms.deletedAt))
      .orderBy(asc(universityOfflineForms.id));

    const matchedForms = findMatchingOfflineFormsForUniversity(
      allForms,
      appRow.universityId,
      appRow.universityName
    );

    if (matchedForms.length === 0) {
      return res.status(404).json({
        code: 'NO_OFFLINE_FORM_TEMPLATE',
        error: `No offline form template uploaded for ${appRow.universityName} yet. Upload the template in Offline Form first.`,
      });
    }

    try {
      const payload = await generateFilledOfflineFormsDownload({
        formRows: matchedForms,
        studentId: appRow.studentId,
        mode: matchedForms.length === 1 ? 'single' : 'zip',
        staffUser: { uid: req.staffUser!.uid, email: req.staffUser!.email },
        preferredApp: {
          universityName: appRow.universityName,
          majorName: appRow.majorName,
        },
      });
      res.setHeader('Content-Type', payload.mimeType);
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${payload.downloadName}"`
      );
      return res.send(payload.buffer);
    } catch (err) {
      const statusCode = (err as { statusCode?: number })?.statusCode || 500;
      return res.status(statusCode).json({
        error: err instanceof Error ? err.message : 'Failed to auto-fill offline form.',
      });
    }
  });

  app.post('/api/offline-forms/fill-bundle', requireAuth, async (req, res) => {
    const rawFormIds = Array.isArray(req.body?.formIds) ? req.body.formIds : [];
    const formIds = rawFormIds
      .map((id: unknown) => Number(id))
      .filter((id: number) => Number.isInteger(id) && id > 0);
    const studentId = req.body?.studentId ? Number(req.body.studentId) : undefined;
    const fieldValues =
      req.body?.fieldValues && typeof req.body.fieldValues === 'object'
        ? (req.body.fieldValues as Record<string, string>)
        : {};
    const photoBase64 = typeof req.body?.photoBase64 === 'string' ? req.body.photoBase64.trim() : '';
    const mode = req.body?.mode === 'single' ? 'single' : 'zip';

    if (formIds.length === 0) {
      return res.status(400).json({ error: 'Select at least one form to fill.' });
    }

    const formRows = await db
      .select()
      .from(universityOfflineForms)
      .where(and(inArray(universityOfflineForms.id, formIds), isNull(universityOfflineForms.deletedAt)))
      .orderBy(asc(universityOfflineForms.id));

    if (formRows.length === 0) {
      return res.status(404).json({ error: 'Offline form template(s) not found.' });
    }

    try {
      const payload = await generateFilledOfflineFormsDownload({
        formRows,
        studentId,
        fieldValues,
        photoBase64,
        mode,
        staffUser: { uid: req.staffUser!.uid, email: req.staffUser!.email },
      });
      res.setHeader('Content-Type', payload.mimeType);
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${payload.downloadName}"`
      );
      return res.send(payload.buffer);
    } catch (err) {
      const statusCode = (err as { statusCode?: number })?.statusCode || 500;
      return res.status(statusCode).json({
        error: err instanceof Error ? err.message : 'Failed to fill offline form bundle.',
      });
    }
  });

  // --- FILE RENAME (GUET) ---
  app.post(
    '/api/guet-rename/analyze',
    requireAuth,
    scanLimiter,
    (req, res, next) => {
      guetUpload.array('files', 35)(req, res, (err: unknown) => {
        if (err) {
          const msg =
            err instanceof multer.MulterError
              ? err.code === 'LIMIT_FILE_SIZE'
                ? 'One of the uploaded files exceeds the 40 MB size limit.'
                : err.code === 'LIMIT_FILE_COUNT'
                ? 'Maximum 35 files can be uploaded in a single batch.'
                : err.message
              : err instanceof Error
              ? err.message
              : 'File upload error.';
          return res.status(400).json({ error: msg });
        }
        next();
      });
    },
    async (req, res) => {
      try {
        const uploaded = (req.files as Express.Multer.File[] | undefined) || [];
        if (uploaded.length === 0) {
          return res.status(400).json({
            error: 'Upload at least one student document (PDF, JPG, PNG, DOCX, or ZIP).',
          });
        }

        const inferMimeFromExt = (ext: string): string => {
          if (ext === '.pdf') return 'application/pdf';
          if (ext === '.png') return 'image/png';
          if (ext === '.webp') return 'image/webp';
          if (ext === '.docx') {
            return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
          }
          if (ext === '.doc') return 'application/msword';
          if (ext === '.txt') return 'text/plain';
          return 'image/jpeg';
        };

        const rawDocs: Array<{ fileName: string; mimeType: string; buffer: Buffer }> = [];

        for (const f of uploaded) {
          const ext = path.extname(f.originalname).toLowerCase();
          const isZip =
            ext === '.zip' ||
            f.mimetype === 'application/zip' ||
            f.mimetype === 'application/x-zip-compressed';

          if (isZip) {
            const zip = await JSZip.loadAsync(f.buffer);
            for (const entry of Object.values(zip.files)) {
              if (entry.dir) continue;
              const baseName = path.basename(entry.name);
              if (
                !baseName ||
                baseName.startsWith('._') ||
                entry.name.includes('__MACOSX') ||
                baseName === '.DS_Store'
              ) {
                continue;
              }
              const innerExt = path.extname(baseName).toLowerCase();
              if (!ALLOWED_EXTENSIONS.has(innerExt)) continue;
              const innerBuf = await entry.async('nodebuffer');
              if (innerBuf.byteLength > 25 * 1024 * 1024) continue;
              const av = await scanFileForViruses(innerBuf, baseName);
              if (!av.clean) continue;
              rawDocs.push({
                fileName: baseName,
                mimeType: inferMimeFromExt(innerExt),
                buffer: innerBuf,
              });
            }
            continue;
          }

          if (!ALLOWED_EXTENSIONS.has(ext) && !ALLOWED_MIMES.has(f.mimetype)) {
            return res.status(400).json({
              error: `Unsupported file format for "${f.originalname}". Accepted: PDF, JPG, PNG, WEBP, DOC, DOCX, ZIP.`,
            });
          }
          const avCheck = await scanFileForViruses(f.buffer, f.originalname);
          if (!avCheck.clean) {
            return res.status(400).json({
              error: avCheck.reason || 'File rejected by safety check.',
            });
          }
          rawDocs.push({
            fileName: f.originalname,
            mimeType:
              f.mimetype && f.mimetype !== 'application/octet-stream'
                ? f.mimetype
                : inferMimeFromExt(ext),
            buffer: f.buffer,
          });
        }

        if (rawDocs.length === 0) {
          return res.status(400).json({
            error: 'No valid student document files found inside the uploaded selection.',
          });
        }

        void guetTempStorage.pruneOlderThan('guet-rename', 30 * 60 * 1000);

        const prepared: GuetAnalyzeInputFile[] = await Promise.all(
          rawDocs.slice(0, 35).map(async (doc) => {
            const stored = await guetTempStorage.putObject(doc.buffer, doc.fileName, 'guet-rename');
            return {
              storageKey: stored.storageKey,
              originalFileName: doc.fileName,
              mimeType: doc.mimeType,
              buffer: doc.buffer,
              previewUrl: `/api/documents/file?key=${encodeURIComponent(stored.storageKey)}`,
            };
          })
        );

        const result = await analyzeFilesForGuetRename(prepared);

        await writeAuditLog({
          actorUid: req.staffUser!.uid,
          actorEmail: req.staffUser!.email,
          action: 'GUET_FILES_ANALYZED',
          entityType: 'guet_rename',
          entityId: result.detectedPassportNumber || 'batch',
          details: `Analyzed ${prepared.length} file(s) for GUET Chinese rename`,
        });

        return res.json(result);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to analyze GUET documents.';
        return res.status(500).json({ error: msg });
      }
    }
  );

  app.post('/api/guet-rename/analyze-student', requireAuth, scanLimiter, async (req, res) => {
    try {
      const studentId = Number(req.body?.studentId);
      if (!Number.isInteger(studentId) || studentId <= 0) {
        return res.status(400).json({ error: 'Valid studentId is required.' });
      }

      const [studRows, docRows, appRows] = await Promise.all([
        db
          .select()
          .from(students)
          .where(and(eq(students.id, studentId), isNull(students.deletedAt)))
          .limit(1),
        db
          .select()
          .from(studentDocuments)
          .where(eq(studentDocuments.studentId, studentId))
          .orderBy(asc(studentDocuments.id)),
        db
          .select()
          .from(applications)
          .where(eq(applications.studentId, studentId))
          .orderBy(desc(applications.updatedAt)),
      ]);

      if (!studRows[0]) {
        return res.status(404).json({ error: 'Student portfolio not found.' });
      }
      if (docRows.length === 0) {
        return res.status(400).json({
          error: 'This student has no saved document files yet. Upload files directly to identify and rename.',
        });
      }

      const prepared: GuetAnalyzeInputFile[] = [];
      for (const d of docRows) {
        try {
          const buf = await fileStorage.getObject(d.storageKey);
          prepared.push({
            storageKey: d.storageKey,
            originalFileName: d.fileName,
            mimeType: d.mimeType || 'application/octet-stream',
            buffer: buf,
            previewUrl: `/api/documents/file?key=${encodeURIComponent(d.storageKey)}`,
          });
        } catch {
          // Skip missing file object gracefully
        }
      }

      if (prepared.length === 0) {
        return res.status(404).json({
          error: 'Stored document files for this student could not be loaded.',
        });
      }

      const result = await analyzeFilesForGuetRename(prepared);
      const s = studRows[0];
      const guetApp =
        appRows.find((a) => /guet|guilin\s*university\s*of\s*electronic/i.test(a.universityName)) ||
        appRows[0];

      return res.json({
        items: result.items,
        detectedPassportNumber: s.passportNumber || result.detectedPassportNumber,
        detectedStudentName:
          s.fullName || [s.surname, s.givenName].filter(Boolean).join(' ') || result.detectedStudentName,
        detectedMajor: guetApp?.majorName || result.detectedMajor,
      });
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to analyze student documents for GUET.';
      return res.status(500).json({ error: msg });
    }
  });

  app.post('/api/guet-rename/export-zip', requireAuth, async (req, res) => {
    try {
      const rawPassport = typeof req.body?.passportNumber === 'string' ? req.body.passportNumber : '';
      const cleanPassport = sanitizePassportForFilename(rawPassport);
      if (!cleanPassport) {
        return res.status(400).json({
          error: 'Passport number is required before exporting renamed GUET files.',
        });
      }

      const studentName = typeof req.body?.studentName === 'string' ? req.body.studentName : '';
      const majorName = typeof req.body?.majorName === 'string' ? req.body.majorName : '';
      const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];

      const loadedItems: Array<{
        originalFileName: string;
        guetCategory: GuetSlotAssignment;
        buffer: Buffer;
      }> = [];

      for (const raw of rawItems) {
        if (!raw || typeof raw !== 'object') continue;
        const storageKey = typeof raw.storageKey === 'string' ? raw.storageKey.trim() : '';
        const originalFileName =
          typeof raw.originalFileName === 'string' ? raw.originalFileName.trim() : '';
        const catRaw = typeof raw.guetCategory === 'string' ? raw.guetCategory.trim() : 'unmatched';
        if (!storageKey || !originalFileName) continue;
        if (!storageKey.startsWith('guet-rename/') && !storageKey.startsWith('scans/')) {
          return res.status(400).json({ error: 'Invalid file reference.' });
        }
        const guetCategory: GuetSlotAssignment = VALID_GUET_SLOT_KEYS.has(catRaw)
          ? (catRaw as GuetSlotAssignment)
          : 'unmatched';
        if (guetCategory === 'unmatched') continue;

        const buffer = await fileStorage.getObject(storageKey);
        loadedItems.push({ originalFileName, guetCategory, buffer });
      }

      if (loadedItems.length === 0) {
        return res.status(400).json({
          error: 'No identified GUET documents selected to include in the ZIP.',
        });
      }

      const { zipBuffer, zipFileName, includedCount } = await buildGuetRenamedZipBuffer({
        passportNumber: cleanPassport,
        studentName,
        majorName,
        items: loadedItems,
      });

      // Immediately delete all ephemeral GUET temp files (both matched and unmatched) so zero storage remains
      const extraCleanupKeys = Array.isArray(req.body?.cleanupStorageKeys)
        ? req.body.cleanupStorageKeys.filter((k: unknown): k is string => typeof k === 'string')
        : [];
      const itemKeys = rawItems
        .map((r: unknown) =>
          r && typeof r === 'object' && typeof (r as { storageKey?: unknown }).storageKey === 'string'
            ? (r as { storageKey: string }).storageKey.trim()
            : ''
        )
        .filter(Boolean);
      const tempKeysToPurge = Array.from(
        new Set([...extraCleanupKeys, ...itemKeys].filter((k) => k.startsWith('guet-rename/')))
      );
      if (tempKeysToPurge.length > 0) {
        await Promise.allSettled(
          tempKeysToPurge.map((key) => guetTempStorage.deleteObject(key))
        );
      }

      await writeAuditLog({
        actorUid: req.staffUser!.uid,
        actorEmail: req.staffUser!.email,
        action: 'GUET_FILES_RENAMED_EXPORTED',
        entityType: 'guet_rename',
        entityId: cleanPassport,
        details: `Exported ${includedCount} GUET renamed file(s) in ${zipFileName} and purged ${tempKeysToPurge.length} temp file(s)`,
      });

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', toUtf8ContentDisposition(zipFileName));
      res.setHeader('X-Zip-Filename', encodeURIComponent(zipFileName));
      res.setHeader('Content-Length', String(zipBuffer.byteLength));
      return res.send(zipBuffer);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to build GUET renamed ZIP.';
      return res.status(500).json({ error: msg });
    }
  });

  app.post('/api/guet-rename/cleanup', requireAuth, async (req, res) => {
    try {
      const rawKeys: unknown[] = Array.isArray(req.body?.storageKeys) ? req.body.storageKeys : [];
      const tempKeys: string[] = Array.from(
        new Set<string>(
          rawKeys
            .filter((k): k is string => typeof k === 'string')
            .map((k) => k.trim())
            .filter((k) => k.startsWith('guet-rename/'))
        )
      );
      if (tempKeys.length > 0) {
        await Promise.allSettled(tempKeys.map((key) => guetTempStorage.deleteObject(key)));
      }
      return res.json({ deletedCount: tempKeys.length });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to cleanup temporary GUET files.';
      return res.status(500).json({ error: msg });
    }
  });

  app.post('/api/guet-rename/download-single', requireAuth, async (req, res) => {
    try {
      const rawPassport = typeof req.body?.passportNumber === 'string' ? req.body.passportNumber : '';
      const cleanPassport = sanitizePassportForFilename(rawPassport);
      const storageKey = typeof req.body?.storageKey === 'string' ? req.body.storageKey.trim() : '';
      const originalFileName =
        typeof req.body?.originalFileName === 'string' ? req.body.originalFileName.trim() : '';
      const catRaw = typeof req.body?.guetCategory === 'string' ? req.body.guetCategory.trim() : '';
      const duplicateIndex = Number(req.body?.duplicateIndex) || 1;

      if (!cleanPassport) {
        return res.status(400).json({ error: 'Passport number is required to rename.' });
      }
      if (!storageKey || (!storageKey.startsWith('guet-rename/') && !storageKey.startsWith('scans/'))) {
        return res.status(400).json({ error: 'Invalid file reference.' });
      }
      if (!VALID_GUET_SLOT_KEYS.has(catRaw)) {
        return res.status(400).json({ error: 'File is not assigned to a GUET document category.' });
      }

      const renamedFileName = buildGuetRenamedFilename({
        passportNumber: cleanPassport,
        slotKey: catRaw as GuetSlotAssignment,
        originalFileName,
        duplicateIndex,
      });
      if (!renamedFileName) {
        return res.status(400).json({ error: 'Unable to determine GUET target filename.' });
      }

      const buffer = await fileStorage.getObject(storageKey);
      const ext = path.extname(originalFileName).toLowerCase();
      const mimeMap: Record<string, string> = {
        '.pdf': 'application/pdf',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.png': 'image/png',
        '.webp': 'image/webp',
        '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        '.doc': 'application/msword',
        '.txt': 'text/plain; charset=utf-8',
      };
      res.setHeader('Content-Type', mimeMap[ext] || 'application/octet-stream');
      res.setHeader('Content-Disposition', toUtf8ContentDisposition(renamedFileName));
      res.setHeader('X-Renamed-Filename', encodeURIComponent(renamedFileName));
      return res.send(buffer);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to download renamed file.';
      return res.status(500).json({ error: msg });
    }
  });

  if (isProduction) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  if (process.env.VITEST !== 'true') {
    const initialTimer = setTimeout(() => {
      void runStorageAndTrashMaintenance();
    }, 15_000);
    initialTimer.unref();
    const intervalTimer = setInterval(() => {
      void runStorageAndTrashMaintenance();
    }, 6 * 3600 * 1000);
    intervalTimer.unref();
  }

  return app;
}

if (process.env.VITEST !== 'true') {
  createAppServer().then((app) => {
    const server = app.listen(PORT, '0.0.0.0', () => {
      console.log(`Student Application CRM server running on http://0.0.0.0:${PORT}`);
    });
    server.keepAliveTimeout = 65_000;
    server.headersTimeout = 66_000;
    server.requestTimeout = 300_000;
  });
}
