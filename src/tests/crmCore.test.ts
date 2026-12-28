import { describe, expect, it } from 'vitest';
import {
  computeMrzCheckDigit,
  crossValidatePassportVisualAndMrz,
  normalizeIsoDate,
  parseTd3Mrz,
} from '../server/mrz.ts';
import {
  buildFallbackAddressFromBirthplace,
  computeJuniorHighFromSenior,
  formatDurationString,
  inferCityFromPlaceOrAddress,
  nationalityToCountryName,
  normalizeCountryKey,
  normalizeEducationLevel,
  subtractYearsIso,
} from '../server/educationDuration.ts';
import ExcelJS from 'exceljs';
import jpeg from 'jpeg-js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { PNG } from 'pngjs';
import zlib from 'node:zlib';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { signPortfolioSyncKey, verifyPortfolioSyncKey } from '../server/crypto.ts';
import { runFieldResolutionEngine } from '../server/fieldResolutionEngine.ts';
import { prepareDocumentPartsForExtraction } from '../server/llmProvider.ts';
import { ScanQueueManager } from '../server/scanQueue.ts';
import { LocalDiskStorage } from '../server/storage.ts';
import {
  applyFieldOverridesToContext,
  applyPermanentOfflineFormRulesToSlots,
  createEmptyStudentFillContext,
  enrichPdfHighlightSlotsWithText,
  ensureWhiteBackgroundPhotoBuffer,
  extractYellowHighlightsFromPdf,
  heuristicFieldMap,
  inspectRequiredFieldsForBundle,
  normalizePortalScanToPortfolio,
  normalizeUploadedOfflineFormBuffer,
  parseDocxFormStructure,
  parseQuickTextToOfflineFieldValues,
  renderFilledOfflineFormBuffer,
  resolveOfflineFormValuesForStudent,
} from '../server/offlineFormEngine.ts';
import { decryptSecret, encryptSecret } from '../server/crypto.ts';
import {
  extractInlineCredentialsFromText,
  parseUniversityExcelBuffer,
  sanitizePortalUrl,
} from '../server/excelUniversityParser.ts';
import {
  buildUnifiedFatherSponsorProfile,
  formatIsoDateFromParts,
  formatStudyDurationFromParts,
  parseIsoDateParts,
  parseStudyDurationParts,
} from '../utils/dateParts.ts';
import { generateAutofillExtensionZip } from '../server/extensionBuilder.ts';
import {
  classifyDocumentFromFilename,
  extractEmailFromTextFilename,
  formatScanCopyText,
  isChineseStudyCertificateFilename,
  isChineseVisaFilename,
  isCscaScoreFilename,
  isEnglishProficiencyFilename,
  isMedicalFilename,
  isNonCriminalFilename,
  isResumeOrCvFilename,
  isStudentPhotoFilename,
  pickBestStudentPhotoDoc,
} from '../utils/docClassifier.ts';
import {
  evaluateDocumentValidity,
  normalizeChineseStudyCertificateRecord,
  normalizeChineseVisaRecord,
  normalizeCscaScoreReportRecord,
  normalizeEnglishProficiencyRecord,
} from '../utils/docValidity.ts';
import { buildPortalAutofillUrl } from '../utils/portalUrl.ts';
import {
  getRuntimeCrmConfig,
  mergeControlConfig,
  setRuntimeCrmConfig,
} from '../server/runtimeConfig.ts';
import type { DocumentInputPayload, GapFieldDescriptor, GapFinding, IMultimodalExtractor } from '../server/llmProvider.ts';
import {
  DEFAULT_CRM_CONTROL_CONFIG,
  DEFAULT_REFEREE_PROFILE,
  type DocumentType,
  type OfflineFormSlot,
} from '../types/crm.ts';

describe('Filename Document Identification', () => {
  it('identifies numbered agency filenames without manual dropdown selection', () => {
    expect(classifyDocumentFromFilename('1.Passport.jpg')).toBe('Passport');
    expect(classifyDocumentFromFilename('2.HSC Certificate.pdf')).toBe('Certificate');
    expect(classifyDocumentFromFilename('3.Bachelor Transcript.pdf')).toBe('Transcript');
    expect(classifyDocumentFromFilename('4.Application Form.docx')).toBe('Application Form');
    expect(classifyDocumentFromFilename('5.Medical Report.pdf')).toBe('Other');
    expect(classifyDocumentFromFilename('6.Non criminal certificate.pdf')).toBe('Other');
    expect(classifyDocumentFromFilename('7.Bank Statement.pdf')).toBe('Bank Certificate');
    expect(classifyDocumentFromFilename('Father NID.jpg')).toBe('Father NID/Passport');
    expect(classifyDocumentFromFilename('Mother Passport.pdf')).toBe('Mother NID/Passport');
    expect(classifyDocumentFromFilename('Birth Certificate.pdf')).toBe('Birth Certificate');
    expect(classifyDocumentFromFilename('8.PIC.jpg')).toBe('Other');
    expect(classifyDocumentFromFilename("11.Father's or Mother's ID-1.pdf")).toBeNull();
    expect(classifyDocumentFromFilename('IMG_20261125.jpg')).toBeNull();
  });

  it('never crashes when passport extraction returns undefined', () => {
    const safe = crossValidatePassportVisualAndMrz(undefined);
    expect(safe.passportNumber.value).toBeNull();
    expect(safe.passportNumber.conflictReason).toBeTruthy();
  });
});

describe('Date Parsing & Normalization', () => {
  it('normalizes ISO, DMY, and month-name dates to YYYY-MM-DD', () => {
    expect(normalizeIsoDate('2003-10-13')).toBe('2003-10-13');
    expect(normalizeIsoDate('13/10/2003')).toBe('2003-10-13');
    expect(normalizeIsoDate('13 OCT 2003')).toBe('2003-10-13');
    expect(normalizeIsoDate('Nov 11, 2026')).toBe('2026-11-11');
    expect(normalizeIsoDate('2026-02-30')).toBeNull();
  });
});

describe('TD3 MRZ Validation & Cross-Check', () => {
  const passportNo = 'AD4116107';
  const dob = '031013';
  const exp = '311110';
  const pCheck = computeMrzCheckDigit(passportNo);
  const dCheck = computeMrzCheckDigit(dob);
  const eCheck = computeMrzCheckDigit(exp);
  const line1 = 'P<THANAKA<<KORNCHAWAN<<<<<<<<<<<<<<<<<<<<<<<';
  const line2Base = `${passportNo}${pCheck}THA${dob}${dCheck}F${exp}${eCheck}<<<<<<<<<<<<<<<`;
  const composite = computeMrzCheckDigit(
    `${line2Base.slice(0, 10)}${line2Base.slice(13, 20)}${line2Base.slice(21, 43)}`
  );
  const line2 = `${line2Base.slice(0, 43)}${composite}`;

  it('validates ICAO check digits and extracts passport fields', () => {
    const parsed = parseTd3Mrz(line1, line2);
    expect(parsed.validFormat).toBe(true);
    expect(parsed.passportCheckValid).toBe(true);
    expect(parsed.dobCheckValid).toBe(true);
    expect(parsed.expiryCheckValid).toBe(true);
    expect(parsed.passportNumber).toBe('AD4116107');
    expect(parsed.surname).toBe('NAKA');
    expect(parsed.gender).toBe('FEMALE');
    expect(parsed.dateOfBirth).toBe('2003-10-13');
    expect(parsed.expiryDate).toBe('2031-11-10');
  });

  it('flags conflict when visual passport number disagrees with MRZ', () => {
    const cross = crossValidatePassportVisualAndMrz({
      passportNumber: 'AD9999999',
      surname: 'NAKA',
      givenName: 'MISS KORNCHAWAN',
      nationality: 'THAI',
      placeOfBirth: 'BANGKOK',
      dateOfBirth: '2003-10-13',
      passportIssueDate: '2026-11-11',
      passportExpiryDate: '2031-11-10',
      mrzLine1: line1,
      mrzLine2: line2,
    });
    expect(cross.passportNumber.value).toBeNull();
    expect(cross.passportNumber.conflictReason).toContain('conflicts with MRZ');
    expect(cross.surname.value).toBe('NAKA');
  });
});

describe('Scholaro Duration Calculation', () => {
  it('maps nationalities and education levels cleanly', () => {
    expect(normalizeCountryKey('THAI')).toBe('thailand');
    expect(normalizeEducationLevel('Bachelor of Science')).toBe('bachelor');
    expect(normalizeEducationLevel('12th Grade Senior High')).toBe('senior_high');
  });

  it('calculates exact YYYY-MM-DD to YYYY-MM-DD duration from graduation date', () => {
    expect(subtractYearsIso('2026-06-25', 4)).toBe('2022-06-25');
    expect(subtractYearsIso('2024-02-29', 1)).toBe('2023-02-28');
    const explicit = formatDurationString('2022-07-10', '2026-06-25', 4);
    expect(explicit.duration).toBe('2022-07-10 to 2026-06-25');
    expect(explicit.calculated).toBe(false);
  });
});

describe('Field Resolution Engine (Primary + Concurrent Gap-Filling + Conflict + Encryption)', () => {
  it('resolves primary fields, fills missing passport issue date via fallback with identity warning, and detects conflicts', async () => {
    const mockExtractor: IMultimodalExtractor = {
      async classifyDocument(doc: DocumentInputPayload): Promise<DocumentType> {
        return doc.requestedType;
      },
      async extractPrimaryDocument(doc, resolvedType) {
        if (resolvedType === 'Passport') {
          return {
            passportNumber: 'AD4116107',
            surname: 'NAKA',
            givenName: 'MISS KORNCHAWAN',
            nationality: 'THAI',
            placeOfBirth: 'BANGKOK',
            dateOfBirth: '2003-10-13',
            passportIssueDate: null, // unreadable on passport glare!
            passportExpiryDate: '2031-11-10',
            unreadableReasons: {
              passportIssueDate: 'Issue date unreadable - glare on image',
            },
          };
        }
        if (resolvedType === 'Application Form') {
          return {
            phone: '+66970765546',
            email: 'nakakornch107@goedumail.com',
            address: '27 CHALAEMNIMIT 4, BANGKOK,BANG KHO LAEM, BANGKOK 10120, THAILAND',
            fatherName: 'CHAROEN NAKA',
            motherName: 'WANPEN JIRAPISANKOON',
          };
        }
        if (resolvedType === 'Transcript') {
          return {
            institutionName: 'CHULALONGKORN UNIVERSITY',
            subjectMajor: 'AGRICULTURAL RESOURCES ADMINISTRATION',
            educationLevel: 'bachelor',
            explicitStartDate: '2022-07-10',
            graduationOrEndDate: '2026-06-25',
          };
        }
        return {};
      },
      async extractGapFields(
        doc: DocumentInputPayload,
        _resolvedType: DocumentType,
        missing: GapFieldDescriptor[]
      ): Promise<GapFinding[]> {
        if (doc.fileName === 'application_form.pdf' && missing.some((m) => m.key === 'passportIssueDate')) {
          return [
            {
              key: 'passportIssueDate',
              value: '2026-11-11',
              confidence: 0.91,
            },
          ];
        }
        if (doc.fileName === 'bank_cert.pdf' && missing.some((m) => m.key === 'passportIssueDate')) {
          return [
            {
              key: 'passportIssueDate',
              value: '2026-11-11',
              confidence: 0.85,
            },
          ];
        }
        return [];
      },
    };

    const docs: DocumentInputPayload[] = [
      { tempId: '1', fileName: 'passport.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('a'), requestedType: 'Passport' },
      { tempId: '2', fileName: 'application_form.pdf', mimeType: 'application/pdf', buffer: Buffer.from('b'), requestedType: 'Application Form' },
      { tempId: '3', fileName: 'transcript.pdf', mimeType: 'application/pdf', buffer: Buffer.from('c'), requestedType: 'Transcript' },
      { tempId: '4', fileName: 'bank_cert.pdf', mimeType: 'application/pdf', buffer: Buffer.from('d'), requestedType: 'Bank Certificate' },
    ];

    const out = await runFieldResolutionEngine(docs, mockExtractor);

    expect(out.fields.passportNumber.value).toBe('AD4116107');
    expect(out.fields.passportIssueDate.value).toBe('2026-11-11');
    expect(out.fields.passportIssueDate.source_type).toBe('fallback');
    expect(out.fields.passportIssueDate.identityCriticalFallback).toBe(true);
    expect(out.fields.fatherName.value).toBe('CHAROEN NAKA');
    expect(out.fields.fatherName.parentSourceTag).toBe('application_form');
    expect(out.fields.fatherDob.reason).toContain('Not provided');
    expect(out.fields.duration.value).toBe('2022-07-10 to 2026-06-25');
  });

  it('returns CONFLICT when fallback docs disagree and ERROR when absent everywhere', async () => {
    const conflictExtractor: IMultimodalExtractor = {
      async classifyDocument(doc) {
        return doc.requestedType;
      },
      async extractPrimaryDocument(_doc, resolvedType) {
        if (resolvedType === 'Passport') {
          return {
            passportNumber: 'XY1234567',
            surname: 'AHMED',
            givenName: 'TANVIR',
            nationality: 'BANGLADESHI',
            placeOfBirth: null, // missing on passport
            dateOfBirth: '2001-05-01',
            passportIssueDate: null, // missing everywhere
            passportExpiryDate: '2030-05-01',
          };
        }
        return {};
      },
      async extractGapFields(doc, _t, missing) {
        if (!missing.some((m) => m.key === 'placeOfBirth')) return [];
        if (doc.fileName === 'birth_cert.pdf') {
          return [{ key: 'placeOfBirth', value: 'DHAKA', confidence: 0.88 }];
        }
        if (doc.fileName === 'transcript.pdf') {
          return [{ key: 'placeOfBirth', value: 'CHATTOGRAM', confidence: 0.84 }];
        }
        return [];
      },
    };

    const out = await runFieldResolutionEngine(
      [
        { tempId: '1', fileName: 'passport.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('a'), requestedType: 'Passport' },
        { tempId: '2', fileName: 'birth_cert.pdf', mimeType: 'application/pdf', buffer: Buffer.from('b'), requestedType: 'Birth Certificate' },
        { tempId: '3', fileName: 'transcript.pdf', mimeType: 'application/pdf', buffer: Buffer.from('c'), requestedType: 'Transcript' },
      ],
      conflictExtractor
    );

    expect(out.fields.placeOfBirth.status).toBe('CONFLICT');
    expect(out.fields.placeOfBirth.value).toBeNull();
    expect(out.fields.placeOfBirth.candidates?.length).toBe(2);
    expect(out.fields.passportIssueDate.status).toBe('ERROR');
    expect(out.fields.passportIssueDate.value).toBeNull();
  });

  it('encrypts and decrypts portal credentials cleanly with AES-256-GCM', () => {
    const cipher = encryptSecret('ZJU-Secret-Pass-2026!');
    expect(cipher).not.toContain('ZJU-Secret-Pass-2026!');
    expect(decryptSecret(cipher)).toBe('ZJU-Secret-Pass-2026!');
  });

  it('builds a valid Chrome MV3 autofill & 3-button portal scanner extension ZIP and portal hash URL', () => {
    const zip = generateAutofillExtensionZip();
    expect(zip.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))).toBe(true);
    const zipStr = zip.toString('utf8');
    expect(zipStr).toContain('manifest.json');
    expect(zipStr).toContain('background.js');
    expect(zipStr).toContain('content.js');
    expect(zipStr).toContain('popup.html');
    expect(zipStr).toContain('popup.js');
    expect(zipStr).toContain('1.4.0');
    expect(zipStr).toContain('"scripting"');
    expect(zipStr).toContain('Scan Now');
    expect(zipStr).toContain('Save &amp; Send');
    expect(zipStr).toContain('Clear');
    expect(zipStr).not.toContain('Extension token');
    expect(zipStr).not.toContain('CRM URL');
    expect(zipStr).toContain('CRM_IMPORT_PORTAL_SCAN');
    expect(zipStr).toContain('crmSessionsByAppId');

    const bakedZip = generateAutofillExtensionZip({
      apiOrigin: 'https://crm.example.com',
      extToken: 'ext_test_token',
    }).toString('utf8');
    expect(bakedZip).toContain('https://crm.example.com');
    expect(bakedZip).toContain('ext_test_token');

    const url = buildPortalAutofillUrl('admission.ujs.edu.cn', {
      token: 'ext_abc123',
      applicationId: 12,
      studentId: 7,
      apiOrigin: 'https://crm.example.com',
    });
    expect(url).toContain('http://admission.ujs.edu.cn/#');
    expect(url).toContain('crm_ext_token=ext_abc123');
    expect(url).toContain('crm_app=12');
    expect(url).toContain('crm_student=7');
  });

  it('parses university Excel sheets with flexible headers, hyperlinks, extra columns, and URL safety', async () => {
    expect(sanitizePortalUrl('javascript:alert(1)')).toBe('');
    expect(sanitizePortalUrl('admission.ujs.edu.cn')).toBe('http://admission.ujs.edu.cn/');
    expect(
      sanitizePortalUrl('http://application.csu.edu.cn/member/login.doNew: https://csu.17gz.org/')
    ).toBe('http://application.csu.edu.cn/member/login.do');
    expect(
      sanitizePortalUrl(
        'https://intlst.sdju.edu.cn/sso/login?mfa=LOCAL_LOGIN&redirect_uri=https://intlst.sdju.edu.cn/issm-sys/'
      )
    ).toBe(
      'https://intlst.sdju.edu.cn/sso/login?mfa=LOCAL_LOGIN&redirect_uri=https://intlst.sdju.edu.cn/issm-sys/'
    );

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('China Portals');
    ws.addRow(['Master Agency Portal Sheet 2026']);
    ws.addRow(['Uni Name', 'Portal Link', 'User ID', 'Pass', 'Note', 'Intake']);
    ws.addRow([
      'Jiangsu University',
      { text: 'Click Login', hyperlink: 'http://admission.ujs.edu.cn' },
      'ujs_agent@agency.com',
      'Pass#2026',
      'CAPTCHA manual',
      'Sept 2026',
    ]);
    ws.addRow([
      'Jiangsu University',
      'http://admission.ujs.edu.cn/csc',
      'ujs_csc@agency.com',
      'Csc#2026',
      'CSC scholarship login',
      'Sept 2026',
    ]);

    const arrBuf = await wb.xlsx.writeBuffer();
    const parsed = await parseUniversityExcelBuffer(Buffer.from(arrBuf), 'portals.xlsx');

    expect(parsed.rows.length).toBe(1);
    const ujs = parsed.rows[0];
    expect(ujs.universityName).toBe('Jiangsu University');
    expect(ujs.portalUrl).toBe('http://admission.ujs.edu.cn/');
    expect(ujs.username).toBe('ujs_agent@agency.com');
    expect(ujs.password).toBe('Pass#2026');
    expect(ujs.notes).toContain('CAPTCHA manual');
    expect(ujs.extraMeta.Intake).toBe('Sept 2026');
    expect(ujs.additionalAccounts.length).toBe(1);
    expect(ujs.additionalAccounts[0].username).toBe('ujs_csc@agency.com');
  });

  it('extracts inline User ID & Password pairs from Excel notes (English & Chinese colons)', () => {
    const inline1 = extractInlineCredentialsFromText(
      'NOTE\nUser Name: TSEC\nPassword: ABcd1234@#\nEmail: info@brccbd.com'
    );
    expect(inline1.username).toBe('TSEC');
    expect(inline1.password).toBe('ABcd1234@#');

    const inline2 = extractInlineCredentialsFromText(
      'Thailand:\nID：TSEC泰国\npass：Agency1953!!\n\nIndonesia:\nID：TSEC印度尼西亚\nPASS：Agency1953!!'
    );
    expect(inline2.username).toBe('TSEC泰国');
    expect(inline2.password).toBe('Agency1953!!');
    expect(inline2.additionalAccounts.length).toBe(1);
    expect(inline2.additionalAccounts[0].label).toBe('Indonesia');
    expect(inline2.additionalAccounts[0].username).toBe('TSEC印度尼西亚');
  });

  it('normalizes nationality adjectives to country names, infers city, and extracts extended fields from Form and CV in Pass 1', async () => {
    expect(nationalityToCountryName('MOROCCAN')).toBe('MOROCCO');
    expect(nationalityToCountryName('LIBYAN')).toBe('LIBYA');
    expect(nationalityToCountryName('ERITREAN')).toBe('ERITREA');
    expect(inferCityFromPlaceOrAddress('SETTAT / MAROC', '')).toBe('SETTAT');
    expect(isResumeOrCvFilename('9.2 Resume-CV.docx')).toBe(true);
    expect(isResumeOrCvFilename('5.Medical Report.pdf')).toBe(false);

    const formAndCvExtractor: IMultimodalExtractor = {
      async classifyDocument(doc) {
        return doc.requestedType === 'Auto-detect'
          ? classifyDocumentFromFilename(doc.fileName) || 'Other'
          : doc.requestedType;
      },
      async extractPrimaryDocument(doc, resolvedType) {
        if (resolvedType === 'Passport') {
          return {
            passportNumber: 'VC2589824',
            surname: 'MELK',
            givenName: 'SAAD',
            nationality: 'MOROCCAN',
            placeOfBirth: 'SETTAT / MAROC',
            dateOfBirth: '2007-01-03',
            passportIssueDate: '2026-08-04',
            passportExpiryDate: '2031-08-04',
          };
        }
        if (resolvedType === 'Application Form') {
          return {
            gender: 'MALE',
            religion: 'ISLAMIC',
            maritalStatus: 'SINGLE',
            country: 'MOROCCAN',
            phone: '+212651004400',
            address: 'QUARTIER CHEIKH RUE SIDI MSAHEL NR 57 SETTAT',
          };
        }
        if (resolvedType === 'Other' && isResumeOrCvFilename(doc.fileName)) {
          return {
            email: 'saad.melk@example.com',
            addressZip: '26000',
            juniorHighName: 'COLLEGE AL FARABI',
            juniorHighDuration: '2019-09-01 TO 2022-06-30',
            juniorHighMajor: 'GENERAL',
            fatherName: 'HASSAN MELK',
            fatherOccupation: 'TRADER',
            fatherOrganization: 'SELF EMPLOYED',
          };
        }
        return {};
      },
      async extractGapFields() {
        return [];
      },
    };

    const out = await runFieldResolutionEngine(
      [
        { tempId: '1', fileName: '1.Passport.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('a'), requestedType: 'Passport' },
        { tempId: '2', fileName: '9.1 Application Form.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: Buffer.from('b'), requestedType: 'Application Form' },
        { tempId: '3', fileName: '9.2 Resume-CV.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: Buffer.from('c'), requestedType: 'Auto-detect' },
      ],
      formAndCvExtractor
    );

    expect(out.portfolioProfile.gender).toBe('MALE');
    expect(out.portfolioProfile.religion).toBe('ISLAMIC');
    expect(out.portfolioProfile.maritalStatus).toBe('SINGLE');
    expect(out.portfolioProfile.country).toBe('MOROCCO');
    expect(out.portfolioProfile.addressCountry).toBe('MOROCCO');
    expect(out.portfolioProfile.addressCity).toBe('SETTAT');
    expect(out.portfolioProfile.addressZip).toBe('26000');
    expect(out.fields.email.value).toBeNull();
    expect(out.fields.email.status).toBe('ERROR');
    expect(out.portfolioProfile.educationHistory[1].universityName).toBe('COLLEGE AL FARABI');
    expect(out.portfolioProfile.familyMembers[0].occupation).toBe('TRADER');
    expect(out.portfolioProfile.familyMembers[0].organization).toBe('SELF EMPLOYED');
  });

  it('cascades Senior High certificate to Junior High via Scholaro keeping missing major blank and falls back missing address to Place of Birth, Country with 00000 zip', async () => {
    const fb = buildFallbackAddressFromBirthplace('SETTAT / MAROC', 'MOROCCAN');
    expect(fb).toEqual({
      address: 'SETTAT, MOROCCO',
      city: 'SETTAT',
      country: 'MOROCCO',
      zip: '00000',
    });

    const cascaded = computeJuniorHighFromSenior({
      seniorSchool: 'GROUPE SCOLAIRE EL WAHA',
      seniorDuration: '2023-09-01 TO 2026-06-30',
      seniorMajor: '',
      eduLevel: 'senior_high',
      countryOrNationality: 'MOROCCAN',
    });
    expect(cascaded.seniorRow.major).toBe('');
    expect(cascaded.juniorRow.universityName).toBe('GROUPE SCOLAIRE EL WAHA');
    expect(cascaded.juniorRow.studyDuration).toBe('2020-09-01 TO 2023-06-30');
    expect(cascaded.juniorRow.major).toBe('');

    const noAddressExtractor: IMultimodalExtractor = {
      async classifyDocument(doc) {
        return doc.requestedType;
      },
      async extractPrimaryDocument(_doc, resolvedType) {
        if (resolvedType === 'Passport') {
          return {
            passportNumber: 'LB998877',
            surname: 'ALAHWAL',
            givenName: 'SANAD',
            nationality: 'LIBYAN',
            placeOfBirth: 'TRIPOLI',
            dateOfBirth: '2006-02-11',
            passportIssueDate: '2024-01-01',
            passportExpiryDate: '2029-01-01',
          };
        }
        if (resolvedType === 'Application Form') {
          return {
            gender: 'MALE',
            religion: 'ISLAMIC',
            maritalStatus: 'SINGLE',
            address: null, // No address provided
            email: 'sanad@example.com',
          };
        }
        if (resolvedType === 'Certificate') {
          return {
            institutionName: 'NATIONAL CENTER FOR EXAMINATIONS',
            subjectMajor: null,
            educationLevel: 'senior_high',
            explicitStartDate: '2024-01-01', // 1 month exam period -> should be ignored!
            graduationOrEndDate: '2024-02-11',
          };
        }
        return {};
      },
      async extractGapFields() {
        return [];
      },
    };

    const out = await runFieldResolutionEngine(
      [
        { tempId: '1', fileName: '1.Passport.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('a'), requestedType: 'Passport' },
        { tempId: '2', fileName: '9.1 Application Form.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: Buffer.from('b'), requestedType: 'Application Form' },
        { tempId: '3', fileName: '2.1 Certificate.pdf', mimeType: 'application/pdf', buffer: Buffer.from('c'), requestedType: 'Certificate' },
      ],
      noAddressExtractor
    );

    expect(out.fields.address.value).toBe('TRIPOLI, LIBYA');
    expect(out.fields.subjectMajor.value).toBeNull();
    expect(out.fields.subjectMajor.status).toBe('OK');
    expect(out.portfolioProfile.addressZip).toBe('00000');
    expect(out.portfolioProfile.educationHistory[0]).toEqual({
      universityName: 'NATIONAL CENTER FOR EXAMINATIONS',
      studyDuration: '2021-09-01 TO 2024-06-30',
      major: '',
      educationStatus: 'SENIOR HIGH',
    });
    expect(out.portfolioProfile.educationHistory[1]).toEqual({
      universityName: 'NATIONAL CENTER FOR EXAMINATIONS',
      studyDuration: '2018-09-01 TO 2021-06-30',
      major: '',
      educationStatus: 'JUNIOR HIGH',
    });
  });

  it('parses university offline DOCX forms, maps labels, resolves student portfolio, and generates filled DOCX & PDF cleanly', async () => {
    expect(heuristicFieldMap('Passport Number (护照号码)')).toBe('passportNumber');
    expect(heuristicFieldMap("Father's Occupation")).toBe('fatherOccupation');
    expect(heuristicFieldMap('Date of Birth')).toBe('dateOfBirth');

    const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>University Offline Application Form</w:t></w:r></w:p>
    <w:tbl>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Full Name</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:rPr><w:highlight w:val="yellow"/></w:rPr><w:t> </w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Passport No.</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t></w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
    <w:p><w:r><w:t>Nationality: __________</w:t></w:r></w:p>
  </w:body>
</w:document>`;

    const zip = new JSZip();
    zip.file('word/document.xml', docXml);
    const docxBuf = await zip.generateAsync({ type: 'nodebuffer' });

    const parsed = await parseDocxFormStructure(docxBuf);
    expect(parsed.blocks.length).toBe(3);
    expect(parsed.suggestedSlots.length).toBe(3);

    const mappedSlots = parsed.suggestedSlots.map((s) => ({
      ...s,
      mappedFieldKey:
        s.docxLocator === 't:0:r:0:c:1'
          ? 'fullName'
          : s.docxLocator === 't:0:r:1:c:1'
          ? 'passportNumber'
          : 'nationality',
    }));

    const resolved = await resolveOfflineFormValuesForStudent(mappedSlots, {
      fullName: 'SAAD MELK',
      surname: 'MELK',
      givenName: 'SAAD',
      passportNumber: 'VC2589824',
      passportIssueDate: '2026-08-04',
      passportExpiryDate: '2031-08-04',
      nationality: 'MOROCCAN',
      placeOfBirth: 'SETTAT / MAROC',
      dateOfBirth: '2007-01-03',
      phone: '+212651004400',
      email: 'saad@example.com',
      address: 'SETTAT, MOROCCO',
      targetUniversity: 'Hechi University',
      targetMajor: 'Civil Engineering',
      profileExt: {
        gender: 'MALE',
        religion: 'ISLAMIC',
        maritalStatus: 'SINGLE',
        country: 'MOROCCO',
        currentOccupation: 'STUDENT',
        addressCountry: 'MOROCCO',
        addressCity: 'SETTAT',
        addressZip: '00000',
        educationHistory: [],
        familyMembers: [],
      },
    });

    expect(resolved['slot_t:0:r:0:c:1']).toBe('SAAD MELK');
    expect(resolved['slot_t:0:r:1:c:1']).toBe('VC2589824');
    expect(resolved['slot_p:1']).toBe('MOROCCAN');

    const filledDocx = await renderFilledOfflineFormBuffer({
      fileFormat: 'docx',
      fileBuffer: docxBuf,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      slots: mappedSlots,
      valuesBySlotId: resolved,
    });
    expect(filledDocx.downloadExt).toBe('docx');

    const outZip = await JSZip.loadAsync(filledDocx.buffer);
    const outXml = await outZip.file('word/document.xml')!.async('string');
    expect(outXml).toContain('SAAD MELK');
    expect(outXml).toContain('VC2589824');
    expect(outXml).toContain('MOROCCAN');
    expect(outXml).not.toContain('w:highlight');

    // Verify PDF stamping path too
    const blankPdf = await PDFDocument.create();
    blankPdf.addPage([595, 842]);
    const pdfBuf = Buffer.from(await blankPdf.save());
    const filledPdf = await renderFilledOfflineFormBuffer({
      fileFormat: 'pdf',
      fileBuffer: pdfBuf,
      mimeType: 'application/pdf',
      slots: [
        {
          id: 'pdf_slot_1',
          page: 1,
          xPct: 20,
          yPct: 20,
          wPct: 30,
          hPct: 4,
          detectedLabel: 'Passport No.',
          mappedFieldKey: 'passportNumber',
        },
      ],
      valuesBySlotId: { pdf_slot_1: 'VC2589824' },
    });
    expect(filledPdf.downloadExt).toBe('pdf');
    expect(filledPdf.buffer.subarray(0, 4).toString('utf8')).toBe('%PDF');
  });

  it('extracts exact yellow highlights from GUET PDF and resolves split date, parent age, language, checkboxes, and multi-highlight DOCX runs', async () => {
    const guetPath = 'public/assets/aistudio/Application_Form__de724127.pdf';
    const guetBuf = fs.readFileSync(guetPath);
    const guetSlots = await extractYellowHighlightsFromPdf(guetBuf);
    expect(guetSlots.length).toBeGreaterThanOrEqual(45);
    expect(guetSlots.some((s) => s.page === 1)).toBe(true);
    expect(guetSlots.some((s) => s.page === 3)).toBe(true);
    expect(guetSlots.some((s) => s.page === 4)).toBe(true);
    expect(guetSlots.some((s) => s.page === 5)).toBe(true);

    // Multi-highlight single Word paragraph ("Nationality: [ETHIOPIAN] Passport: [E001]")
    const multiHlXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p>
      <w:r><w:t>Nationality: </w:t></w:r>
      <w:r><w:rPr><w:highlight w:val="yellow"/></w:rPr><w:t>OLD_NAT</w:t></w:r>
      <w:r><w:t> Passport No.: </w:t></w:r>
      <w:r><w:rPr><w:highlight w:val="yellow"/></w:rPr><w:t>OLD_PP</w:t></w:r>
    </w:p>
  </w:body>
</w:document>`;
    const z = new JSZip();
    z.file('word/document.xml', multiHlXml);
    const multiBuf = await z.generateAsync({ type: 'nodebuffer' });
    const parsedMulti = await parseDocxFormStructure(multiBuf);
    expect(parsedMulti.suggestedSlots.length).toBe(2);
    expect(parsedMulti.suggestedSlots[0].docxLocator).toBe('p:0:hl:0');
    expect(parsedMulti.suggestedSlots[1].docxLocator).toBe('p:0:hl:1');

    const resolved = await resolveOfflineFormValuesForStudent(
      [
        { ...parsedMulti.suggestedSlots[0], mappedFieldKey: 'nationality' },
        { ...parsedMulti.suggestedSlots[1], mappedFieldKey: 'passportNumber' },
        { id: 'dob_y', page: 1, xPct: 0, yPct: 0, wPct: 0, hPct: 0, detectedLabel: 'Year', mappedFieldKey: 'dobYear' },
        { id: 'dob_m', page: 1, xPct: 0, yPct: 0, wPct: 0, hPct: 0, detectedLabel: 'Month', mappedFieldKey: 'dobMonth' },
        { id: 'f_age', page: 1, xPct: 0, yPct: 0, wPct: 0, hPct: 0, detectedLabel: 'Father Age', mappedFieldKey: 'fatherAge' },
        { id: 'cb_f', page: 1, xPct: 0, yPct: 0, wPct: 0, hPct: 0, detectedLabel: 'Female', mappedFieldKey: 'checkboxFemale' },
        { id: 'lang', page: 1, xPct: 0, yPct: 0, wPct: 0, hPct: 0, detectedLabel: 'Native Language', mappedFieldKey: 'nativeLanguage' },
      ],
      {
        fullName: 'FATEMEH ESKANDARI',
        surname: 'ESKANDARI',
        givenName: 'FATEMEH',
        passportNumber: 'R73770796',
        passportIssueDate: '2024-01-01',
        passportExpiryDate: '2029-01-01',
        nationality: 'IRANIAN',
        placeOfBirth: 'TEHRAN',
        dateOfBirth: '2005-03-19',
        phone: '+98912000000',
        email: 'fatemeh@example.com',
        address: 'TEHRAN, IRAN',
        targetUniversity: 'Guilin University of Electronic Technology',
        targetMajor: 'Computer Science (Bachelor)',
        profileExt: {
          gender: 'FEMALE',
          religion: 'ISLAMIC',
          maritalStatus: 'SINGLE',
          country: 'IRAN',
          currentOccupation: 'STUDENT',
          addressCountry: 'IRAN',
          addressCity: 'TEHRAN',
          addressZip: '00000',
          educationHistory: [],
          familyMembers: [
            {
              relation: 'FATHER',
              name: 'ALI ESKANDARI',
              occupation: 'BUSINESSMAN',
              organization: 'PERSONAL BUSINESS',
              dateOfBirth: '1975-01-01',
              idOrPassportNumber: 'IR1234',
            },
          ],
        },
      }
    );

    expect(resolved.dob_y).toBe('2005');
    expect(resolved.dob_m).toBe('03');
    expect(Number(resolved.f_age)).toBeGreaterThanOrEqual(50);
    expect(resolved.cb_f).toBe('CHECKED');
    expect(resolved.lang).toBe('PERSIAN');

    const filledMulti = await renderFilledOfflineFormBuffer({
      fileFormat: 'docx',
      fileBuffer: multiBuf,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      slots: [
        { ...parsedMulti.suggestedSlots[0], mappedFieldKey: 'nationality' },
        { ...parsedMulti.suggestedSlots[1], mappedFieldKey: 'passportNumber' },
      ],
      valuesBySlotId: resolved,
    });
    const outZip = await JSZip.loadAsync(filledMulti.buffer);
    const outXml = await outZip.file('word/document.xml')!.async('string');
    expect(outXml).toContain('IRANIAN');
    expect(outXml).toContain('R73770796');
    expect(outXml).not.toContain('OLD_NAT');
    expect(outXml).not.toContain('OLD_PP');
  });

  it('extracts & enriches all 5 Beihang University offline PDFs and fills sponsor, guardian, scholarship, recommendation & integrity forms cleanly', async () => {
    const beihangFiles = [
      { path: 'public/assets/aistudio/financial-guarantee-2_5ebcf18f.pdf', minSlots: 30 },
      { path: 'public/assets/aistudio/guardian-authorisation_dbef0741.pdf', minSlots: 20 },
      { path: 'public/assets/aistudio/integrity-commitment-2_651e6688.pdf', minSlots: 2 },
      { path: 'public/assets/aistudio/recommendation-letter-2_151328de.pdf', minSlots: 8 },
      { path: 'public/assets/aistudio/scholarship-application_f444d920.pdf', minSlots: 15 },
    ];

    const studentCtx = {
      fullName: 'RAHMAN TANVIR',
      surname: 'RAHMAN',
      givenName: 'TANVIR',
      passportNumber: 'A09876543',
      passportIssueDate: '2024-03-10',
      passportExpiryDate: '2034-03-09',
      nationality: 'BANGLADESHI',
      placeOfBirth: 'DHAKA',
      dateOfBirth: '2006-08-19',
      phone: '+8801711223344',
      email: 'tanvir@example.com',
      address: 'DHAKA, BANGLADESH',
      targetUniversity: 'Beihang University',
      targetMajor: 'Computer Science and Technology',
      profileExt: {
        gender: 'MALE',
        religion: 'ISLAM',
        maritalStatus: 'SINGLE',
        country: 'BANGLADESH',
        currentOccupation: 'STUDENT',
        addressCountry: 'BANGLADESH',
        addressCity: 'DHAKA',
        addressZip: '1205',
        educationHistory: [
          {
            universityName: 'DHAKA COLLEGE',
            studyDuration: '2022-07-01 TO 2024-06-30',
            major: 'GENERAL HIGH',
            educationStatus: 'SENIOR HIGH',
          },
        ],
        familyMembers: [
          {
            relation: 'FATHER',
            name: 'MD KARIM RAHMAN',
            occupation: 'BUSINESSMAN',
            organization: 'PERSONAL BUSINESS',
            dateOfBirth: '1974-04-12',
            idOrPassportNumber: 'NID99887766',
          },
        ],
      },
    };

    for (const item of beihangFiles) {
      const buf = fs.readFileSync(item.path);
      const slots = await extractYellowHighlightsFromPdf(buf);
      expect(slots.length).toBeGreaterThanOrEqual(item.minSlots);
      // Verify auto-enrichment mapped key fields automatically without needing manual tagging
      expect(slots.some((s) => s.mappedFieldKey !== 'custom')).toBe(true);

      const vals = await resolveOfflineFormValuesForStudent(slots, studentCtx);
      const outPdf = await renderFilledOfflineFormBuffer({
        fileFormat: 'pdf',
        fileBuffer: buf,
        mimeType: 'application/pdf',
        slots,
        valuesBySlotId: vals,
      });
      expect(outPdf.downloadExt).toBe('pdf');
      expect(outPdf.buffer.subarray(0, 4).toString('utf8')).toBe('%PDF');
    }
  }, 15000);

  it('inspects university form bundles, deduplicates fields, flags missing portfolio items accurately, and parses quick-paste text', async () => {
    const beihangEntries = await Promise.all(
      [
        { title: 'Financial Guarantee', path: 'public/assets/aistudio/financial-guarantee-2_5ebcf18f.pdf' },
        { title: 'Guardian Guarantee', path: 'public/assets/aistudio/guardian-authorisation_dbef0741.pdf' },
        { title: 'Integrity Commitment', path: 'public/assets/aistudio/integrity-commitment-2_651e6688.pdf' },
        { title: 'Recommendation Letter', path: 'public/assets/aistudio/recommendation-letter-2_151328de.pdf' },
        { title: 'Scholarship Application', path: 'public/assets/aistudio/scholarship-application_f444d920.pdf' },
      ].map(async (item) => {
        const slots = await extractYellowHighlightsFromPdf(fs.readFileSync(item.path));
        if (item.title === 'Scholarship Application') {
          slots.push({
            id: 'bh_sc_17',
            page: 1,
            xPct: 74.8,
            yPct: 19.3,
            wPct: 20.6,
            hPct: 14.5,
            detectedLabel: 'Applicant Photo (Top-Right)',
            mappedFieldKey: 'studentPhoto',
          });
        }
        return { formTitle: item.title, slots };
      })
    );

    // Partial CRM student (missing religion, fatherDob, fatherIdOrPassport, studentPhoto)
    const partialCtx = createEmptyStudentFillContext('Beihang University');
    partialCtx.fullName = 'RAHMAN TANVIR';
    partialCtx.surname = 'RAHMAN';
    partialCtx.givenName = 'TANVIR';
    partialCtx.passportNumber = 'A09876543';
    partialCtx.nationality = 'BANGLADESHI';
    partialCtx.dateOfBirth = '2006-08-19';
    partialCtx.phone = '+8801711223344';
    partialCtx.email = 'tanvir@example.com';

    const bundleFields = inspectRequiredFieldsForBundle(beihangEntries, partialCtx, false);
    const keys = new Set(bundleFields.map((f) => f.key));
    // Derived date/checkbox sub-keys must be deduplicated into canonical keys
    expect(keys.has('dobYear')).toBe(false);
    expect(keys.has('checkboxMale')).toBe(false);
    expect(keys.has('todayYear')).toBe(false);
    expect(keys.has('passportNumber')).toBe(true);
    expect(keys.has('studentPhoto')).toBe(true);

    const ppField = bundleFields.find((f) => f.key === 'passportNumber');
    expect(ppField?.missingInPortfolio).toBe(false);
    expect(ppField?.value).toBe('A09876543');

    const fatherOccField = bundleFields.find((f) => f.key === 'fatherOccupation');
    expect(fatherOccField?.missingInPortfolio).toBe(true);

    const photoField = bundleFields.find((f) => f.key === 'studentPhoto');
    expect(photoField?.missingInPortfolio).toBe(true);

    // Quick-paste extraction deterministic parser (runs cleanly even without GEMINI_API_KEY)
    const parsedQuick = await parseQuickTextToOfflineFieldValues(
      'Full Name: ALAM JAHID\nPassport No: B12345678\nNationality: BANGLADESHI\nFather Occupation: ENGINEER\nEmail: jahid@example.com\nPhone: +8801812345678',
      ['fullName', 'passportNumber', 'nationality', 'fatherOccupation', 'email', 'phone']
    );
    expect(parsedQuick.fullName).toBe('ALAM JAHID');
    expect(parsedQuick.passportNumber).toBe('B12345678');
    expect(parsedQuick.nationality).toBe('BANGLADESHI');
    expect(parsedQuick.fatherOccupation).toBe('ENGINEER');
    expect(parsedQuick.email).toBe('jahid@example.com');

    // Override context merging automatically splits fullName into surname + givenName
    const merged = applyFieldOverridesToContext(
      createEmptyStudentFillContext('Beihang University'),
      parsedQuick
    );
    expect(merged.surname).toBe('ALAM');
    expect(merged.givenName).toBe('JAHID');
  });

  it('fills GUET PDF with exact native TimesRoman typography, removes yellow highlights cleanly, preserves underlines, and normalizes .doc uploads', async () => {
    const guetBuf = fs.readFileSync('public/assets/aistudio/Application_Form__de724127.pdf');
    const slots = await extractYellowHighlightsFromPdf(guetBuf);
    const p1Slots = slots.filter((s) => s.page === 1);
    expect(p1Slots.length).toBeGreaterThanOrEqual(5);

    // Map first 5 slots on GUET cover (Name, Nationality, Year, Month, Day)
    const keysOrder = ['fullName', 'nationality', 'todayYear', 'todayMonth', 'todayDay'];
    const mappedP1 = p1Slots.slice(0, 5).map((s, idx) => ({
      ...s,
      mappedFieldKey: keysOrder[idx],
    }));

    const out = await renderFilledOfflineFormBuffer({
      fileFormat: 'pdf',
      fileBuffer: guetBuf,
      mimeType: 'application/pdf',
      slots: mappedP1,
      valuesBySlotId: {
        [mappedP1[0].id]: 'MELK SAAD',
        [mappedP1[1].id]: 'MOROCCAN',
        [mappedP1[2].id]: '2026',
        [mappedP1[3].id]: '11',
        [mappedP1[4].id]: '28',
      },
    });

    // Inspect Page 1 text via pdfjs-dist to confirm TimesRoman serif font, exact sizes, and baselines
    const loadedOut = await pdfjsLib.getDocument({ data: new Uint8Array(out.buffer), verbosity: 0 }).promise;
    const page1 = await loadedOut.getPage(1);
    const tc = await page1.getTextContent();
    const styles = tc.styles as Record<string, { fontFamily?: string }>;
    const items = tc.items as Array<{ str?: string; fontName?: string; transform?: number[]; height?: number }>;

    const findItem = (txt: string) => items.find((i) => (i.str || '').includes(txt));
    const nameItem = findItem('MELK SAAD');
    const natItem = findItem('MOROCCAN');
    const yearItem = findItem('2026');

    expect(nameItem).toBeDefined();
    expect(natItem).toBeDefined();
    expect(yearItem).toBeDefined();
    expect(styles[nameItem!.fontName || '']?.fontFamily).toBe('serif');
    expect(styles[natItem!.fontName || '']?.fontFamily).toBe('serif');
    expect(nameItem!.height).toBeCloseTo(16.08, 1);
    expect(natItem!.height).toBeCloseTo(16.08, 1);
    expect(yearItem!.height).toBeCloseTo(12.0, 1);
    expect(nameItem!.transform?.[5]).toBeCloseTo(311.14, 1);
    expect(natItem!.transform?.[5]).toBeCloseTo(279.91, 1);

    // Inspect decompressed Page 1 content stream to ensure yellow fills (`1 1 0 rg ... ref*`) are suppressed and underlines remain
    const pdfDocOut = await PDFDocument.load(out.buffer, { ignoreEncryption: true });
    const p1Node = pdfDocOut.getPages()[0].node;
    const contents = p1Node.Contents();
    const refs =
      contents instanceof PDFArray
        ? Array.from({ length: contents.size() }, (_, idx) => contents.get(idx))
        : contents
        ? [contents]
        : [];
    let p1StreamText = '';
    for (const ref of refs) {
      const stream = pdfDocOut.context.lookup(ref);
      if (stream instanceof PDFRawStream) {
        const filter = stream.dict.get(PDFName.of('Filter'))?.toString() || '';
        const rawBytes = filter.includes('FlateDecode')
          ? zlib.inflateSync(Buffer.from(stream.contents))
          : Buffer.from(stream.contents);
        p1StreamText += rawBytes.toString('latin1');
      }
    }
    expect(p1StreamText).not.toMatch(/1\s+1\s+0\s+rg[\s\S]{0,80}re\s*f\*?/);
    expect(p1StreamText).toContain('0 g');

    // Also verify highlight annotations were stripped cleanly
    const annots = p1Node.Annots();
    if (annots) {
      for (let i = 0; i < annots.size(); i++) {
        const d = annots.lookup(i);
        if (d instanceof PDFDict) {
          expect(d.get(PDFName.of('Subtype'))?.toString()).not.toBe('/Highlight');
        }
      }
    }

    // Verify misnamed .doc (OOXML PK header & %PDF header) normalizes cleanly
    const fakeZip = new JSZip();
    fakeZip.file('word/document.xml', '<w:document/>');
    const pkBuf = await fakeZip.generateAsync({ type: 'nodebuffer' });
    const normPk = await normalizeUploadedOfflineFormBuffer({
      fileBuffer: pkBuf,
      fileName: 'misnamed_form.doc',
      mimeType: 'application/msword',
    });
    expect(normPk.fileFormat).toBe('docx');
    expect(normPk.fileName.endsWith('.docx')).toBe(true);

    const normPdf = await normalizeUploadedOfflineFormBuffer({
      fileBuffer: guetBuf,
      fileName: 'misnamed_form.doc',
      mimeType: 'application/msword',
    });
    expect(normPdf.fileFormat).toBe('pdf');
    expect(normPdf.fileName.endsWith('.pdf')).toBe(true);
  });

  it('normalizes multi-page scraped university portal pages into complete CRM student portfolio', async () => {
    const portalResult = await normalizePortalScanToPortfolio({
      portalUrl: 'https://admission.guet.edu.cn/apply/step1',
      pages: [
        {
          title: 'Step 1: Personal Info',
          fields: [
            { label: 'Surname', value: 'KHAN' },
            { label: 'Given Name', value: 'ARAFAT' },
            { label: 'Passport Number', value: 'EB9911223' },
            { label: 'Nationality', value: 'BANGLADESHI' },
            { label: 'Date of Birth', value: '2004-06-15' },
            { label: 'Gender', value: 'MALE' },
          ],
        },
        {
          title: 'Step 2: Contact & Family',
          fields: [
            { label: 'Email', value: 'arafat.khan@example.com' },
            { label: 'Phone', value: '+8801711002233' },
            { label: "Father's Name", value: 'MD SALIM KHAN' },
            { label: "Father's Occupation", value: 'ENGINEER' },
          ],
        },
        {
          title: 'Step 3: Study Plan',
          fields: [
            { label: 'Applying Major', value: 'Computer Science' },
            { label: 'Senior High School', value: 'DHAKA RESIDENTIAL COLLEGE' },
          ],
        },
      ],
    });

    expect(portalResult.portalDomain).toBe('admission.guet.edu.cn');
    expect(portalResult.scannedPagesCount).toBe(3);
    expect(portalResult.context.fullName).toBe('KHAN ARAFAT');
    expect(portalResult.context.passportNumber).toBe('EB9911223');
    expect(portalResult.context.nationality).toBe('BANGLADESHI');
    expect(portalResult.context.email).toBe('arafat.khan@example.com');
    expect(portalResult.context.profileExt.familyMembers[0]?.name).toBe('MD SALIM KHAN');
    expect(portalResult.context.profileExt.familyMembers[0]?.occupation).toBe('ENGINEER');
  });

  it('preserves .docx raw buffer, replaces only matched yellow runs in place, supports nested tables/sdt/txbxContent/header, and warns on legacy .doc', async () => {
    const complexDocXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml">
  <w:body>
    <w:p w14:paraId="PARA_001">
      <w:pPr><w:jc w:val="left"/></w:pPr>
      <w:r><w:rPr><w:rFonts w:ascii="Times New Roman"/><w:sz w:val="24"/></w:rPr><w:t xml:space="preserve">Name: </w:t></w:r>
      <w:r><w:tab/></w:r>
      <w:r><w:rPr><w:rFonts w:ascii="Times New Roman"/><w:sz w:val="24"/><w:highlight w:val="yellow"/></w:rPr><w:t>OLD_NAME</w:t></w:r>
      <w:r><w:t> (Keep Tail)</w:t></w:r>
    </w:p>
    <w:sdt>
      <w:sdtPr><w:alias w:val="MissingPhoneTag"/></w:sdtPr>
      <w:sdtContent>
        <w:p w14:paraId="PARA_002">
          <w:r><w:t xml:space="preserve">Phone: </w:t></w:r>
          <w:r><w:rPr><w:highlight w:val="yellow"/></w:rPr><w:t>KEEP_MISSING_PHONE</w:t></w:r>
        </w:p>
      </w:sdtContent>
    </w:sdt>
    <w:p w14:paraId="PARA_TBX">
      <w:r>
        <w:drawing>
          <w:txbxContent>
            <w:p><w:r><w:t xml:space="preserve">Passport: </w:t></w:r><w:r><w:rPr><w:shd w:val="clear" w:fill="FFFF00"/></w:rPr><w:t>OLD_PP</w:t></w:r></w:p>
          </w:txbxContent>
        </w:drawing>
      </w:r>
    </w:p>
    <w:tbl>
      <w:tr>
        <w:tc>
          <w:tcPr><w:shd w:val="clear" w:fill="E8EEF5"/></w:tcPr>
          <w:p><w:r><w:t>Outer Cell</w:t></w:r></w:p>
          <w:tbl>
            <w:tr>
              <w:tc><w:p><w:r><w:t>Nationality</w:t></w:r></w:p></w:tc>
              <w:tc><w:p><w:r><w:rPr><w:highlight w:val="yellow"/></w:rPr><w:t>OLD_NAT</w:t></w:r></w:p></w:tc>
            </w:tr>
          </w:tbl>
        </w:tc>
      </w:tr>
    </w:tbl>
  </w:body>
</w:document>`;

    const header1Xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:p><w:r><w:t xml:space="preserve">Applicant: </w:t></w:r><w:r><w:rPr><w:highlight w:val="yellow"/></w:rPr><w:t>HDR_OLD</w:t></w:r></w:p>
</w:hdr>`;

    const z = new JSZip();
    z.file('word/document.xml', complexDocXml);
    z.file('word/header1.xml', header1Xml);
    const docxBuf = await z.generateAsync({ type: 'nodebuffer' });

    // Genuine .docx stays byte-for-byte untouched
    const normalizedDocx = await normalizeUploadedOfflineFormBuffer({
      fileBuffer: docxBuf,
      fileName: 'complex_form.docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
    expect(normalizedDocx.fileFormat).toBe('docx');
    expect(normalizedDocx.buffer.equals(docxBuf)).toBe(true);

    // Legacy binary .doc warns user to save/convert as .docx
    const legacyOleBuf = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00]);
    await expect(
      normalizeUploadedOfflineFormBuffer({
        fileBuffer: legacyOleBuf,
        fileName: 'legacy.doc',
        mimeType: 'application/msword',
      })
    ).rejects.toThrow(/\.docx/i);

    const parsed = await parseDocxFormStructure(docxBuf);
    const locs = parsed.suggestedSlots.map((s) => s.docxLocator);
    expect(locs).toContain('p:0');
    expect(locs).toContain('p:1');
    expect(locs).toContain('p:2:tb:0:p:0');
    expect(locs).toContain('t:0:r:0:c:0:nt:0:r:0:c:1');
    expect(locs).toContain('header1.xml:p:0');

    const slotByLoc = new Map(parsed.suggestedSlots.map((s) => [s.docxLocator!, s]));
    const filled = await renderFilledOfflineFormBuffer({
      fileFormat: 'docx',
      fileBuffer: docxBuf,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      slots: parsed.suggestedSlots,
      valuesBySlotId: {
        [slotByLoc.get('p:0')!.id]: 'ALAM JAHID',
        // Leave p:1 (KEEP_MISSING_PHONE) missing/blank on purpose!
        [slotByLoc.get('p:1')!.id]: '',
        [slotByLoc.get('p:2:tb:0:p:0')!.id]: 'B12345678',
        [slotByLoc.get('t:0:r:0:c:0:nt:0:r:0:c:1')!.id]: 'BANGLADESHI',
        [slotByLoc.get('header1.xml:p:0')!.id]: 'ALAM JAHID',
      },
    });

    const outZip = await JSZip.loadAsync(filled.buffer);
    const outDocXml = await outZip.file('word/document.xml')!.async('string');
    const outHdrXml = await outZip.file('word/header1.xml')!.async('string');

    // Original <w:p> attributes, tabs, font/size, tail run, and cell shading preserved
    expect(outDocXml).toContain('w14:paraId="PARA_001"');
    expect(outDocXml).toContain('<w:tab/>');
    expect(outDocXml).toContain('w:ascii="Times New Roman"');
    expect(outDocXml).toContain('<w:sz w:val="24"/>');
    expect(outDocXml).toContain('Name: ');
    expect(outDocXml).toContain(' (Keep Tail)');
    expect(outDocXml).toContain('ALAM JAHID');
    expect(outDocXml).not.toContain('OLD_NAME');
    expect(outDocXml).toContain('B12345678');
    expect(outDocXml).not.toContain('OLD_PP');
    expect(outDocXml).toContain('BANGLADESHI');
    expect(outDocXml).not.toContain('OLD_NAT');
    expect(outDocXml).toContain('w:fill="E8EEF5"');

    // Missing/unmatched p:1 keeps BOTH original text and yellow highlight intact!
    expect(outDocXml).toContain('KEEP_MISSING_PHONE');
    expect(outDocXml).toContain('<w:highlight w:val="yellow"/>');

    // Header XML updated in place
    expect(outHdrXml).toContain('ALAM JAHID');
    expect(outHdrXml).not.toContain('HDR_OLD');
    expect(outHdrXml).not.toContain('<w:highlight');
  });

  it('extracts Xingtai University PDF inverted-CTM highlights, enriches multi-column & wrapped cells, and fills upright in place', async () => {
    const xingtaiBuf = fs.readFileSync('public/assets/aistudio/_______________1e49ed58.pdf');
    const rawSlots = await extractYellowHighlightsFromPdf(xingtaiBuf);
    expect(rawSlots.length).toBeGreaterThanOrEqual(65);

    const slots = await enrichPdfHighlightSlotsWithText(xingtaiBuf, rawSlots);
    const keys = slots.map((s) => s.mappedFieldKey);

    expect(keys).toContain('surname');
    expect(keys).toContain('givenName');
    expect(keys).toContain('gender');
    expect(keys).toContain('nationality');
    expect(keys).toContain('nativeLanguage');
    expect(keys).toContain('dobMonth');
    expect(keys).toContain('dobDay');
    expect(keys).toContain('dobYear');
    expect(keys).toContain('passportExpiryMonth');
    expect(keys).toContain('passportExpiryDay');
    expect(keys).toContain('passportExpiryYear');
    expect(keys).toContain('studentPhoto');
    expect(keys).toContain('targetMajor');
    expect(keys).toContain('studyStartMonth');
    expect(keys).toContain('studyStartYear');
    expect(keys).toContain('studyEndMonth');
    expect(keys).toContain('studyEndYear');
    expect(keys).toContain('seniorHighSchool');
    expect(keys).toContain('juniorHighSchool');
    expect(keys).toContain('fatherName');
    expect(keys).toContain('fatherOccupation');
    expect(keys).toContain('fatherEmail');
    expect(keys).toContain('fatherAddress');
    expect(keys).toContain('motherName');
    expect(keys).toContain('motherOccupation');
    expect(keys).toContain('motherEmail');
    expect(keys).toContain('motherAddress');
    expect(keys).toContain('todayDate');

    // Study End Year wrapped line on Page 2 must not collapse into studyStartYear
    const studyEndYears = slots.filter((s) => s.mappedFieldKey === 'studyEndYear');
    expect(studyEndYears.length).toBe(1);

    // Extra row >= 3 in Education table and multi-line wrapped continuations in Family table must become clearMask
    const clearMasks = slots.filter((s) => s.mappedFieldKey === 'clearMask');
    expect(clearMasks.length).toBeGreaterThanOrEqual(12);

    const ctx = applyFieldOverridesToContext(createEmptyStudentFillContext('Xingtai University'), {
      surname: 'HASAN',
      givenName: 'RAFIQUL',
      gender: 'MALE',
      nationality: 'BANGLADESHI',
      country: 'BANGLADESH',
      dateOfBirth: '2005-08-25',
      placeOfBirth: 'DHAKA',
      passportNumber: 'A09876543',
      passportExpiryDate: '2033-03-09',
      maritalStatus: 'SINGLE',
      religion: 'ISLAM',
      address: 'BANANI DHAKA',
      phone: '+8801712345678',
      email: 'rafiqul.hasan@example.com',
      targetMajor: 'Computer Science and Technology',
      seniorHighSchool: 'NOTRE DAME COLLEGE DHAKA',
      seniorHighDuration: '2021-07 to 2023-06',
      seniorHighStatus: 'GRADUATED',
      juniorHighSchool: 'IDEAL SCHOOL AND COLLEGE',
      juniorHighDuration: '2019-01 to 2021-05',
      juniorHighStatus: 'GRADUATED',
      fatherName: 'MD KARIM HASAN',
      fatherDob: '1974-01-01',
      fatherOccupation: 'BUSINESSMAN',
      motherName: 'BEGUM SALMA',
      motherDob: '1980-01-01',
      motherOccupation: 'TEACHER',
      sponsorRelation: 'FATHER',
    });

    const bundleFields = inspectRequiredFieldsForBundle(
      [{ formTitle: 'Xingtai Application Form', slots }],
      ctx,
      true
    );
    expect(bundleFields.length).toBeGreaterThan(20);
    expect(bundleFields.filter((f) => f.missingInPortfolio)).toEqual([]);

    const values = await resolveOfflineFormValuesForStudent(slots, ctx, {
      studyStartYear: '2026',
      studyStartMonth: '09',
      studyEndYear: '2030',
      studyEndMonth: '07',
      fatherPhone: '+8801811223344',
      fatherEmail: 'karim.hasan@example.com',
      fatherAddress: 'BANANI DHAKA',
      motherPhone: '+8801911223344',
      motherEmail: 'salma.hasan@example.com',
      motherAddress: 'BANANI DHAKA',
    });

    const out = await renderFilledOfflineFormBuffer({
      fileFormat: 'pdf',
      fileBuffer: xingtaiBuf,
      mimeType: 'application/pdf',
      slots,
      valuesBySlotId: values,
    });
    expect(out.downloadExt).toBe('pdf');

    // Verify yellow highlight fills are suppressed on all 3 pages and filled values appear in pdfjs text
    const outPdf = await pdfjsLib.getDocument({ data: new Uint8Array(out.buffer), useSystemFonts: true }).promise;
    expect(outPdf.numPages).toBe(3);
    const p1Text = ((await (await outPdf.getPage(1)).getTextContent()).items as any[])
      .map((it) => it.str)
      .join(' ');
    expect(p1Text).toContain('HASAN');
    expect(p1Text).toContain('RAFIQUL');
    expect(p1Text).toContain('A09876543');

    const p2Text = ((await (await outPdf.getPage(2)).getTextContent()).items as any[])
      .map((it) => it.str)
      .join(' ');
    expect(p2Text).toContain('Computer Science and Technology');
    expect(p2Text).toContain('NOTRE DAME COLLEGE DHAKA');
    expect(p2Text).toContain('Self-Supporting');

    const pdfDocOut = await PDFDocument.load(out.buffer, { ignoreEncryption: true });
    for (let p = 0; p < pdfDocOut.getPageCount(); p++) {
      const pNode = pdfDocOut.getPages()[p].node;
      const contents = pNode.Contents();
      const refs =
        contents instanceof PDFArray
          ? Array.from({ length: contents.size() }, (_, idx) => contents.get(idx))
          : contents
          ? [contents]
          : [];
      let streamText = '';
      for (const ref of refs) {
        const stream = pdfDocOut.context.lookup(ref);
        if (stream instanceof PDFRawStream) {
          const filter = stream.dict.get(PDFName.of('Filter'))?.toString() || '';
          const rawBytes = filter.includes('FlateDecode')
            ? zlib.inflateSync(Buffer.from(stream.contents))
            : Buffer.from(stream.contents);
          streamText += rawBytes.toString('latin1');
        }
      }
      expect(streamText).not.toMatch(/1\s+1\s+0\s+rg[\s\S]{0,80}re\s*f\*?/);
    }
  });
});

describe('Text File Filename-Only Email Extraction', () => {
  it('parses email strictly from .txt filenames and classifies them as Other', () => {
    expect(extractEmailFromTextFilename('rahim123@gmail.com.txt')).toBe('rahim123@gmail.com');
    expect(extractEmailFromTextFilename('1. Saad_Melk@yahoo.com.txt')).toBe('saad_melk@yahoo.com');
    expect(extractEmailFromTextFilename('notes.txt')).toBeNull();
    expect(extractEmailFromTextFilename('student@gmail.com.pdf')).toBeNull();
    expect(classifyDocumentFromFilename('rahim123@gmail.com.txt')).toBe('Other');
  });

  it('uses renamed 0-byte .txt filename for email and ignores emails inside Application Form, CV, or gap filling', async () => {
    const extractor: IMultimodalExtractor = {
      async classifyDocument(doc) {
        return doc.requestedType === 'Auto-detect' ? 'Other' : doc.requestedType;
      },
      async extractPrimaryDocument(_doc, resolvedType) {
        if (resolvedType === 'Application Form') {
          return {
            phone: '+8801711112222',
            email: 'wrong.agent.form@example.com',
            address: 'DHAKA, BANGLADESH',
          };
        }
        return {};
      },
      async extractGapFields() {
        return [{ key: 'email', value: 'wrong.gap@example.com', confidence: 0.99 }];
      },
    };

    const withTxt = await runFieldResolutionEngine(
      [
        {
          tempId: '1',
          fileName: 'Application Form.docx',
          mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          buffer: Buffer.from('form'),
          requestedType: 'Application Form',
        },
        {
          tempId: '2',
          fileName: 'student.real99@gmail.com.txt',
          mimeType: 'text/plain',
          buffer: Buffer.alloc(0),
          requestedType: 'Auto-detect',
        },
      ],
      extractor
    );

    expect(withTxt.fields.email.value).toBe('student.real99@gmail.com');
    expect(withTxt.fields.email.status).toBe('OK');
    expect(withTxt.fields.email.source_document).toBe('student.real99@gmail.com.txt');

    const withoutTxt = await runFieldResolutionEngine(
      [
        {
          tempId: '1',
          fileName: 'Application Form.docx',
          mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          buffer: Buffer.from('form'),
          requestedType: 'Application Form',
        },
      ],
      extractor
    );

    expect(withoutTxt.fields.email.value).toBeNull();
    expect(withoutTxt.fields.email.status).toBe('ERROR');
  });
});

describe('Extended Student Portfolio Fields (Referee, Financial Support, Health & Parents Contact)', () => {
  it('populates MALISHAEDU referee defaults, Father-derived financial support, shared parent contacts, and health defaults', async () => {
    const extractor: IMultimodalExtractor = {
      async classifyDocument(doc) {
        return doc.requestedType;
      },
      async extractPrimaryDocument(_doc, resolvedType) {
        if (resolvedType === 'Passport') {
          return {
            passportNumber: 'P1234567',
            surname: 'AHMED',
            givenName: 'TARIQ',
            nationality: 'BANGLADESHI',
            placeOfBirth: 'DHAKA',
            dateOfBirth: '2004-05-12',
          };
        }
        if (resolvedType === 'Application Form') {
          return {
            address: 'HOUSE 12, ROAD 4, DHANMONDI, DHAKA',
            addressProvince: 'DHAKA DIVISION',
            phone: '+8801700001122',
            fatherName: 'KARIM AHMED',
            motherName: 'SALMA BEGUM',
          };
        }
        return {};
      },
      async extractGapFields() {
        return [];
      },
    };

    const out = await runFieldResolutionEngine(
      [
        {
          tempId: '1',
          fileName: '1.Passport.jpg',
          mimeType: 'image/jpeg',
          buffer: Buffer.from('a'),
          requestedType: 'Passport',
        },
        {
          tempId: '2',
          fileName: '2.Application Form.docx',
          mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          buffer: Buffer.from('b'),
          requestedType: 'Application Form',
        },
        {
          tempId: '3',
          fileName: 'tariq.ahmed@gmail.com.txt',
          mimeType: 'text/plain',
          buffer: Buffer.alloc(0),
          requestedType: 'Auto-detect',
        },
      ],
      extractor
    );

    expect(out.portfolioProfile.drugHistory).toBe('NO');
    expect(out.portfolioProfile.physicalStatus).toBe('HEALTHY');
    expect(out.portfolioProfile.addressProvince).toBe('DHAKA DIVISION');
    expect(out.portfolioProfile.referee).toEqual(DEFAULT_REFEREE_PROFILE);

    const [father, mother] = out.portfolioProfile.familyMembers;
    expect(father.phone).toBe('+8801700001122');
    expect(father.email).toBe('tariq.ahmed@gmail.com');
    expect(father.address).toBe('HOUSE 12, ROAD 4, DHANMONDI, DHAKA');
    expect(mother.phone).toBe(father.phone);
    expect(mother.email).toBe(father.email);
    expect(mother.address).toBe(father.address);

    expect(out.portfolioProfile.financialSupport).toEqual({
      supporterName: 'KARIM AHMED',
      relation: 'FATHER',
      occupation: '',
      workUnit: '',
      phone: '+8801700001122',
      email: 'tariq.ahmed@gmail.com',
      address: 'HOUSE 12, ROAD 4, DHANMONDI, DHAKA',
    });
  });

  it('maps and resolves drugHistory, physicalStatus, addressProvince, diplomaReceived, referee, and financial support fields in offline forms', async () => {
    expect(heuristicFieldMap('History of drug taking')).toBe('drugHistory');
    expect(heuristicFieldMap('Physical Status')).toBe('physicalStatus');
    expect(heuristicFieldMap('Province / State')).toBe('addressProvince');
    expect(heuristicFieldMap('Diploma received')).toBe('seniorHighDiploma');
    expect(heuristicFieldMap('Referee Name')).toBe('refereeName');
    expect(heuristicFieldMap('Referee Institution')).toBe('refereeInstitution');
    expect(heuristicFieldMap('Referee Title')).toBe('refereeTitle');
    expect(heuristicFieldMap('Referee Tel')).toBe('refereePhone');
    expect(heuristicFieldMap('Referee Email')).toBe('refereeEmail');
    expect(heuristicFieldMap('Referee Address')).toBe('refereeAddress');
    expect(heuristicFieldMap('Source of Financial Support Name')).toBe('financialSupporterName');
    expect(heuristicFieldMap('Financial Sponsor Work Unit / Employer')).toBe('financialSupporterWorkUnit');

    const ctx = createEmptyStudentFillContext('Xingtai University');
    ctx.phone = '+8801700001122';
    ctx.email = 'tariq.ahmed@gmail.com';
    ctx.address = 'DHANMONDI, DHAKA';
    ctx.profileExt = {
      gender: 'MALE',
      religion: 'ISLAM',
      maritalStatus: 'SINGLE',
      country: 'BANGLADESH',
      currentOccupation: 'STUDENT',
      drugHistory: 'NO',
      physicalStatus: 'HEALTHY',
      addressCountry: 'BANGLADESH',
      addressProvince: 'DHAKA',
      addressCity: 'DHAKA',
      addressZip: '1209',
      educationHistory: [
        {
          universityName: 'DHAKA COLLEGE',
          studyDuration: '2021-07 TO 2023-06',
          major: 'SCIENCE',
          educationStatus: 'SENIOR HIGH',
          diplomaReceived: 'HIGH SCHOOL DIPLOMA',
        },
      ],
      familyMembers: [
        {
          relation: 'FATHER',
          name: 'KARIM AHMED',
          occupation: 'BUSINESSMAN',
          organization: 'KARIM TRADERS',
          dateOfBirth: '1970-01-01',
          idOrPassportNumber: 'N12345',
          phone: '+8801700001122',
          email: 'tariq.ahmed@gmail.com',
          address: 'DHANMONDI, DHAKA',
        },
        {
          relation: 'MOTHER',
          name: 'SALMA BEGUM',
          occupation: 'HOUSEWIFE',
          organization: 'HOME',
          dateOfBirth: '1975-01-01',
          idOrPassportNumber: 'N67890',
          phone: '+8801700001122',
          email: 'tariq.ahmed@gmail.com',
          address: 'DHANMONDI, DHAKA',
        },
      ],
      referee: { ...DEFAULT_REFEREE_PROFILE },
      financialSupport: {
        supporterName: 'KARIM AHMED',
        relation: 'FATHER',
        occupation: 'BUSINESSMAN',
        workUnit: 'KARIM TRADERS',
        phone: '+8801700001122',
        email: 'tariq.ahmed@gmail.com',
        address: 'DHANMONDI, DHAKA',
      },
    };

    const slots = [
      { id: 's1', page: 1, xPct: 0, yPct: 0, wPct: 10, hPct: 5, detectedLabel: 'Drug', mappedFieldKey: 'drugHistory' as const },
      { id: 's2', page: 1, xPct: 0, yPct: 0, wPct: 10, hPct: 5, detectedLabel: 'Health', mappedFieldKey: 'physicalStatus' as const },
      { id: 's3', page: 1, xPct: 0, yPct: 0, wPct: 10, hPct: 5, detectedLabel: 'Province', mappedFieldKey: 'addressProvince' as const },
      { id: 's4', page: 1, xPct: 0, yPct: 0, wPct: 10, hPct: 5, detectedLabel: 'Diploma', mappedFieldKey: 'seniorHighDiploma' as const },
      { id: 's5', page: 1, xPct: 0, yPct: 0, wPct: 10, hPct: 5, detectedLabel: 'Referee Name', mappedFieldKey: 'refereeName' as const },
      { id: 's6', page: 1, xPct: 0, yPct: 0, wPct: 10, hPct: 5, detectedLabel: 'Referee Title', mappedFieldKey: 'refereeTitle' as const },
      { id: 's7', page: 1, xPct: 0, yPct: 0, wPct: 10, hPct: 5, detectedLabel: 'Referee Phone', mappedFieldKey: 'refereePhone' as const },
      { id: 's8', page: 1, xPct: 0, yPct: 0, wPct: 10, hPct: 5, detectedLabel: 'Referee Email', mappedFieldKey: 'refereeEmail' as const },
      { id: 's9', page: 1, xPct: 0, yPct: 0, wPct: 10, hPct: 5, detectedLabel: 'Supporter', mappedFieldKey: 'financialSupporterName' as const },
      { id: 's10', page: 1, xPct: 0, yPct: 0, wPct: 10, hPct: 5, detectedLabel: 'Work Unit', mappedFieldKey: 'financialSupporterWorkUnit' as const },
    ];

    const resolved = await resolveOfflineFormValuesForStudent(slots, ctx);
    expect(resolved.s1).toBe('NO');
    expect(resolved.s2).toBe('HEALTHY');
    expect(resolved.s3).toBe('DHAKA');
    expect(resolved.s4).toBe('HIGH SCHOOL DIPLOMA');
    expect(resolved.s5).toBe('MALISHAEDU');
    expect(resolved.s6).toBe('AGENT');
    expect(resolved.s7).toBe('+8618613114366');
    expect(resolved.s8).toBe('mmarufbd@vip.163.com');
    expect(resolved.s9).toBe('KARIM AHMED');
    expect(resolved.s10).toBe('KARIM TRADERS');
  });

  it('picks scanned student photo cleanly (e.g. 8.PIC.jpg), respects manual override/removal, and embeds real image in DOCX offline forms without AUTO_PHOTO text', async () => {
    expect(isStudentPhotoFilename('8.PIC.jpg')).toBe(true);
    expect(isStudentPhotoFilename('1.Passport.jpg')).toBe(false);
    expect(isStudentPhotoFilename('2.1 HSC Original Certificate.jpg')).toBe(false);

    const docs = [
      { fileName: '1.Passport.jpg', mimeType: 'image/jpeg', documentType: 'Passport', storageKey: 'k_pp' },
      { fileName: '2.1 HSC Original Certificate.jpg', mimeType: 'image/jpeg', documentType: 'Certificate', storageKey: 'k_cert' },
      { fileName: '8.PIC.jpg', mimeType: 'image/jpeg', documentType: 'Other', storageKey: 'k_pic' },
    ];
    expect(pickBestStudentPhotoDoc(docs)?.storageKey).toBe('k_pic');
    expect(pickBestStudentPhotoDoc(docs, '__NONE__')).toBeNull();

    const withCustomUpload = [
      ...docs,
      { fileName: 'portfolio-photo-1.png', mimeType: 'image/png', documentType: 'Student Photo', storageKey: 'k_custom' },
    ];
    expect(pickBestStudentPhotoDoc(withCustomUpload)?.storageKey).toBe('k_custom');
    expect(pickBestStudentPhotoDoc(withCustomUpload, 'k_pic')?.storageKey).toBe('k_pic');

    const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:tbl>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Full Name</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t></w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Photo</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
  </w:body>
</w:document>`;

    const zip = new JSZip();
    zip.file('word/document.xml', docXml);
    zip.file(
      '[Content_Types].xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>'
    );
    zip.file(
      'word/_rels/document.xml.rels',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>'
    );
    const docxBuf = await zip.generateAsync({ type: 'nodebuffer' });

    const parsed = await parseDocxFormStructure(docxBuf);
    const photoSlot = parsed.suggestedSlots.find((s) => s.mappedFieldKey === 'studentPhoto');
    expect(photoSlot).toBeDefined();

    const nameSlot = parsed.suggestedSlots.find((s) => s.docxLocator === 't:0:r:0:c:1');
    expect(nameSlot).toBeDefined();

    const slots = [
      { ...nameSlot!, mappedFieldKey: 'fullName' as const },
      { ...photoSlot!, mappedFieldKey: 'studentPhoto' as const },
    ];

    const valuesBySlotId = {
      [nameSlot!.id]: 'MELK SAAD',
      [photoSlot!.id]: 'AUTO_PHOTO',
    };

    const fakeJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);
    const filled = await renderFilledOfflineFormBuffer({
      fileFormat: 'docx',
      fileBuffer: docxBuf,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      slots,
      valuesBySlotId,
      studentPhotoBuffer: fakeJpeg,
    });

    const outZip = await JSZip.loadAsync(filled.buffer);
    const outDocXml = await outZip.file('word/document.xml')!.async('string');
    const outRelsXml = await outZip.file('word/_rels/document.xml.rels')!.async('string');
    const outCtXml = await outZip.file('[Content_Types].xml')!.async('string');

    expect(outDocXml).toContain('MELK SAAD');
    expect(outDocXml).not.toContain('AUTO_PHOTO');
    expect(outDocXml).toContain('<w:drawing>');
    expect(outRelsXml).toContain('media/crm_student_photo.jpg');
    expect(outCtXml).toContain('Extension="jpg"');
    expect(outZip.file('word/media/crm_student_photo.jpg')).toBeTruthy();
  });

  it('resolves Guinea (GUINEENNE) 12th grade Scholaro + academic calendar durations, extracts parents from Police Clearance, and formats clean Copy text without serial numbers', async () => {
    const extractor: IMultimodalExtractor = {
      async classifyDocument(doc) {
        return doc.requestedType === 'Auto-detect'
          ? classifyDocumentFromFilename(doc.fileName) || 'Other'
          : doc.requestedType;
      },
      async extractPrimaryDocument(doc, resolvedType) {
        if (resolvedType === 'Passport') {
          return {
            passportNumber: 'O01244913',
            surname: 'SYLLA',
            givenName: "M'BALIA",
            nationality: 'GUINEENNE',
            placeOfBirth: 'CONAKRY',
            dateOfBirth: '2002-11-11',
            passportIssueDate: '2026-09-23',
            passportExpiryDate: '2031-09-23',
          };
        }
        if (resolvedType === 'Certificate') {
          return {
            institutionName: "MINISTERE DE L'ENSEIGNEMENT PRE-UNIVERSITAIRE",
            subjectMajor: 'SCIENCES SOCIALES',
            educationLevel: 'senior_high',
            explicitStartDate: null,
            graduationOrEndDate: '2024-07-27',
          };
        }
        if (resolvedType === 'Transcript') {
          return {
            institutionName: 'GS HADJA HABY DIAKITE',
            subjectMajor: 'SCIENCES SOCIALES',
            educationLevel: 'senior_high',
            // 1-year Grade 12 transcript (<500 days) must NOT skip 3-yr Scholaro duration!
            explicitStartDate: '2023-10-25',
            graduationOrEndDate: '2024-07-27',
          };
        }
        if (doc.fileName.toLowerCase().includes('non criminal')) {
          return {
            fatherName: 'SYLLA IBRAHIMA SORY',
            motherName: "N'GOMET CONTE",
            phone: '+224622960960',
            address: 'CONAKRY, REPUBLIQUE DE GUINEE',
          };
        }
        return {};
      },
      async extractGapFields() {
        return [];
      },
    };

    const out = await runFieldResolutionEngine(
      [
        { tempId: '1', fileName: '1.Passport.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('a'), requestedType: 'Passport' },
        { tempId: '2', fileName: '2.1 Certificate.pdf', mimeType: 'application/pdf', buffer: Buffer.from('b'), requestedType: 'Certificate' },
        { tempId: '3', fileName: '3.1 Transcript.pdf', mimeType: 'application/pdf', buffer: Buffer.from('c'), requestedType: 'Transcript' },
        { tempId: '4', fileName: '6.Non criminal certificate.pdf', mimeType: 'application/pdf', buffer: Buffer.from('d'), requestedType: 'Other' },
        { tempId: '5', fileName: 'sylla13@eduimail.com.txt', mimeType: 'text/plain', buffer: Buffer.alloc(0), requestedType: 'Auto-detect' },
      ],
      extractor
    );

    expect(out.portfolioProfile.country).toBe('GUINEA');
    expect(out.fields.institutionName.value).toBe('GS HADJA HABY DIAKITE');
    expect(out.fields.subjectMajor.value).toBe('SCIENCES SOCIALES');
    expect(out.fields.duration.value).toBe('2021-10-01 to 2024-06-30');
    expect(out.fields.fatherName.value).toBe('SYLLA IBRAHIMA SORY');
    expect(out.fields.motherName.value).toBe("N'GOMET CONTE");
    expect(out.fields.email.value).toBe('sylla13@eduimail.com');
    expect(out.portfolioProfile.educationHistory[0]).toEqual({
      universityName: 'GS HADJA HABY DIAKITE',
      studyDuration: '2021-10-01 TO 2024-06-30',
      major: 'SCIENCES SOCIALES',
      educationStatus: 'SENIOR HIGH',
    });
    expect(out.portfolioProfile.educationHistory[1]).toEqual({
      universityName: 'GS HADJA HABY DIAKITE',
      studyDuration: '2017-10-01 TO 2021-06-30',
      major: 'SCIENCES SOCIALES',
      educationStatus: 'JUNIOR HIGH',
    });

    const copyText = formatScanCopyText({
      valuesByKey: Object.fromEntries(
        Object.entries(out.fields).map(([k, f]) => [k, f.value])
      ),
      juniorHighDuration: out.portfolioProfile.educationHistory[1]?.studyDuration,
    });
    expect(copyText).not.toMatch(/^\d+\./m);
    expect(copyText).toBe(
      [
        'O01244913',
        'SYLLA',
        "M'BALIA",
        'GUINEENNE',
        'CONAKRY',
        '2002-11-11',
        '2026-09-23',
        '2031-09-23',
        '+224622960960',
        'sylla13@eduimail.com',
        'CONAKRY, REPUBLIQUE DE GUINEE',
        '',
        'SYLLA IBRAHIMA SORY',
        "N'GOMET CONTE",
        '',
        'GS HADJA HABY DIAKITE',
        'SCIENCES SOCIALES',
        '2021-10-01 to 2024-06-30',
        '2017-10-01 to 2021-06-30',
      ].join('\n')
    );
  });

  it('fills DOCX forms in place like typing in Word: preserves labels/borders/fonts, replaces inline Label:OldValue & multi-value date blanks, toggles checkboxes, replaces embedded photos, and clears stale rows', async () => {
    const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
            xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
            xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
            xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml">
  <w:body>
    <w:p><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">学习期限：自 </w:t></w:r><w:r><w:rPr><w:sz w:val="20"/></w:rPr><w:t>03</w:t></w:r><w:r><w:t xml:space="preserve"> 月 </w:t></w:r><w:r><w:t>2027</w:t></w:r><w:r><w:t xml:space="preserve"> 年 至 </w:t></w:r><w:r><w:t>07</w:t></w:r><w:r><w:t xml:space="preserve"> 月 </w:t></w:r><w:r><w:t>2031</w:t></w:r><w:r><w:t xml:space="preserve"> 年</w:t></w:r></w:p>
    <w:tbl>
      <w:tblPr>
        <w:tblBorders><w:top w:val="single" w:sz="6"/><w:bottom w:val="single" w:sz="6"/></w:tblBorders>
      </w:tblPr>
      <w:tr>
        <w:tc>
          <w:tcPr><w:tcBorders><w:left w:val="single" w:sz="4"/></w:tcBorders></w:tcPr>
          <w:p><w:r><w:rPr><w:rFonts w:ascii="SimSun"/><w:sz w:val="21"/></w:rPr><w:t>姓(Family name)：PAULA</w:t></w:r></w:p>
        </w:tc>
        <w:tc>
          <w:p><w:r><w:t>Nationality:</w:t></w:r></w:p>
          <w:p><w:r><w:t>TANZANIA</w:t></w:r></w:p>
        </w:tc>
        <w:tc>
          <w:p><w:r><w:drawing><wp:inline><wp:extent cx="990600" cy="1270000"/><wp:docPr id="9" name="OldPhoto"/></wp:inline></w:drawing></w:r></w:p>
        </w:tc>
      </w:tr>
      <w:tr>
        <w:tc>
          <w:p><w:r><w:rPr><w:rFonts w:ascii="Times New Roman"/><w:sz w:val="22"/></w:rPr><w:t>Phone</w:t></w:r></w:p>
        </w:tc>
        <w:tc>
          <w:p/>
        </w:tc>
        <w:tc>
          <w:p><w:r><w:t>☐ Male / Female</w:t></w:r></w:p>
        </w:tc>
      </w:tr>
      <w:tr>
        <w:tc>
          <w:p><w:r><w:t>☑ 本科生 / ☐ 硕士研究生</w:t></w:r></w:p>
        </w:tc>
        <w:tc>
          <w:p><w:w14SdtPr/><w:sdt><w:sdtPr><w14:checkbox><w14:checked w14:val="0"/></w14:checkbox></w:sdtPr><w:sdtContent><w:r><w:t>☐</w:t></w:r></w:sdtContent></w:sdt><w:r><w:t> Agree</w:t></w:r></w:p>
        </w:tc>
        <w:tc>
          <w:p><w:r><w:t>OLD EXTRA COMPANY 2019</w:t></w:r></w:p>
        </w:tc>
      </w:tr>
    </w:tbl>
  </w:body>
</w:document>`;

    const zip = new JSZip();
    zip.file('word/document.xml', docXml);
    zip.file(
      '[Content_Types].xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>'
    );
    zip.file(
      'word/_rels/document.xml.rels',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>'
    );
    const docxBuf = await zip.generateAsync({ type: 'nodebuffer' });

    const parsed = await parseDocxFormStructure(docxBuf);

    // Embedded <w:drawing> photo cell must be flagged & auto-mapped to studentPhoto (not adjacent Nationality!)
    const detectedPhotoSlot = parsed.suggestedSlots.find((s) => s.docxLocator === 't:0:r:0:c:2');
    expect(detectedPhotoSlot?.mappedFieldKey).toBe('studentPhoto');
    expect(detectedPhotoSlot?.docxReplaceMode).toBe('photo');
    expect(parsed.plainTextSummary).toContain('(HAS_EMBEDDED_PHOTO)');
    expect(parsed.plainTextSummary).toContain('{p:0="Nationality:"; p:1="TANZANIA"}');

    // Empty Phone cell detected deterministically
    const detectedPhoneSlot = parsed.suggestedSlots.find((s) => s.docxLocator === 't:0:r:1:c:1');
    expect(detectedPhoneSlot?.mappedFieldKey).toBe('phone');

    // Full slot set simulating AI + structural Word in-place editing
    const slots: OfflineFormSlot[] = [
      {
        id: 'study_m1',
        page: 1, xPct: 0, yPct: 0, wPct: 0, hPct: 0,
        docxLocator: 'p:0',
        docxTargetText: '03',
        docxReplaceMode: 'replace_sample',
        detectedLabel: 'Study Start Month',
        mappedFieldKey: 'studyStartMonth',
        confidence: 0.96,
      },
      {
        id: 'study_y1',
        page: 1, xPct: 0, yPct: 0, wPct: 0, hPct: 0,
        docxLocator: 'p:0',
        docxTargetText: '2027',
        docxReplaceMode: 'replace_sample',
        detectedLabel: 'Study Start Year',
        mappedFieldKey: 'studyStartYear',
        confidence: 0.96,
      },
      {
        id: 'study_m2',
        page: 1, xPct: 0, yPct: 0, wPct: 0, hPct: 0,
        docxLocator: 'p:0',
        docxTargetText: '07',
        docxReplaceMode: 'replace_sample',
        detectedLabel: 'Study End Month',
        mappedFieldKey: 'studyEndMonth',
        confidence: 0.96,
      },
      {
        id: 'study_y2',
        page: 1, xPct: 0, yPct: 0, wPct: 0, hPct: 0,
        docxLocator: 'p:0',
        docxTargetText: '2031',
        docxReplaceMode: 'replace_sample',
        detectedLabel: 'Study End Year',
        mappedFieldKey: 'studyEndYear',
        confidence: 0.96,
      },
      {
        id: 'inline_surname',
        page: 1, xPct: 0, yPct: 0, wPct: 0, hPct: 0,
        docxLocator: 't:0:r:0:c:0:p:0',
        docxLabelPrefix: '姓(Family name)：',
        docxTargetText: 'PAULA',
        docxReplaceMode: 'replace_after_label',
        detectedLabel: 'Surname',
        mappedFieldKey: 'surname',
        confidence: 0.98,
      },
      {
        id: 'subp_nat',
        page: 1, xPct: 0, yPct: 0, wPct: 0, hPct: 0,
        docxLocator: 't:0:r:0:c:1:p:1',
        docxTargetText: 'TANZANIA',
        docxReplaceMode: 'replace_sample',
        detectedLabel: 'Nationality',
        mappedFieldKey: 'nationality',
        confidence: 0.98,
      },
      detectedPhotoSlot!,
      detectedPhoneSlot!,
      {
        id: 'gender_chk',
        page: 1, xPct: 0, yPct: 0, wPct: 0, hPct: 0,
        docxLocator: 't:0:r:1:c:2',
        docxReplaceMode: 'checkbox',
        detectedLabel: 'Gender Check',
        mappedFieldKey: 'genderCheckText',
        confidence: 0.95,
      },
      {
        id: 'deg_chk',
        page: 1, xPct: 0, yPct: 0, wPct: 0, hPct: 0,
        docxLocator: 't:0:r:2:c:0',
        docxReplaceMode: 'checkbox',
        detectedLabel: 'Degree Checkbox',
        mappedFieldKey: 'checkboxUncheck',
        confidence: 0.95,
      },
      {
        id: 'agree_chk',
        page: 1, xPct: 0, yPct: 0, wPct: 0, hPct: 0,
        docxLocator: 't:0:r:2:c:1',
        docxReplaceMode: 'checkbox',
        detectedLabel: 'Agree Checkbox',
        mappedFieldKey: 'checkboxCheck',
        confidence: 0.95,
      },
      {
        id: 'stale_row',
        page: 1, xPct: 0, yPct: 0, wPct: 0, hPct: 0,
        docxLocator: 't:0:r:2:c:2',
        docxReplaceMode: 'clear',
        detectedLabel: 'Extra Sample Row',
        mappedFieldKey: 'clearMask',
        confidence: 0.95,
      },
    ];

    const fakeJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);
    const filled = await renderFilledOfflineFormBuffer({
      fileFormat: 'docx',
      fileBuffer: docxBuf,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      slots,
      valuesBySlotId: {
        study_m1: '09',
        study_y1: '2026',
        study_m2: '06',
        study_y2: '2030',
        inline_surname: 'SYLLA',
        subp_nat: 'GUINEA',
        [detectedPhotoSlot!.id]: 'AUTO_PHOTO',
        [detectedPhoneSlot!.id]: '+224622960960',
        gender_chk: 'FEMALE',
        deg_chk: '',
        agree_chk: 'CHECKED',
        stale_row: '',
      },
      studentPhotoBuffer: fakeJpeg,
    });

    const outZip = await JSZip.loadAsync(filled.buffer);
    const outDocXml = await outZip.file('word/document.xml')!.async('string');

    // Table and cell borders preserved verbatim
    expect(outDocXml).toContain('<w:tblBorders>');
    expect(outDocXml).toContain('<w:tcBorders>');

    // Multi-value date blanks replaced in place inside p:0 without losing Chinese characters
    expect(outDocXml).toContain('09');
    expect(outDocXml).toContain('2026');
    expect(outDocXml).toContain('06');
    expect(outDocXml).toContain('2030');
    expect(outDocXml).not.toContain('2027');
    expect(outDocXml).not.toContain('2031');

    // Inline Label:OldValue keeps exact prefix "姓(Family name)：" and replaces only PAULA -> SYLLA
    const outPlainText = (outDocXml.match(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g) || [])
      .map((t) => t.replace(/<[^>]+>/g, ''))
      .join('');
    expect(outPlainText).toContain('姓(Family name)：SYLLA');
    expect(outDocXml).not.toContain('PAULA');

    // Sub-paragraph :p:1 keeps :p:0 ("Nationality:") untouched and replaces TANZANIA -> GUINEA
    expect(outDocXml).toContain('Nationality:');
    expect(outDocXml).toContain('GUINEA');
    expect(outDocXml).not.toContain('TANZANIA');

    // Empty Phone cell inherits row font ("Times New Roman") when typed
    expect(outDocXml).toContain('+224622960960');
    expect(outDocXml).toContain('w:ascii="Times New Roman"');

    // Old embedded drawing removed, new student photo keeps original 990600x1270000 extent!
    expect(outDocXml).not.toContain('name="OldPhoto"');
    expect(outDocXml).toContain('cx="990600" cy="1270000"');
    expect(outZip.file('word/media/crm_student_photo.jpg')).toBeTruthy();

    // Checkboxes toggled cleanly
    expect(outDocXml).toContain('☑ Female');
    expect(outDocXml).toContain('☐ 本科生 / ☐ 硕士研究生');
    expect(outDocXml).toContain('<w14:checked w14:val="1"/>');
    expect(outDocXml).toContain('☑');

    // Unused sample row cleared
    expect(outDocXml).not.toContain('OLD EXTRA COMPANY 2019');
  });

  it('auto-upgrades and fills Youjiang & Shijiazhuang real DOCX templates with clean In-Front-of-Text photo, centered underlined blanks, and zero false footers/checkboxes', async () => {
    const ymunPath = '.crm-storage/offline-forms/1796101659926-d0ecaa40-bcbd-4c05-b3fc-f3cc3a23a485.docx';
    const sjzmcPath = '.crm-storage/offline-forms/1796112167142-b62290a7-2b06-4f9e-ba70-370d6e704bb6.docx';
    if (!fs.existsSync(ymunPath) || !fs.existsSync(sjzmcPath)) return;

    const studentCtx = {
      ...createEmptyStudentFillContext('Youjiang Medical University'),
      fullName: 'MSHANA GODWIN ONAI',
      surname: 'MSHANA',
      givenName: 'GODWIN ONAI',
      passportNumber: 'TAE753342',
      passportIssueDate: '2024-06-25',
      passportExpiryDate: '2034-06-25',
      nationality: 'TANZANIA',
      placeOfBirth: 'KINONDONI',
      dateOfBirth: '2007-01-05',
      phone: '+255754897077',
      email: 'onai42@eduimail.com',
      address: 'DAR ES SALAAM, TANZANIA',
      targetMajor: 'CLINICAL MEDICINE',
      profileExt: {
        ...createEmptyStudentFillContext().profileExt,
        gender: 'MALE',
        religion: 'CHRISTIAN',
        maritalStatus: 'SINGLE',
        country: 'TANZANIA',
        addressCountry: 'TANZANIA',
        addressProvince: 'DAR ES SALAAM',
        addressCity: 'DAR ES SALAAM',
        addressZip: '14111',
        educationHistory: [
          {
            universityName: 'KINONDONI HIGH SCHOOL',
            studyDuration: '2022-09 to 2025-06',
            major: 'SCIENCE',
            educationStatus: 'HIGH SCHOOL',
            diplomaReceived: 'HIGH SCHOOL DIPLOMA',
          },
        ],
        familyMembers: [
          {
            relation: 'FATHER',
            name: 'ONAI EVEREST MSHANA',
            occupation: 'FARMER',
            organization: 'SELF EMPLOYED',
            dateOfBirth: '1970-04-12',
            idOrPassportNumber: 'ID9901',
            phone: '+255754897077',
            email: 'onai42@eduimail.com',
            address: 'DAR ES SALAAM, TANZANIA',
          },
          {
            relation: 'MOTHER',
            name: 'GRACE MSHANA',
            occupation: 'TEACHER',
            organization: 'LOCAL SCHOOL',
            dateOfBirth: '1975-05-10',
            idOrPassportNumber: 'ID9902',
            phone: '+255754897077',
            email: 'onai42@eduimail.com',
            address: 'DAR ES SALAAM, TANZANIA',
          },
        ],
      },
    };

    // Valid minimal 1x2 PNG portrait image buffer
    const portraitPng = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
      0x00, 0x00, 0x00, 0x64, 0x00, 0x00, 0x00, 0x82,
      0x08, 0x06, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    ]);

    // 1. Youjiang Medical University
    const ymunBuf = fs.readFileSync(ymunPath);
    const ymunParsed = await parseDocxFormStructure(ymunBuf);
    expect(ymunParsed.suggestedSlots.length).toBeGreaterThanOrEqual(25);
    expect(ymunParsed.suggestedSlots.some((s) => s.mappedFieldKey === 'studentPhoto')).toBe(true);
    expect(ymunParsed.suggestedSlots.some((s) => s.mappedFieldKey === 'dobYear')).toBe(true);
    expect(ymunParsed.suggestedSlots.some((s) => s.mappedFieldKey === 'dobMonth')).toBe(true);
    expect(ymunParsed.suggestedSlots.some((s) => s.mappedFieldKey === 'dobDay')).toBe(true);
    expect(ymunParsed.suggestedSlots.some((s) => s.mappedFieldKey.startsWith('checkbox'))).toBe(false);
    expect(
      ymunParsed.suggestedSlots.some((s) => /admissions@|百色市|contact\s*information/i.test(`${s.detectedLabel} ${s.docxLabelPrefix}`))
    ).toBe(false);

    const ymunValues = await resolveOfflineFormValuesForStudent(ymunParsed.suggestedSlots, studentCtx);
    const ymunFilled = await renderFilledOfflineFormBuffer({
      fileFormat: 'docx',
      fileBuffer: ymunBuf,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      slots: ymunParsed.suggestedSlots,
      valuesBySlotId: ymunValues,
      studentPhotoBuffer: portraitPng,
    });
    const ymunOutXml = await (await JSZip.loadAsync(ymunFilled.buffer)).file('word/document.xml')!.async('string');
    expect(ymunOutXml).toContain('MSHANA');
    expect(ymunOutXml).toContain('GODWIN ONAI');
    expect(ymunOutXml).toContain('TAE753342');
    expect(ymunOutXml).toContain('CHRISTIAN');
    expect(ymunOutXml).not.toContain('ISLAM');
    expect(ymunOutXml).toContain('2007');
    expect(ymunOutXml).toContain('01');
    expect(ymunOutXml).toContain('05');
    expect(ymunOutXml).toContain('ONAI EVEREST MSHANA');
    expect(ymunOutXml).toContain('MALISHAEDU');
    expect(ymunOutXml).toContain('<wp:wrapNone/>');
    expect(ymunOutXml).toContain('behindDoc="0"');
    expect(ymunOutXml).toContain('admissions@ymun.edu.cn');

    // 2. Shijiazhuang Medical College
    const sjzmcBuf = fs.readFileSync(sjzmcPath);
    const sjzmcParsed = await parseDocxFormStructure(sjzmcBuf);
    const keys = sjzmcParsed.suggestedSlots.map((s) => s.mappedFieldKey);
    expect(keys).toContain('seniorHighStatus');
    expect(keys).toContain('studyStartMmYyyy');
    expect(keys).toContain('studyEndMmYyyy');
    expect(keys).toContain('sponsorRelation');
    expect(keys.some((k) => k.startsWith('checkbox'))).toBe(false);
    expect(sjzmcParsed.suggestedSlots.some((s) => s.docxLocator === 'p:10')).toBe(false);
    expect(sjzmcParsed.suggestedSlots.some((s) => s.docxLocator === 'p:19')).toBe(false);
  });

  it('enforces all 6 Xingtai DOCX permanent autofill rules (split DOB & Valid Until, Father Emergency Contact, Degree & Mailing Address, In-Front-of-Text Photo without vMerge text leak, untouched checkboxes)', async () => {
    const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:body>
    <w:tbl>
      <w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4"/></w:tblBorders></w:tblPr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>姓名</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:rPr><w:rFonts w:ascii="Times New Roman"/></w:rPr><w:t>姓(Family name)：PAULA</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:vMerge w:val="restart"/></w:tcPr><w:p/></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Name</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>名(Given name)：DOE</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:vMerge/></w:tcPr><w:p/></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>性别(Sex)：FEMALE</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>母语(Native Language)：</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:vMerge/></w:tcPr><w:p/></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>出生日期 Date of Birth:</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t xml:space="preserve">      月      日      年</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>国籍(Country)：TANZANIA</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>护照号码(Passport No.)：OLD999</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t xml:space="preserve">有效期至 Valid Until：      月      日      年</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>宗教(religion)：</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>邮寄地址 (Mailing Address, if different from permanent address)：</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>最后学历(Highest Academic Degree Obtained)：</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>教派(sect)：</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:tcPr><w:vMerge w:val="restart"/></w:tcPr><w:p><w:r><w:t>紧急联系人 Emergency Contact</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>姓名(Name)：MALISHAEDU</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>关系 (Relationship) ：AGENT</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:tcPr><w:vMerge/></w:tcPr><w:p/></w:tc>
        <w:tc><w:p><w:r><w:t>电话(Tel)：</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Email/Wechat：</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>☐HSK1 and Scores: ______</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>☐HSK2 and Scores: ______</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>☐No HSK</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
  </w:body>
</w:document>`;

    const zip = new JSZip();
    zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>`);
    zip.file('word/document.xml', docXml);
    zip.file('word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`);
    const buf = await zip.generateAsync({ type: 'nodebuffer' });

    const parsed = await parseDocxFormStructure(buf);
    const slotMap = new Map(parsed.suggestedSlots.map((s) => [`${s.docxLocator}|${s.mappedFieldKey}`, s]));

    // Rule #1: Split dates for BOTH DOB and Valid Until
    expect(parsed.suggestedSlots.some((s) => s.docxLocator === 't:0:r:3:c:1' && s.mappedFieldKey === 'dobMonth')).toBe(true);
    expect(parsed.suggestedSlots.some((s) => s.docxLocator === 't:0:r:3:c:1' && s.mappedFieldKey === 'dobDay')).toBe(true);
    expect(parsed.suggestedSlots.some((s) => s.docxLocator === 't:0:r:3:c:1' && s.mappedFieldKey === 'dobYear')).toBe(true);
    expect(parsed.suggestedSlots.some((s) => s.docxLocator === 't:0:r:4:c:1' && s.mappedFieldKey === 'passportExpiryMonth')).toBe(true);
    expect(parsed.suggestedSlots.some((s) => s.docxLocator === 't:0:r:4:c:1' && s.mappedFieldKey === 'passportExpiryDay')).toBe(true);
    expect(parsed.suggestedSlots.some((s) => s.docxLocator === 't:0:r:4:c:1' && s.mappedFieldKey === 'passportExpiryYear')).toBe(true);

    // Rule #2: Emergency contact rows map to Father (never referee*)
    expect(slotMap.has('t:0:r:6:c:1|fatherName')).toBe(true);
    expect(slotMap.has('t:0:r:6:c:2|sponsorRelation')).toBe(true);
    expect(slotMap.has('t:0:r:7:c:1|fatherPhone')).toBe(true);
    expect(slotMap.has('t:0:r:7:c:2|fatherEmail')).toBe(true);

    // Rule #3: Degree, Mailing Address, Native Language mapped; Sect excluded
    expect(slotMap.has('t:0:r:5:c:0|address')).toBe(true);
    expect(slotMap.has('t:0:r:5:c:1|seniorHighStatus')).toBe(true);
    expect(slotMap.has('t:0:r:2:c:1|nativeLanguage')).toBe(true);
    expect(parsed.suggestedSlots.some((s) => s.docxLocator === 't:0:r:5:c:2')).toBe(false);

    // Rule #4: Top-right photo cell on r:0:c:2, continuation cells r:1:c:2 & r:2:c:2 ignored
    expect(slotMap.has('t:0:r:0:c:2|studentPhoto')).toBe(true);
    expect(parsed.suggestedSlots.some((s) => s.docxLocator === 't:0:r:1:c:2')).toBe(false);
    expect(parsed.suggestedSlots.some((s) => s.docxLocator === 't:0:r:2:c:2')).toBe(false);

    // Rule #5: Checkboxes untouched
    expect(parsed.suggestedSlots.some((s) => s.mappedFieldKey.startsWith('checkbox'))).toBe(false);
    expect(parsed.suggestedSlots.some((s) => /HSK/i.test(s.detectedLabel))).toBe(false);

    const ctx = {
      ...createEmptyStudentFillContext('Xingtai University'),
      fullName: 'MSHANA GODWIN ONAI',
      surname: 'MSHANA',
      givenName: 'GODWIN ONAI',
      passportNumber: 'TAE753342',
      passportExpiryDate: '2034-06-25',
      nationality: 'TANZANIA',
      dateOfBirth: '2007-01-05',
      phone: '+255754897077',
      email: 'onai42@eduimail.com',
      address: 'DAR ES SALAAM, TANZANIA',
      profileExt: {
        ...createEmptyStudentFillContext().profileExt,
        gender: 'MALE',
        religion: 'CHRISTIAN',
        country: 'TANZANIA',
        educationHistory: [
          {
            universityName: 'KINONDONI HIGH SCHOOL',
            studyDuration: '2022-09 to 2025-06',
            major: 'SCIENCE',
            educationStatus: 'GRADUATED',
          },
        ],
        familyMembers: [
          {
            relation: 'FATHER',
            name: 'ONAI EVEREST MSHANA',
            occupation: 'FARMER',
            organization: 'SELF',
            dateOfBirth: '',
            idOrPassportNumber: '',
            phone: '+255754897077',
            email: 'onai42@eduimail.com',
            address: 'DAR ES SALAAM, TANZANIA',
          },
        ],
      },
    };

    const portraitJpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);
    const values = await resolveOfflineFormValuesForStudent(parsed.suggestedSlots, ctx);
    const out = await renderFilledOfflineFormBuffer({
      fileFormat: 'docx',
      fileBuffer: buf,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      slots: parsed.suggestedSlots,
      valuesBySlotId: values,
      studentPhotoBuffer: portraitJpg,
    });

    const outXml = await (await JSZip.loadAsync(out.buffer)).file('word/document.xml')!.async('string');

    // Verify Rule 1 output (split month, day, year — never YYYY-MM-DD)
    const plainOutText = (outXml.match(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g) || [])
      .map((t) => t.replace(/<[^>]+>/g, ''))
      .join('');
    expect(outXml).not.toContain('2007-01-05');
    expect(outXml).not.toContain('2034-06-25');
    expect(plainOutText).toMatch(/01[\s\u00A0]*月[\s\u00A0]*05[\s\u00A0]*日[\s\u00A0]*2007[\s\u00A0]*年/);
    expect(plainOutText).toMatch(/06[\s\u00A0]*月[\s\u00A0]*25[\s\u00A0]*日[\s\u00A0]*2034[\s\u00A0]*年/);

    // Verify Rule 2 output
    expect(outXml).toContain('ONAI EVEREST MSHANA');
    expect(outXml).toContain('FATHER');
    expect(outXml).not.toContain('MALISHAEDU');
    expect(outXml).not.toContain('AGENT');
    expect(outXml).toContain('+255754897077');
    expect(outXml).toContain('onai42@eduimail.com');

    // Verify Rule 3 output
    expect(outXml).toContain('HIGH SCHOOL');
    expect(outXml).toContain('DAR ES SALAAM, TANZANIA');
    expect(outXml).toContain('SWAHILI');

    // Verify Rule 4 output (floating In Front of Text photo box & empty vMerge cells)
    expect(outXml).toContain('<wp:anchor');
    expect(outXml).toContain('behindDoc="0"');
    expect(outXml).toContain('<wp:wrapNone/>');

    // Verify Rule 5 output (checkboxes untouched)
    expect(outXml).toContain('☐HSK1');
    expect(outXml).toContain('☐HSK2');
    expect(outXml).not.toContain('☑');
  });

  it('automatically applies saved permanent rules to newly uploaded slots (untouched checkboxes, skip sect/static footers)', () => {
    const rawSlots = [
      { id: '1', page: 1, xPct: 0, yPct: 0, wPct: 0, hPct: 0, detectedLabel: 'Surname', mappedFieldKey: 'surname' },
      { id: '2', page: 1, xPct: 0, yPct: 0, wPct: 0, hPct: 0, detectedLabel: '☐ Male / Female', mappedFieldKey: 'genderCheckText' },
      { id: '3', page: 1, xPct: 0, yPct: 0, wPct: 0, hPct: 0, detectedLabel: 'Checkbox Bachelor', mappedFieldKey: 'checkboxBachelor' },
      { id: '4', page: 1, xPct: 0, yPct: 0, wPct: 0, hPct: 0, detectedLabel: '教派(sect):', mappedFieldKey: 'custom' },
      { id: '5', page: 1, xPct: 0, yPct: 0, wPct: 0, hPct: 0, detectedLabel: 'Email: admissions@ymun.edu.cn', mappedFieldKey: 'email' },
      { id: '6', page: 1, xPct: 0, yPct: 0, wPct: 0, hPct: 0, detectedLabel: 'Emergency Contact Name', mappedFieldKey: 'fatherName' },
    ];

    const filteredDefault = applyPermanentOfflineFormRulesToSlots(rawSlots);
    expect(filteredDefault.map((s) => s.id)).toEqual(['1', '6']);

    const filteredWithCheckboxPrompt = applyPermanentOfflineFormRulesToSlots(
      rawSlots,
      'Please tick Gender checkbox'
    );
    expect(filteredWithCheckboxPrompt.map((s) => s.id)).toEqual(['1', '2', '3', '6']);
  });

  it('prevents split-date misplacement on 出生日期, enforces underlined date parts, keeps co-located Passport No., strips old txbxChoice/Fallback photos, formats (YYYY/MM/DD), and eliminates duplicate inline samples & surrounding underscores', async () => {
    const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
            xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
            xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
            xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"
            xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
            xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"
            xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"
            xmlns:v="urn:schemas-microsoft-com:vml">
  <w:body>
    <w:p>
      <w:r>
        <mc:AlternateContent>
          <mc:Choice Requires="wps">
            <w:drawing>
              <wp:anchor behindDoc="0">
                <wp:extent cx="990600" cy="1270000"/>
                <a:graphic><a:graphicData><wps:wsp><wps:spPr><a:ln><a:solidFill><a:srgbClr val="000000"/></a:solidFill></a:ln></wps:spPr><wps:txbx><w:txbxContent><w:p><w:r><w:drawing><wp:inline><wp:docPr id="1" name="Picture 1"/><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="rId12"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r><w:r><w:t>Photo</w:t></w:r></w:p></w:txbxContent></wps:txbx></wps:wsp></a:graphicData></a:graphic>
              </wp:anchor>
            </w:drawing>
          </mc:Choice>
          <mc:Fallback>
            <w:pict>
              <v:rect style="width:90pt;height:120pt">
                <v:textbox><w:txbxContent><w:p><w:r><w:pict><v:shape><v:imagedata r:id="rId12"/></v:shape></w:pict></w:r></w:p></w:txbxContent></v:textbox>
              </v:rect>
            </w:pict>
          </mc:Fallback>
        </mc:AlternateContent>
      </w:r>
    </w:p>
    <w:p>
      <w:r><w:t xml:space="preserve">出生日期：</w:t></w:r>
      <w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t xml:space="preserve"> </w:t></w:r>
      <w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t xml:space="preserve">   </w:t></w:r>
      <w:r><w:t xml:space="preserve"> 月 </w:t></w:r>
      <w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t xml:space="preserve"> </w:t></w:r>
      <w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t xml:space="preserve">  </w:t></w:r>
      <w:r><w:t xml:space="preserve"> 日 </w:t></w:r>
      <w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t xml:space="preserve">    </w:t></w:r>
      <w:r><w:t xml:space="preserve"> 年</w:t></w:r>
    </w:p>
    <w:p>
      <w:r><w:t xml:space="preserve">护照号码(Passport No.)：                    有效期至：</w:t></w:r>
      <w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t xml:space="preserve">   </w:t></w:r>
      <w:r><w:t xml:space="preserve"> 月 </w:t></w:r>
      <w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t xml:space="preserve">   </w:t></w:r>
      <w:r><w:t xml:space="preserve"> 日 </w:t></w:r>
      <w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t xml:space="preserve">     </w:t></w:r>
      <w:r><w:t xml:space="preserve"> 年</w:t></w:r>
    </w:p>
    <w:p>
      <w:r><w:t xml:space="preserve">出生日期 Date of Birth(YYYY/MM/DD):__</w:t></w:r>
      <w:r><w:rPr><w:highlight w:val="yellow"/></w:rPr><w:t>2001-02-03</w:t></w:r>
      <w:r><w:t>____</w:t></w:r>
    </w:p>
    <w:p>
      <w:r><w:t xml:space="preserve">职业/Occupation:____STUDENT________</w:t></w:r>
    </w:p>
  </w:body>
</w:document>`;

    const zip = new JSZip();
    zip.file(
      '[Content_Types].xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-officedocument.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>'
    );
    zip.file('word/document.xml', docXml);
    zip.file(
      'word/_rels/document.xml.rels',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId12" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/></Relationships>'
    );
    const docxBuf = await zip.generateAsync({ type: 'nodebuffer' });

    const parsed = await parseDocxFormStructure(docxBuf);
    const slotKeys = parsed.suggestedSlots.map((s) => s.mappedFieldKey);
    expect(slotKeys).toContain('studentPhoto');
    expect(slotKeys).toContain('dobMonth');
    expect(slotKeys).toContain('dobDay');
    expect(slotKeys).toContain('dobYear');
    expect(slotKeys).toContain('passportNumber');
    expect(slotKeys).toContain('passportExpiryMonth');
    expect(slotKeys).toContain('passportExpiryDay');
    expect(slotKeys).toContain('passportExpiryYear');
    expect(slotKeys).toContain('dateOfBirth');
    expect(slotKeys).toContain('currentOccupation');

    const ctx = {
      ...createEmptyStudentFillContext('Xingtai University'),
      passportNumber: 'P06487307',
      passportExpiryDate: '2029-01-29',
      dateOfBirth: '2003-10-24',
      profileExt: {
        ...createEmptyStudentFillContext().profileExt,
        currentOccupation: 'STUDENT',
      },
    };
    const values = await resolveOfflineFormValuesForStudent(parsed.suggestedSlots, ctx);
    const portraitPng = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
      0x00, 0x00, 0x00, 0x64, 0x00, 0x00, 0x00, 0x82,
      0x08, 0x06, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    ]);

    const filled = await renderFilledOfflineFormBuffer({
      fileFormat: 'docx',
      fileBuffer: docxBuf,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      slots: parsed.suggestedSlots,
      valuesBySlotId: values,
      studentPhotoBuffer: portraitPng,
    });

    const outZip = await JSZip.loadAsync(filled.buffer);
    const outXml = await outZip.file('word/document.xml')!.async('string');
    const outRelsXml = await outZip.file('word/_rels/document.xml.rels')!.async('string');
    // Match top-level paragraphs safely by splitting outside txbxContent
    const bodyInner = outXml.match(/<w:body>([\s\S]*)<\/w:body>/)?.[1] || outXml;
    const bodyMasked = bodyInner.replace(/<w:txbxContent\b[\s\S]*?<\/w:txbxContent>/g, '<w:txbxContent/>');
    const parasMasked = bodyMasked.match(/<w:p\b[\s\S]*?<\/w:p>/g) || [];
    const plain = (xml: string) => (xml.match(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g) || []).map((t) => t.replace(/<[^>]+>/g, '')).join('');

    // 1. Photo box stripped old rId12 / Picture 1 from both Choice and Fallback and kept only new photo
    expect(outXml).not.toContain('rId12');
    expect(outXml).not.toContain('Picture 1');
    expect(outXml).toContain('name="StudentPhoto"');
    expect(outRelsXml).toContain('crm_student_photo');

    // 2. 出生日期 stays intact (never "出生 24 日期") and all 3 date runs carry <w:u w:val="single"/>
    expect(plain(parasMasked[1])).not.toContain('出生 24 日期');
    expect(plain(parasMasked[1])).toMatch(/^出生日期：[\s\u00A0]*10[\s\u00A0]*月[\s\u00A0]*24[\s\u00A0]*日[\s\u00A0]*2003[\s\u00A0]*年/);
    expect(parasMasked[1]).toMatch(/<w:u w:val="single"\/>[\s\S]*?<w:t[^>]*>[\s\u00A0]*10[\s\u00A0]*<\/w:t>/);
    expect(parasMasked[1]).toMatch(/<w:u w:val="single"\/>[\s\S]*?<w:t[^>]*>[\s\u00A0]*24[\s\u00A0]*<\/w:t>/);
    expect(parasMasked[1]).toMatch(/<w:u w:val="single"\/>[\s\S]*?<w:t[^>]*>[\s\u00A0]*2003[\s\u00A0]*<\/w:t>/);

    // 3. Co-located Passport No. + Valid Until both filled with underlined date parts
    expect(plain(parasMasked[2])).toContain('P06487307');
    expect(plain(parasMasked[2])).toMatch(/有效期至：[\s\u00A0]*01[\s\u00A0]*月[\s\u00A0]*29[\s\u00A0]*日[\s\u00A0]*2029[\s\u00A0]*年/);
    expect(parasMasked[2]).toMatch(/<w:u w:val="single"\/>[\s\S]*?<w:t[^>]*>[\s\u00A0]*01[\s\u00A0]*<\/w:t>/);
    expect(parasMasked[2]).toMatch(/<w:u w:val="single"\/>[\s\S]*?<w:t[^>]*>[\s\u00A0]*29[\s\u00A0]*<\/w:t>/);
    expect(parasMasked[2]).toMatch(/<w:u w:val="single"\/>[\s\S]*?<w:t[^>]*>[\s\u00A0]*2029[\s\u00A0]*<\/w:t>/);

    // 4. Date of Birth(YYYY/MM/DD) uses slash format, <w:u w:val="single"/>, and zero '_' underscores
    expect(plain(parasMasked[3])).toContain('2003/10/24');
    expect(plain(parasMasked[3])).not.toContain('2003-10-24');
    expect(plain(parasMasked[3])).not.toContain('_');
    expect(parasMasked[3]).toContain('<w:u w:val="single"/>');

    // 5. Occupation appears once ("STUDENT", never "STUDENT STUDENT"), underlined, and zero '_' underscores
    expect(plain(parasMasked[4])).toContain('STUDENT');
    expect(plain(parasMasked[4])).not.toContain('STUDENT STUDENT');
    expect(plain(parasMasked[4])).not.toContain('_');
    expect(parasMasked[4]).toContain('<w:u w:val="single"/>');
  });

  it('verifies all 6 fixes end-to-end on real stored Xingtai and Shijiazhuang DOCX templates when present', async () => {
    const xingtaiPath = '.crm-storage/offline-forms/1796114451346-7e0516f1-2ea5-4a60-88fb-035dcbb185b5.docx';
    const sjzmcPath = '.crm-storage/offline-forms/1796115379230-16a5b864-07c7-4497-96ae-b144dc8004bc.docx';
    if (!fs.existsSync(xingtaiPath) || !fs.existsSync(sjzmcPath)) return;

    const studentCtx = {
      ...createEmptyStudentFillContext('Xingtai University'),
      fullName: 'KHAWAR MARYAM',
      surname: 'KHAWAR',
      givenName: 'MARYAM',
      passportNumber: 'P06487307',
      passportIssueDate: '2024-01-29',
      passportExpiryDate: '2029-01-29',
      nationality: 'AFGHAN',
      placeOfBirth: 'KUNDUZ',
      dateOfBirth: '2003-10-24',
      phone: '+93795880097',
      email: 'khawar07@eduimail.com',
      address: 'KUNDUZ, KABUL, AFGHANISTAN',
      targetMajor: 'Chinese Language 1y',
      profileExt: {
        ...createEmptyStudentFillContext().profileExt,
        gender: 'FEMALE',
        religion: 'ISLAM',
        maritalStatus: 'SINGLE',
        country: 'AFGHANISTAN',
        currentOccupation: 'STUDENT',
        educationHistory: [
          {
            universityName: 'KHAN E NOOR NO 3 PRIVATE HIGH SCHOOL',
            studyDuration: '2023-09 to 2026-06',
            major: 'SCIENCE',
            educationStatus: 'SENIOR HIGH',
            diplomaReceived: 'SENIOR HIGH SCHOOL',
          },
        ],
        familyMembers: [
          {
            relation: 'FATHER',
            name: 'HAJI GUL RAHIM',
            occupation: 'FARMER',
            organization: 'SELF',
            dateOfBirth: '1972-01-01',
            idOrPassportNumber: 'N111',
            phone: '+93795880097',
            email: 'khawar07@eduimail.com',
            address: 'KUNDUZ, KABUL, AFGHANISTAN',
          },
        ],
      },
    };
    const portraitPng = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
      0x00, 0x00, 0x00, 0x64, 0x00, 0x00, 0x00, 0x82,
      0x08, 0x06, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    ]);
    const plain = (xml: string) => (xml.match(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g) || []).map((t) => t.replace(/<[^>]+>/g, '')).join('');

    // 1. Real Xingtai DOCX
    const xingtaiBuf = fs.readFileSync(xingtaiPath);
    const xingtaiParsed = await parseDocxFormStructure(xingtaiBuf);
    const xingtaiValues = await resolveOfflineFormValuesForStudent(xingtaiParsed.suggestedSlots, studentCtx);
    const xingtaiFilled = await renderFilledOfflineFormBuffer({
      fileFormat: 'docx',
      fileBuffer: xingtaiBuf,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      slots: xingtaiParsed.suggestedSlots,
      valuesBySlotId: xingtaiValues,
      studentPhotoBuffer: portraitPng,
    });
    const xingtaiXml = await (await JSZip.loadAsync(xingtaiFilled.buffer)).file('word/document.xml')!.async('string');
    const dobCellMatch = xingtaiXml.match(/<w:tc\b[\s\S]*?出生[\s\S]*?<\/w:tc>/);
    expect(dobCellMatch?.[0]).toBeTruthy();
    expect(plain(dobCellMatch![0])).not.toContain('出生 24 日期');
    expect(plain(dobCellMatch![0])).toMatch(/10[\s\u00A0]*月[\s\u00A0]*24[\s\u00A0]*日[\s\u00A0]*2003[\s\u00A0]*年/);
    expect(dobCellMatch![0]).toContain('<w:u w:val="single"/>');

    const passportCellMatch = xingtaiXml.match(/<w:tc\b[\s\S]*?Passport No[\s\S]*?<\/w:tc>/);
    expect(passportCellMatch?.[0]).toBeTruthy();
    expect(plain(passportCellMatch![0])).toContain('P06487307');
    expect(plain(passportCellMatch![0])).toMatch(/01[\s\u00A0]*月[\s\u00A0]*29[\s\u00A0]*日[\s\u00A0]*2029[\s\u00A0]*年/);
    expect(passportCellMatch![0]).toContain('<w:u w:val="single"/>');

    // 2. Real SJZMC DOCX
    const sjzmcBuf = fs.readFileSync(sjzmcPath);
    const sjzmcParsed = await parseDocxFormStructure(sjzmcBuf);
    const sjzmcValues = await resolveOfflineFormValuesForStudent(sjzmcParsed.suggestedSlots, studentCtx);
    const sjzmcFilled = await renderFilledOfflineFormBuffer({
      fileFormat: 'docx',
      fileBuffer: sjzmcBuf,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      slots: sjzmcParsed.suggestedSlots,
      valuesBySlotId: sjzmcValues,
      studentPhotoBuffer: portraitPng,
    });
    const sjzmcOutZip = await JSZip.loadAsync(sjzmcFilled.buffer);
    const sjzmcXml = await sjzmcOutZip.file('word/document.xml')!.async('string');
    const sjzmcRels = await sjzmcOutZip.file('word/_rels/document.xml.rels')!.async('string');
    expect(sjzmcXml).not.toContain('rId12');
    expect(sjzmcXml).not.toContain('Picture 1');
    expect(sjzmcXml).toContain('name="StudentPhoto"');
    expect(sjzmcRels).toContain('crm_student_photo');

    const sjzmcFullPlain = plain(sjzmcXml);
    expect(sjzmcFullPlain).toContain('2003/10/24');
    expect(sjzmcFullPlain).not.toContain('2003-10-24');
    expect(sjzmcFullPlain).not.toContain('STUDENT STUDENT');
  });

  it('splits & formats portfolio dates into separate Year/Month/Day parts and unifies Father into Sponsor/Financial/Emergency profile', () => {
    expect(parseIsoDateParts('2003-10-24')).toEqual({ year: '2003', month: '10', day: '24' });
    expect(parseIsoDateParts('24/10/2003')).toEqual({ year: '2003', month: '10', day: '24' });
    expect(parseIsoDateParts('2003/5/9')).toEqual({ year: '2003', month: '05', day: '09' });
    expect(formatIsoDateFromParts('2003', '5', '9', true)).toBe('2003-05-09');
    expect(formatIsoDateFromParts('', '', '', true)).toBe('');

    const dur = parseStudyDurationParts('2023-09-01 TO 2026-06-30');
    expect(dur).toEqual({ start: '2023-09-01', end: '2026-06-30' });
    expect(formatStudyDurationFromParts(dur.start, dur.end)).toBe('2023-09-01 TO 2026-06-30');

    const unified = buildUnifiedFatherSponsorProfile(
      {
        relation: 'FATHER',
        name: 'HAJI GUL RAHIM',
        occupation: 'BUSINESSMAN',
        organization: 'RAHIM TRADERS',
        phone: '+93795880097',
        email: '',
        address: '',
      },
      {
        phone: '+93000000',
        email: 'khawar07@eduimail.com',
        address: 'KUNDUZ, AFGHANISTAN',
      }
    );
    expect(unified).toEqual({
      supporterName: 'HAJI GUL RAHIM',
      relation: 'FATHER',
      occupation: 'BUSINESSMAN',
      workUnit: 'RAHIM TRADERS',
      phone: '+93795880097',
      email: 'khawar07@eduimail.com',
      address: 'KUNDUZ, AFGHANISTAN',
    });
  });

  it('always strips previous student photo from bordered AlternateContent textbox (with new photo and when new photo is null)', async () => {
    const zip = new JSZip();
    zip.file(
      '[Content_Types].xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
        <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
        <Default Extension="xml" ContentType="application/xml"/>
        <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
      </Types>`
    );
    zip.file(
      'word/_rels/document.xml.rels',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
        <Relationship Id="rId10" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/logo.png"/>
        <Relationship Id="rId12" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/old_student.png"/>
      </Relationships>`
    );
    zip.file('word/media/logo.png', Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    zip.file('word/media/old_student.png', Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    zip.file(
      'word/document.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
        xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
        xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
        xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
        xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"
        xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"
        xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"
        xmlns:v="urn:schemas-microsoft-com:vml">
        <w:body>
          <w:p>
            <w:r>
              <w:drawing>
                <wp:inline><wp:extent cx="1600200" cy="1501775"/><wp:docPr id="2" name="Logo" descr="校徽"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:blipFill><a:blip r:embed="rId10"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline>
              </w:drawing>
            </w:r>
          </w:p>
          <w:p>
            <w:r>
              <mc:AlternateContent>
                <mc:Choice Requires="wps">
                  <w:drawing>
                    <wp:anchor behindDoc="0" layoutInCell="1" allowOverlap="1">
                      <wp:positionH relativeFrom="column"><wp:posOffset>4819650</wp:posOffset></wp:positionH>
                      <wp:positionV relativeFrom="paragraph"><wp:posOffset>142240</wp:posOffset></wp:positionV>
                      <wp:extent cx="1123950" cy="1466215"/>
                      <wp:docPr id="1" name="文本框 3"/>
                      <a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape">
                        <wps:wsp><wps:cNvSpPr txBox="1"/><wps:spPr><a:ln w="9525"><a:solidFill><a:srgbClr val="000000"/></a:solidFill></a:ln></wps:spPr>
                          <wps:txbx><w:txbxContent><w:p><w:r><w:drawing><wp:inline><wp:docPr id="5" name="Picture 1"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:blipFill><a:blip r:embed="rId12"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p></w:txbxContent></wps:txbx>
                        </wps:wsp>
                      </a:graphicData></a:graphic>
                    </wp:anchor>
                  </w:drawing>
                </mc:Choice>
                <mc:Fallback>
                  <w:pict>
                    <v:shape id="文本框 3" style="width:88.5pt;height:115.45pt;">
                      <v:imagedata/>
                      <v:textbox><w:txbxContent><w:p><w:r><w:drawing><wp:inline><wp:docPr id="6" name="Picture 1"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:blipFill><a:blip r:embed="rId12"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p></w:txbxContent></v:textbox>
                    </v:shape>
                  </w:pict>
                </mc:Fallback>
              </mc:AlternateContent>
            </w:r>
          </w:p>
        </w:body>
      </w:document>`
    );

    const tplBuf = await zip.generateAsync({ type: 'nodebuffer' });
    const slots: OfflineFormSlot[] = [
      {
        id: 'slot_p:1_photo',
        page: 1,
        xPct: 0,
        yPct: 0,
        wPct: 0,
        hPct: 0,
        docxLocator: 'p:1',
        docxReplaceMode: 'photo',
        detectedLabel: 'Applicant Photo (照片)',
        mappedFieldKey: 'studentPhoto',
        highlightSource: 'ai_detected',
      },
    ];
    const newPhoto = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
      0x00, 0x00, 0x00, 0x64, 0x00, 0x00, 0x00, 0x82,
      0x08, 0x06, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    ]);

    // 1. With new student photo: old rId12 removed, box preserved, StudentPhoto inserted, logo preserved
    const filledWithPhoto = await renderFilledOfflineFormBuffer({
      fileFormat: 'docx',
      fileBuffer: tplBuf,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      slots,
      valuesBySlotId: {},
      studentPhotoBuffer: newPhoto,
    });
    const xmlWithPhoto = await (await JSZip.loadAsync(filledWithPhoto.buffer))
      .file('word/document.xml')!
      .async('string');
    expect(xmlWithPhoto).not.toContain('rId12');
    expect(xmlWithPhoto).toContain('文本框 3');
    expect(xmlWithPhoto).toContain('name="StudentPhoto"');
    expect(xmlWithPhoto).toContain('rId10');

    // 2. With null photo: old rId12 STILL removed cleanly, bordered box stays empty intact
    const filledNoPhoto = await renderFilledOfflineFormBuffer({
      fileFormat: 'docx',
      fileBuffer: tplBuf,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      slots,
      valuesBySlotId: {},
      studentPhotoBuffer: null,
    });
    const xmlNoPhoto = await (await JSZip.loadAsync(filledNoPhoto.buffer))
      .file('word/document.xml')!
      .async('string');
    expect(xmlNoPhoto).not.toContain('rId12');
    expect(xmlNoPhoto).toContain('文本框 3');
    expect(xmlNoPhoto).not.toContain('name="StudentPhoto"');
    expect(xmlNoPhoto).toContain('rId10');
  });
});

describe('Medical / Non-Criminal Validity Alerts (<3 Months) & English Proficiency Extraction', () => {
  it('classifies English proficiency certificates as Other rather than academic Certificate or Student Photo', () => {
    expect(classifyDocumentFromFilename('English Proficiency Certificate.pdf')).toBe('Other');
    expect(classifyDocumentFromFilename('Duolingo_Score_Report.pdf')).toBe('Other');
    expect(classifyDocumentFromFilename('IELTS_Academic.jpg')).toBe('Other');
    expect(classifyDocumentFromFilename('MOI Certificate.pdf')).toBe('Other');

    expect(isEnglishProficiencyFilename('English Proficiency Certificate.pdf')).toBe(true);
    expect(isEnglishProficiencyFilename('IELTS.jpg')).toBe(true);
    expect(isMedicalFilename('5.Medical Report.pdf')).toBe(true);
    expect(isNonCriminalFilename('6.Non criminal certificate.pdf')).toBe(true);

    expect(isStudentPhotoFilename('IELTS.jpg')).toBe(false);
    expect(isStudentPhotoFilename('Duolingo.png')).toBe(false);
  });

  it('flags Medical & Non-Criminal documents with < 3 calendar months left, expired, or missing dates', () => {
    const refDate = '2026-12-02';

    const dec20 = evaluateDocumentValidity({
      docKind: 'medical',
      fileName: '5.Medical Report.pdf',
      expiryDate: '2026-12-20',
      referenceDateIso: refDate,
    });
    expect(dec20.status).toBe('expiring_soon');
    expect(dec20.needsUpdate).toBe(true);
    expect(dec20.daysRemaining).toBe(18);
    expect(dec20.summaryText).toContain('2026-12-20');

    const jan15 = evaluateDocumentValidity({
      docKind: 'non_criminal',
      fileName: '6.Non criminal certificate.pdf',
      expiryDate: '2027-01-15',
      referenceDateIso: refDate,
    });
    expect(jan15.status).toBe('expiring_soon');
    expect(jan15.needsUpdate).toBe(true);
    expect(jan15.daysRemaining).toBe(44);

    // Issue date 6 months earlier (2026-07-15 + 6m = 2027-01-15 < 2027-03-02 cutoff)
    const fromIssue = evaluateDocumentValidity({
      docKind: 'medical',
      fileName: 'Medical.pdf',
      issueDate: '2026-07-15',
      referenceDateIso: refDate,
    });
    expect(fromIssue.expiryDate).toBe('2027-01-15');
    expect(fromIssue.status).toBe('expiring_soon');
    expect(fromIssue.needsUpdate).toBe(true);

    const expired = evaluateDocumentValidity({
      docKind: 'non_criminal',
      fileName: 'Police.pdf',
      expiryDate: '2026-11-20',
      referenceDateIso: refDate,
    });
    expect(expired.status).toBe('expired');
    expect(expired.needsUpdate).toBe(true);

    const safe = evaluateDocumentValidity({
      docKind: 'medical',
      fileName: 'Medical_New.pdf',
      expiryDate: '2027-04-01',
      referenceDateIso: refDate,
    });
    expect(safe.status).toBe('valid');
    expect(safe.needsUpdate).toBe(false);

    const missing = evaluateDocumentValidity({
      docKind: 'medical',
      fileName: 'Medical_Blurry.pdf',
      referenceDateIso: refDate,
    });
    expect(missing.status).toBe('date_missing');
    expect(missing.needsUpdate).toBe(true);
  });

  it('normalizes Duolingo & IELTS English proficiency certificates with separate subscores and dates', () => {
    const det = normalizeEnglishProficiencyRecord(
      {
        docCategory: 'english_proficiency',
        englishProficiency: {
          detected: true,
          testType: 'DUOLINGO',
          testName: 'Duolingo English Test',
          overallScore: 125,
          testDate: '2026-08-14',
          certificateNumber: 'DET-998877',
          subscores: {
            literacy: 130,
            comprehension: 125,
            conversation: 120,
            production: 115,
          },
        },
      },
      'Duolingo Certificate.pdf'
    );
    expect(det).not.toBeNull();
    expect(det?.testType).toBe('DUOLINGO');
    expect(det?.overallScore).toBe('125');
    expect(det?.testDate).toBe('2026-08-14');
    expect(det?.subscores.literacy).toBe('130');
    expect(det?.subscores.comprehension).toBe('125');
    expect(det?.subscores.conversation).toBe('120');
    expect(det?.subscores.production).toBe('115');
  });

  it('populates documentValidityAlerts and englishProficiency cleanly in runFieldResolutionEngine without polluting Senior High', async () => {
    const mockExtractor: IMultimodalExtractor = {
      async classifyDocument(doc: DocumentInputPayload): Promise<DocumentType> {
        return classifyDocumentFromFilename(doc.fileName) || 'Other';
      },
      async extractPrimaryDocument(
        doc: DocumentInputPayload,
        resolvedType: DocumentType
      ): Promise<Record<string, unknown>> {
        if (resolvedType === 'Passport') {
          return {
            passportNumber: 'EB1234567',
            surname: 'RAHMAN',
            givenName: 'TANVIR',
            nationality: 'BANGLADESHI',
            country: 'BANGLADESH',
            placeOfBirth: 'DHAKA',
            dateOfBirth: '2004-05-12',
            passportIssueDate: '2022-01-10',
            passportExpiryDate: '2032-01-09',
          };
        }
        if (resolvedType === 'Certificate') {
          return {
            institutionName: 'DHAKA RESIDENTIAL MODEL COLLEGE',
            subjectMajor: 'SCIENCE',
            educationLevel: 'senior_high',
            graduationOrEndDate: '2023-07-20',
          };
        }
        if (doc.fileName.includes('Medical')) {
          return {
            docCategory: 'medical',
            expiryDate: '2026-12-20',
          };
        }
        if (doc.fileName.includes('Non criminal')) {
          return {
            docCategory: 'non_criminal',
            issueDate: '2026-07-15',
            validityMonths: 6,
          };
        }
        if (doc.fileName.includes('IELTS')) {
          return {
            docCategory: 'english_proficiency',
            englishProficiency: {
              detected: true,
              testType: 'IELTS',
              testName: 'IELTS Academic',
              overallScore: '7.0',
              testDate: '2026-09-10',
              expiryDate: '2028-09-09',
              certificateNumber: '26BD001234',
              cefrLevel: 'C1',
              subscores: {
                listening: '7.5',
                reading: '7.0',
                writing: '6.5',
                speaking: '7.0',
              },
            },
          };
        }
        return {};
      },
      async extractGapFields(): Promise<GapFinding[]> {
        return [];
      },
    };

    const docs: DocumentInputPayload[] = [
      {
        tempId: 'd1',
        fileName: '1.Passport.jpg',
        mimeType: 'image/jpeg',
        buffer: Buffer.from('x'),
        requestedType: 'Auto-detect',
      },
      {
        tempId: 'd2',
        fileName: '2.HSC Certificate.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('x'),
        requestedType: 'Auto-detect',
      },
      {
        tempId: 'd3',
        fileName: '5.Medical Report.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('x'),
        requestedType: 'Auto-detect',
      },
      {
        tempId: 'd4',
        fileName: '6.Non criminal certificate.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('x'),
        requestedType: 'Auto-detect',
      },
      {
        tempId: 'd5',
        fileName: 'IELTS Certificate.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('x'),
        requestedType: 'Auto-detect',
      },
    ];

    const result = await runFieldResolutionEngine(docs, mockExtractor, {
      referenceDateIso: '2026-12-02',
    });

    expect(result.fields.institutionName.value).toBe('DHAKA RESIDENTIAL MODEL COLLEGE');
    expect(result.documentValidityAlerts).toHaveLength(2);
    expect(result.documentValidityAlerts.every((a) => a.needsUpdate)).toBe(true);
    expect(result.documentValidityAlerts.find((a) => a.docKind === 'medical')?.expiryDate).toBe(
      '2026-12-20'
    );
    expect(
      result.documentValidityAlerts.find((a) => a.docKind === 'non_criminal')?.expiryDate
    ).toBe('2027-01-15');

    expect(result.englishProficiency?.testType).toBe('IELTS');
    expect(result.englishProficiency?.overallScore).toBe('7.0');
    expect(result.englishProficiency?.testDate).toBe('2026-09-10');
    expect(result.englishProficiency?.subscores).toMatchObject({
      listening: '7.5',
      reading: '7.0',
      writing: '6.5',
      speaking: '7.0',
    });
    expect(result.portfolioProfile.englishProficiency?.testType).toBe('IELTS');
    expect(result.portfolioProfile.documentValidity).toHaveLength(2);
  });

  it('classifies, normalizes, and extracts CSCA Score Report without overwriting Senior High education', async () => {
    expect(classifyDocumentFromFilename('CSCA Score Report.pdf')).toBe('Other');
    expect(classifyDocumentFromFilename('CSCA Score Certificate.png')).toBe('Other');
    expect(isCscaScoreFilename('CSCA Score Report.pdf')).toBe(true);
    expect(isCscaScoreFilename('9.CSCA_Certificate.jpg')).toBe(true);
    expect(isStudentPhotoFilename('CSCA Score Report.jpg')).toBe(false);

    const normalized = normalizeCscaScoreReportRecord(
      {
        docCategory: 'csca_score_report',
        cscaScoreReport: {
          detected: true,
          certificateNumber: 'CSCA100071727',
          testDate: '2026-11-14',
          issueDate: '2026-11-27',
          testCenterCode: 'G91001',
          testFormat: '居家网考/RHT',
          verificationCode: '954852',
          issuingAuthority: '国家留学基金管理委员会',
          fullName: 'SAYYEDEH FATEMEH MOHAMMADIBAGHERABADI',
          gender: '女/Female',
          dateOfBirth: '2007-05-15',
          passportNumber: 'Y73960343',
          nationality: '伊朗/Iran',
          subjects: [
            { subject: '数学(英文)', language: '英文 English', score: '82.5/100' },
            { subject: '物理(英文)', language: '英文 English', score: '85/100' },
          ],
          notes: 'www.csca.cn',
        },
      },
      'CSCA Score Report.pdf'
    );
    expect(normalized).not.toBeNull();
    expect(normalized?.certificateNumber).toBe('CSCA100071727');
    expect(normalized?.testDate).toBe('2026-11-14');
    expect(normalized?.issueDate).toBe('2026-11-27');
    expect(normalized?.testCenterCode).toBe('G91001');
    expect(normalized?.verificationCode).toBe('954852');
    expect(normalized?.subjects).toHaveLength(2);
    expect(normalized?.subjects[0]).toEqual({
      subject: '数学(英文)',
      language: '英文 English',
      score: '82.5/100',
    });

    const mockExtractor: IMultimodalExtractor = {
      async classifyDocument(doc: DocumentInputPayload): Promise<DocumentType> {
        return classifyDocumentFromFilename(doc.fileName) || 'Other';
      },
      async extractPrimaryDocument(
        doc: DocumentInputPayload,
        resolvedType: DocumentType
      ): Promise<Record<string, unknown>> {
        if (resolvedType === 'Passport') {
          return {
            passportNumber: 'Y73960343',
            surname: 'MOHAMMADIBAGHERABADI',
            givenName: 'SAYYEDEH FATEMEH',
            nationality: 'IRAN',
            country: 'IRAN',
            placeOfBirth: 'TEHRAN',
            dateOfBirth: '2007-05-15',
            passportIssueDate: '2024-01-10',
            passportExpiryDate: '2029-01-09',
          };
        }
        if (resolvedType === 'Transcript') {
          return {
            institutionName: 'TEHRAN GIRLS HIGH SCHOOL',
            subjectMajor: 'MATHEMATICS AND PHYSICS',
            educationLevel: 'senior_high',
            graduationOrEndDate: '2025-06-20',
          };
        }
        if (isCscaScoreFilename(doc.fileName)) {
          return {
            docCategory: 'csca_score_report',
            cscaScoreReport: {
              detected: true,
              certificateNumber: 'CSCA100071727',
              testDate: '2026-11-14',
              issueDate: '2026-11-27',
              testCenterCode: 'G91001',
              testFormat: '居家网考/RHT',
              verificationCode: '954852',
              issuingAuthority: '国家留学基金管理委员会',
              fullName: 'SAYYEDEH FATEMEH MOHAMMADIBAGHERABADI',
              gender: '女/Female',
              dateOfBirth: '2007-05-15',
              passportNumber: 'Y73960343',
              nationality: '伊朗/Iran',
              subjects: [
                { subject: '数学(英文)', language: '英文 English', score: '82.5/100' },
                { subject: '物理(英文)', language: '英文 English', score: '85/100' },
              ],
            },
          };
        }
        return {};
      },
      async extractGapFields(): Promise<GapFinding[]> {
        return [];
      },
    };

    const docs: DocumentInputPayload[] = [
      {
        tempId: 'd1',
        fileName: '1.Passport.jpg',
        mimeType: 'image/jpeg',
        buffer: Buffer.from('x'),
        requestedType: 'Auto-detect',
      },
      {
        tempId: 'd2',
        fileName: '3.High School Transcript.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('x'),
        requestedType: 'Auto-detect',
      },
      {
        tempId: 'd3',
        fileName: 'CSCA Score Report.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('x'),
        requestedType: 'Auto-detect',
      },
    ];

    const result = await runFieldResolutionEngine(docs, mockExtractor);
    expect(result.fields.institutionName.value).toBe('TEHRAN GIRLS HIGH SCHOOL');
    expect(result.cscaScoreReport?.certificateNumber).toBe('CSCA100071727');
    expect(result.cscaScoreReport?.subjects).toHaveLength(2);
    expect(result.cscaScoreReport?.subjects[1].score).toBe('85/100');
    expect(result.portfolioProfile.cscaScoreReport?.verificationCode).toBe('954852');
  });

  it('detects Chinese Study Certificate & Visa, marks Student in China YES, and preserves previous education', async () => {
    expect(classifyDocumentFromFilename('Study Certificate.pdf')).toBe('Other');
    expect(classifyDocumentFromFilename('在读证明.jpg')).toBe('Other');
    expect(classifyDocumentFromFilename('China X1 Visa.jpg')).toBe('Other');
    expect(isChineseStudyCertificateFilename('Study Certificate.pdf')).toBe(true);
    expect(isChineseVisaFilename('China X1 Visa.jpg')).toBe(true);
    expect(isStudentPhotoFilename('Study Certificate.jpg')).toBe(false);
    expect(isStudentPhotoFilename('China Visa.jpg')).toBe(false);

    const normStudy = normalizeChineseStudyCertificateRecord(
      {
        docCategory: 'chinese_study_certificate',
        chineseStudyCertificate: {
          detected: true,
          universityName: 'Beihang University',
          major: 'Computer Science and Technology',
          enrollmentDate: '2024-09-01',
          expectedGraduationDate: '2028-06-30',
          degreeLevel: 'Bachelor',
          studentId: 'BH2024001',
        },
      },
      'Study Certificate.pdf'
    );
    expect(normStudy?.universityName).toBe('BEIHANG UNIVERSITY');
    expect(normStudy?.major).toBe('COMPUTER SCIENCE AND TECHNOLOGY');
    expect(normStudy?.studyDuration).toBe('2024-09-01 TO 2028-06-30');

    const normVisa = normalizeChineseVisaRecord(
      {
        docCategory: 'chinese_visa',
        chineseVisa: {
          detected: true,
          visaType: 'X1',
          visaNumber: 'ZN998877',
          issueDate: '2024-08-10',
          expiryDate: '2025-08-09',
          entries: '01',
          issuingPlace: 'Dhaka',
          passportNumber: 'A12345678',
        },
      },
      'China X1 Visa.jpg'
    );
    expect(normVisa?.visaType).toBe('X1');
    expect(normVisa?.visaNumber).toBe('ZN998877');
    expect(normVisa?.expiryDate).toBe('2025-08-09');

    const mockExtractor: IMultimodalExtractor = {
      async classifyDocument(doc: DocumentInputPayload): Promise<DocumentType> {
        return classifyDocumentFromFilename(doc.fileName) || 'Other';
      },
      async extractPrimaryDocument(
        doc: DocumentInputPayload,
        resolvedType: DocumentType
      ): Promise<Record<string, unknown>> {
        if (resolvedType === 'Passport') {
          return {
            passportNumber: 'A12345678',
            surname: 'RAHMAN',
            givenName: 'TARIQ',
            nationality: 'BANGLADESHI',
            country: 'BANGLADESH',
            placeOfBirth: 'DHAKA',
            dateOfBirth: '2004-03-15',
            passportIssueDate: '2022-05-01',
            passportExpiryDate: '2032-04-30',
          };
        }
        if (resolvedType === 'Transcript') {
          return {
            institutionName: 'DHAKA COLLEGE',
            subjectMajor: 'SCIENCE',
            educationLevel: 'senior_high',
            graduationOrEndDate: '2023-07-15',
          };
        }
        if (doc.fileName === 'scan_unknown_1.pdf') {
          return {
            docCategory: 'chinese_study_certificate',
            chineseStudyCertificate: {
              detected: true,
              universityName: 'ZHEJIANG UNIVERSITY',
              major: 'CHINESE LANGUAGE',
              studyDuration: '2024-09-01 TO 2025-07-01',
              degreeLevel: 'NON-DEGREE',
              issueDate: '2024-10-12',
            },
          };
        }
        if (doc.fileName === 'scan_unknown_2.jpg') {
          return {
            docCategory: 'chinese_visa',
            chineseVisa: {
              detected: true,
              visaType: 'X1',
              visaNumber: 'CV123456',
              issueDate: '2024-08-15',
              expiryDate: '2025-08-14',
              entries: '01',
              issuingPlace: 'DHAKA',
              passportNumber: 'A12345678',
            },
          };
        }
        return {};
      },
      async extractGapFields(): Promise<GapFinding[]> {
        return [];
      },
    };

    const docs: DocumentInputPayload[] = [
      {
        tempId: 'p1',
        fileName: '1.Passport.jpg',
        mimeType: 'image/jpeg',
        buffer: Buffer.from('x'),
        requestedType: 'Auto-detect',
      },
      {
        tempId: 't1',
        fileName: '2.HSC Transcript.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('x'),
        requestedType: 'Auto-detect',
      },
      {
        tempId: 'c1',
        fileName: 'scan_unknown_1.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('x'),
        requestedType: 'Auto-detect',
      },
      {
        tempId: 'v1',
        fileName: 'scan_unknown_2.jpg',
        mimeType: 'image/jpeg',
        buffer: Buffer.from('x'),
        requestedType: 'Auto-detect',
      },
    ];

    const result = await runFieldResolutionEngine(docs, mockExtractor);
    expect(result.fields.institutionName.value).toBe('DHAKA COLLEGE');
    expect(result.studentInChina).toBe('yes');
    expect(result.portfolioProfile.studentInChina).toBe('yes');
    expect(result.chineseStudyCertificate?.universityName).toBe('ZHEJIANG UNIVERSITY');
    expect(result.chineseStudyCertificate?.major).toBe('CHINESE LANGUAGE');
    expect(result.chineseStudyCertificate?.studyDuration).toBe('2024-09-01 TO 2025-07-01');
    expect(result.chineseVisa?.visaType).toBe('X1');
    expect(result.chineseVisa?.visaNumber).toBe('CV123456');
    expect(result.chineseVisa?.expiryDate).toBe('2025-08-14');
  });
});

describe('Beihang University 5-Form Autofill Rules & Non-White Photo Background Removal', () => {
  const buildStudioPortraitPng = (
    bg: [number, number, number, number],
    fg: [number, number, number, number],
    w = 60,
    h = 80
  ): Buffer => {
    const png = new PNG({ width: w, height: h });
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        const inSubject = x >= 18 && x < w - 18 && y >= 18 && y < h;
        const [r, g, b, a] = inSubject ? fg : bg;
        png.data[idx] = r;
        png.data[idx + 1] = g;
        png.data[idx + 2] = b;
        png.data[idx + 3] = a;
      }
    }
    return PNG.sync.write(png);
  };

  const buildStudioPortraitJpeg = (
    bg: [number, number, number],
    fg: [number, number, number],
    w = 60,
    h = 80
  ): Buffer => {
    const data = Buffer.alloc(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        const inSubject = x >= 18 && x < w - 18 && y >= 18 && y < h;
        const [r, g, b] = inSubject ? fg : bg;
        data[idx] = r;
        data[idx + 1] = g;
        data[idx + 2] = b;
        data[idx + 3] = 255;
      }
    }
    return Buffer.from(jpeg.encode({ data, width: w, height: h }, 95).data);
  };

  it('converts blue/red studio and transparent portrait backgrounds to pure white (#FFFFFF) while preserving face pixels', () => {
    // 1. Blue studio background PNG -> pure white corners, preserved skin-tone center
    const bluePng = buildStudioPortraitPng([35, 110, 215, 255], [190, 140, 115, 255]);
    const cleanBluePng = ensureWhiteBackgroundPhotoBuffer(bluePng);
    const decodedBlue = PNG.sync.read(cleanBluePng);
    expect(decodedBlue.data[0]).toBe(255);
    expect(decodedBlue.data[1]).toBe(255);
    expect(decodedBlue.data[2]).toBe(255);
    const centerOff = (40 * 60 + 30) * 4;
    expect(decodedBlue.data[centerOff]).toBe(190);
    expect(decodedBlue.data[centerOff + 1]).toBe(140);
    expect(decodedBlue.data[centerOff + 2]).toBe(115);

    // 2. Red studio background JPEG -> white outer pixels, preserved center
    const redJpg = buildStudioPortraitJpeg([200, 32, 32], [45, 55, 70]);
    const cleanRedJpg = ensureWhiteBackgroundPhotoBuffer(redJpg);
    const decodedRed = jpeg.decode(cleanRedJpg, { useTArray: false, formatAsRGBA: true });
    expect(decodedRed.data[0]).toBeGreaterThanOrEqual(245);
    expect(decodedRed.data[1]).toBeGreaterThanOrEqual(245);
    expect(decodedRed.data[2]).toBeGreaterThanOrEqual(245);
    expect(decodedRed.data[centerOff]).toBeLessThan(85);

    // 3. Transparent PNG -> flattened onto pure white
    const alphaPng = buildStudioPortraitPng([0, 0, 0, 0], [120, 80, 60, 255]);
    const cleanAlpha = ensureWhiteBackgroundPhotoBuffer(alphaPng);
    const decodedAlpha = PNG.sync.read(cleanAlpha);
    expect(decodedAlpha.data[0]).toBe(255);
    expect(decodedAlpha.data[1]).toBe(255);
    expect(decodedAlpha.data[2]).toBe(255);
    expect(decodedAlpha.data[3]).toBe(255);
    expect(decodedAlpha.data[centerOff]).toBe(120);
  });

  it('parses and fills all 5 Beihang University DOCX forms accurately and strips old photo with white-bg student photo', async () => {
    const buildDocx = async (bodyXml: string, withOldPhoto = false): Promise<Buffer> => {
      const z = new JSZip();
      z.file(
        '[Content_Types].xml',
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
        <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
          <Default Extension="rels" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.relationships+xml"/>
          <Default Extension="xml" ContentType="application/xml"/>
          <Default Extension="png" ContentType="image/png"/>
          <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
        </Types>`
      );
      z.file(
        'word/_rels/document.xml.rels',
        withOldPhoto
          ? `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
            <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
              <Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/old_portrait.png"/>
            </Relationships>`
          : `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`
      );
      if (withOldPhoto) {
        z.file(
          'word/media/old_portrait.png',
          buildStudioPortraitPng([0, 0, 255, 255], [0, 0, 0, 255], 30, 40)
        );
      }
      z.file(
        'word/document.xml',
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
        <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
          xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
          xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
          xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
          xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
          <w:body>${bodyXml}</w:body>
        </w:document>`
      );
      return z.generateAsync({ type: 'nodebuffer' });
    };

    const hl = (txt: string) => `<w:r><w:rPr><w:highlight w:val="yellow"/></w:rPr><w:t>${txt}</w:t></w:r>`;
    const rn = (txt: string) => `<w:r><w:t xml:space="preserve">${txt}</w:t></w:r>`;
    const plainOf = (xml: string) =>
      (xml.match(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g) || [])
        .map((t) => t.replace(/<[^>]+>/g, ''))
        .join('')
        .replace(/[\s\u00A0]+/g, ' ')
        .replace(/ ([,\uFF08（])/g, '$1');
    const today = new Date().toISOString().slice(0, 10);
    const [tY, tM, tD] = today.split('-');

    const studentCtx = {
      fullName: 'RAHMAN TANVIR',
      surname: 'RAHMAN',
      givenName: 'TANVIR',
      passportNumber: 'A09876543',
      passportIssueDate: '2024-03-10',
      passportExpiryDate: '2034-03-09',
      nationality: 'BANGLADESHI',
      placeOfBirth: 'DHAKA',
      dateOfBirth: '2006-08-19',
      phone: '+8801711223344',
      email: 'tanvir@example.com',
      address: 'ROAD 5, DHANMONDI, DHAKA, BANGLADESH',
      targetUniversity: 'Beihang University',
      targetMajor: 'Computer Science and Technology',
      profileExt: {
        gender: 'MALE',
        religion: 'ISLAM',
        maritalStatus: 'SINGLE',
        country: 'BANGLADESH',
        currentOccupation: 'STUDENT',
        addressCountry: 'BANGLADESH',
        addressCity: 'DHAKA',
        addressZip: '1205',
        englishProficiency: {
          detected: true,
          testType: 'IELTS' as const,
          testName: 'IELTS Academic',
          overallScore: '7.5',
          testDate: '2026-09-10',
          subscores: {},
          sourceDocId: 'ielts_1',
          sourceFileName: 'IELTS.pdf',
        },
        educationHistory: [
          {
            universityName: 'DHAKA RESIDENTIAL COLLEGE',
            studyDuration: '2022-07-01 TO 2024-06-30',
            major: 'SCIENCE',
            educationStatus: 'SENIOR HIGH',
          },
        ],
        familyMembers: [
          {
            relation: 'FATHER' as const,
            name: 'MD KARIM RAHMAN',
            occupation: 'BUSINESSMAN',
            organization: 'KARIM ENTERPRISE',
            dateOfBirth: '1974-04-12',
            idOrPassportNumber: 'NID99887766',
            phone: '+8801911002233',
            email: 'karim.father@example.com',
            address: 'HOUSE 12, DHANMONDI, DHAKA',
          },
        ],
      },
    };
    const bluePortrait = buildStudioPortraitPng([25, 105, 220, 255], [195, 145, 120, 255]);

    // Form #1: Letter of Financial Guarantor
    const form1Buf = await buildDocx(`
      <w:tbl>
        <w:tr><w:tc>
          <w:p>${rn('Applicant Information:')}</w:p>
          <w:p>${rn('Full Name of Applicant: ')}${hl('OLD STUDENT NAME')}</w:p>
          <w:p>${rn('Gender: ')}${hl('FEMALE')}</w:p>
          <w:p>${rn('Date of Birth (DD/MM/YYYY): ')}${hl('13-05-2008')}</w:p>
          <w:p>${rn('Nationality: ')}${hl('IRANIAN')}</w:p>
          <w:p>${rn('Passport Number: ')}${hl('T58156691')}</w:p>
        </w:tc></w:tr>
        <w:tr><w:tc>
          <w:p>${rn('Sponsor Information:')}</w:p>
          <w:p>${rn('Full Name of Sponsor: ')}${hl('OLD FATHER NAME')}</w:p>
          <w:p>${rn('Nationality: ')}${hl('IRANIAN')}</w:p>
          <w:p>${rn('Passport Number/ID Number: ')}${hl('OLD_SP_ID')}</w:p>
          <w:p>${rn('Occupation: ')}${hl('OLD_JOB')}</w:p>
          <w:p>${rn('Company: ')}${hl('OLD_CO')}</w:p>
          <w:p>${rn('Telephone Number: ')}${hl('+0000000')}</w:p>
          <w:p>${rn('Address: ')}${hl('OLD_ADDR')}</w:p>
          <w:p>${rn('Relationship to Applicant: ')}${hl('GUARDIAN')}</w:p>
        </w:tc></w:tr>
        <w:tr><w:tc><w:p>${rn('Financial Information:')}</w:p><w:p>${rn('Annual income(US$): _____')}</w:p></w:tc></w:tr>
      </w:tbl>
      <w:p>${rn('Declaration:')}</w:p>
      <w:p>${rn('I, as the sponsor of ')}${hl('OLD_S_1')}${rn(', will make specific contributions per year. I, ')}${hl('OLD_F_1')}${rn(', do hereby declare that I have agreed to act as sponsor for ')}${hl('OLD_S_2')}${rn(', and have financial resources.')}</w:p>
    `);
    const p1 = await parseDocxFormStructure(form1Buf);
    const v1 = await resolveOfflineFormValuesForStudent(p1.suggestedSlots, studentCtx);
    const out1 = await renderFilledOfflineFormBuffer({
      fileFormat: 'docx',
      fileBuffer: form1Buf,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      slots: p1.suggestedSlots,
      valuesBySlotId: v1,
    });
    const txt1 = plainOf(await (await JSZip.loadAsync(out1.buffer)).file('word/document.xml')!.async('string'));
    expect(txt1).toContain('Full Name of Applicant: RAHMAN TANVIR');
    expect(txt1).toContain('Date of Birth (DD/MM/YYYY): 19-08-2006');
    expect(txt1).toContain('Full Name of Sponsor: MD KARIM RAHMAN');
    expect(txt1).toContain('Passport Number/ID Number: NID99887766');
    expect(txt1).toContain('Company: KARIM ENTERPRISE');
    expect(txt1).toContain('Telephone Number: +8801911002233');
    expect(txt1).toContain(
      'I, as the sponsor of RAHMAN TANVIR, will make specific contributions per year. I, MD KARIM RAHMAN, do hereby declare that I have agreed to act as sponsor for RAHMAN TANVIR'
    );

    // Form #2: Outstanding Talents Scholarship (photo bg removal + checkboxes + Study Duration + English Score + YYYY /Y MM /M DD/D)
    const form2Buf = await buildDocx(
      `<w:tbl>
        <w:tr>
          <w:tc><w:p>${rn('姓/Surname')}</w:p></w:tc>
          <w:tc><w:p>${hl('OLD_SUR')}</w:p></w:tc>
          <w:tc><w:p>${rn('名/Given Name')}</w:p></w:tc>
          <w:tc><w:p>${hl('OLD_GIV')}</w:p></w:tc>
          <w:tc><w:pPr/><w:p><w:r><w:drawing><wp:inline><wp:extent cx="900000" cy="1200000"/><wp:docPr id="1" name="OldPhoto"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:blipFill><a:blip r:embed="rId9"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p></w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:p>${rn('性别 Gender')}</w:p></w:tc>
          <w:tc><w:p>${hl('☐Male ☑Female')}</w:p></w:tc>
          <w:tc><w:p>${rn('婚姻状况 Marital Status')}</w:p></w:tc>
          <w:tc><w:p>${hl('☐Single ☑Married')}</w:p></w:tc>
          <w:tc><w:tcPr><w:vMerge/></w:tcPr><w:p/></w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:p>${rn('计划学习时间 Study Duration:')}</w:p></w:tc>
          <w:tc><w:p>${rn('自 From: ')}${hl('2025')}${rn(' 年/Year ')}${hl('09')}${rn(' 月/Month 至 To: ')}${hl('2029')}${rn(' 年/Year ')}${hl('06')}${rn(' 月/Month')}</w:p></w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:p>${rn('英文水平 English Proficiency:')}</w:p></w:tc>
          <w:tc><w:p>${hl('☑ TOEFL ☐ IELTS ☐ Other:____ ☐ None')}</w:p></w:tc>
          <w:tc><w:p>${rn('分数/Score:')}</w:p></w:tc>
          <w:tc><w:p>${hl('95')}</w:p></w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:p>${rn('申请日期 Date')}</w:p></w:tc>
          <w:tc><w:p>${hl('2024 /Y  01 /M  05/D')}</w:p></w:tc>
        </w:tr>
      </w:tbl>`,
      true
    );
    const p2 = await parseDocxFormStructure(form2Buf);
    const v2 = await resolveOfflineFormValuesForStudent(p2.suggestedSlots, studentCtx, {
      studyStartYear: '2027',
      studyStartMonth: '03',
      studyEndYear: '2031',
      studyEndMonth: '07',
    });
    const out2 = await renderFilledOfflineFormBuffer({
      fileFormat: 'docx',
      fileBuffer: form2Buf,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      slots: p2.suggestedSlots,
      valuesBySlotId: v2,
      studentPhotoBuffer: bluePortrait,
    });
    const out2Zip = await JSZip.loadAsync(out2.buffer);
    const xml2 = await out2Zip.file('word/document.xml')!.async('string');
    const txt2 = plainOf(xml2);
    expect(txt2).toContain('RAHMAN');
    expect(txt2).toContain('TANVIR');
    expect(txt2).toContain('☑Male ☐Female');
    expect(txt2).toContain('☑Single ☐Married');
    expect(txt2).toContain('2027 年/Year 03 月/Month');
    expect(txt2).toContain('2031 年/Year 07 月/Month');
    expect(txt2).toContain('☐ TOEFL ☑ IELTS');
    expect(txt2).toContain('分数/Score:7.5');
    expect(xml2).toContain(`${tY} /Y  ${tM} /M  ${tD}/D`);
    expect(xml2).not.toContain('rId9');
    expect(xml2).toContain('name="StudentPhoto"');
    const embeddedPngBuf = await out2Zip.file('word/media/crm_student_photo.png')!.async('nodebuffer');
    const embeddedPngDecoded = PNG.sync.read(embeddedPngBuf);
    expect(embeddedPngDecoded.data[0]).toBe(255);
    expect(embeddedPngDecoded.data[1]).toBe(255);
    expect(embeddedPngDecoded.data[2]).toBe(255);

    // Form #3: Integrity Commitment Letter
    const form3Buf = await buildDocx(`
      <w:p>${rn('承诺人姓名（与护照一致）：')}${hl('OLD_NAME')}</w:p>
      <w:p>${rn('身份证件类型及号码 Type & No. of Identity Document：')}${hl('E00790760')}</w:p>
      <w:p>${rn('日期 Date：')}${hl('01/01/2024')}</w:p>
    `);
    const p3 = await parseDocxFormStructure(form3Buf);
    const v3 = await resolveOfflineFormValuesForStudent(p3.suggestedSlots, studentCtx);
    const out3 = await renderFilledOfflineFormBuffer({
      fileFormat: 'docx',
      fileBuffer: form3Buf,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      slots: p3.suggestedSlots,
      valuesBySlotId: v3,
    });
    const txt3 = plainOf(await (await JSZip.loadAsync(out3.buffer)).file('word/document.xml')!.async('string'));
    expect(txt3).toContain('RAHMAN TANVIR');
    expect(txt3).toContain('A09876543');
    expect(txt3).toContain(`${tD}/${tM}/${tY}`);

    // Form #4: Guardian's Letter of Guarantee (Part 1 + Part 2)
    const form4Buf = await buildDocx(`
      <w:p>${rn('作为 ')}${hl('IRANIAN')}${rn('（国籍）留学生 ')}${hl('OLD_STUDENT')}${rn('（姓名）的在华事务监护人：')}</w:p>
      <w:p>${rn('As the guardian for the ')}${hl('OLD_STUDENT')}${rn(', I, Mr./Miss ')}${hl('OLD_FATHER')}${rn(', hereby guarantee...')}</w:p>
      <w:p>${rn('监护人资料 The Guardian’s Personal Information')}</w:p>
      <w:tbl>
        <w:tr>
          <w:tc><w:p>${rn('姓名 Name : ')}${hl('OLD_FATHER')}</w:p></w:tc>
          <w:tc><w:p>${rn('性别 Sex: ')}${hl('☐男 Male ☑女 Female')}</w:p></w:tc>
          <w:tc><w:p>${rn('出生日期 年 月 日')}</w:p><w:p>${rn('DOB ')}${hl('1975')}${rn(' Y ')}${hl('05')}${rn(' M ')}${hl('29')}${rn(' D')}</w:p></w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:p>${rn('国籍 Nationality: ')}${hl('IRANIAN')}</w:p></w:tc>
          <w:tc><w:p>${rn('与被监护人的关系 Relation to the Student : ')}${hl('UNCLE')}</w:p></w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:p>${rn('在华住址 Home Address in China')}</w:p><w:p>${rn('广州市越秀区环市东路399号 1510室')}</w:p></w:tc>
          <w:tc>
            <w:p>${rn('电话 Tel.')}${hl('+000')}</w:p>
            <w:p>${rn('传真 Fax')}</w:p>
            <w:p>${rn('E-mail: ')}${hl('old@mail.com')}</w:p>
            <w:p>${rn('手机 Mobile ')}${hl('+111')}</w:p>
          </w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:p>${rn('签名 Signature :')}</w:p></w:tc>
          <w:tc><w:p>${rn('日期 Date')}</w:p></w:tc>
          <w:tc><w:p>${rn('年Y')}</w:p><w:p>${hl('2024')}</w:p></w:tc>
          <w:tc><w:p>${rn('月M')}</w:p><w:p>${hl('01')}</w:p></w:tc>
          <w:tc><w:p>${rn('日D')}</w:p><w:p>${hl('02')}</w:p></w:tc>
        </w:tr>
      </w:tbl>
    `);
    const p4 = await parseDocxFormStructure(form4Buf);
    const v4 = await resolveOfflineFormValuesForStudent(p4.suggestedSlots, studentCtx);
    const out4 = await renderFilledOfflineFormBuffer({
      fileFormat: 'docx',
      fileBuffer: form4Buf,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      slots: p4.suggestedSlots,
      valuesBySlotId: v4,
    });
    const txt4 = plainOf(await (await JSZip.loadAsync(out4.buffer)).file('word/document.xml')!.async('string'));
    expect(txt4).toContain('作为 BANGLADESHI（国籍）留学生 RAHMAN TANVIR（姓名）');
    expect(txt4).toContain('As the guardian for the RAHMAN TANVIR, I, Mr./Miss MD KARIM RAHMAN, hereby guarantee');
    expect(txt4).toContain('姓名 Name : MD KARIM RAHMAN');
    expect(txt4).toContain('☑男 Male ☐女 Female');
    expect(txt4).toContain('DOB 1974 Y 04 M 12 D');
    expect(txt4).toContain('国籍 Nationality: BANGLADESHI');
    expect(txt4).toContain('Relation to the Student : FATHER');
    expect(txt4).toContain('电话 Tel.+8801911002233');
    expect(txt4).toContain('E-mail: karim.father@example.com');
    expect(txt4).toContain('手机 Mobile +8801911002233');
    expect(txt4).toContain('广州市越秀区环市东路399号');
    expect(txt4).toContain(`年Y${tY}`);
    expect(txt4).toContain(`月M${tM}`);
    expect(txt4).toContain(`日D${tD}`);

    // Form #5: Recommendation for Admission
    const form5Buf = await buildDocx(`
      <w:p>${rn('We (Guangzhou MalishaEdu Co., Ltd.) are pleased to recommend ')}${hl('OLD STUDENT')}${rn(', a ')}${hl('Female')}${rn(' student of ')}${hl('Iran')}${rn(', Passport No ')}${hl('T58156691')}${rn(', ')}${hl('18')}${rn(' years old, who recently graduated from.')}</w:p>
      <w:p>${hl('OLD STUDENT')}${rn(', has consistently demonstrated diligence and a strong work ethic.')}</w:p>
      <w:p>${rn('We firmly believe that ')}${hl('OLD STUDENT')}${rn(' dedication to learning will help.')}</w:p>
      <w:p>${rn('We trust that ')}${hl('OLD STUDENT')}${rn(' will excel in their studies.')}</w:p>
      <w:p>${rn('Date: ')}${hl('2024/01/02')}</w:p>
    `);
    const p5 = await parseDocxFormStructure(form5Buf);
    const v5 = await resolveOfflineFormValuesForStudent(p5.suggestedSlots, studentCtx);
    const out5 = await renderFilledOfflineFormBuffer({
      fileFormat: 'docx',
      fileBuffer: form5Buf,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      slots: p5.suggestedSlots,
      valuesBySlotId: v5,
    });
    const txt5 = plainOf(await (await JSZip.loadAsync(out5.buffer)).file('word/document.xml')!.async('string'));
    expect(txt5).toContain(
      'We (Guangzhou MalishaEdu Co., Ltd.) are pleased to recommend RAHMAN TANVIR, a Male student of Bangladesh, Passport No A09876543, 20 years old'
    );
    expect(txt5).toContain('RAHMAN TANVIR, has consistently demonstrated');
    expect(txt5).toContain('We firmly believe that RAHMAN TANVIR dedication');
    expect(txt5).toContain('We trust that RAHMAN TANVIR will excel');
    expect(txt5).toContain(`Date: ${tY}/${tM}/${tD}`);
  });
});

describe('Control Panel Runtime Config & Threshold Upgrades', () => {
  it('merges, upgrades, and restores Control Panel settings including AI engine, referee, rules, heroTheme, and custom compliance alert months', () => {
    const merged = mergeControlConfig({
      agencyName: 'Global Admissions Hub',
      agencySubtitle: 'Control Command',
      heroTheme: 'blood_drop',
      heroFlagCountries: ['bd', 'cn', 'tr'],
      referee: {
        ...DEFAULT_REFEREE_PROFILE,
        name: 'UPGRADED AGENCY',
        phone: '+8613900001111',
      },
      aiEngine: {
        provider: 'openai',
        primaryModel: 'gpt-4.1',
        fallbackModel: 'gpt-4o-mini',
        maxConcurrency: 25, // clamped cleanly to 20
        fastLiteClassification: false,
        hybridMultiEngine: false,
        autoPhotoWhiteBg: false,
        keepPhotoOnlyAfterSave: false,
      },
      compliance: {
        medicalAlertMonths: 5,
        nonCriminalAlertMonths: 4,
        defaultMedicalValidityMonths: 12,
        defaultNonCriminalValidityMonths: 6,
      },
      offlineFormRules: [
        ...DEFAULT_CRM_CONTROL_CONFIG.offlineFormRules,
        {
          id: 'custom_rule_1',
          title: 'Force Uppercase Surname',
          summary: 'Always capitalize surnames across all forms.',
          enabled: true,
          isBuiltIn: false,
        },
      ],
    });

    expect(merged.agencyName).toBe('Global Admissions Hub');
    expect(merged.heroTheme).toBe('blood_drop');
    expect(merged.heroFlagCountries).toEqual(['BD', 'CN', 'TR']);
    expect(merged.aiEngine.provider).toBe('openai');
    expect(merged.aiEngine.maxConcurrency).toBe(20);
    expect(merged.aiEngine.autoPhotoWhiteBg).toBe(false);
    expect(merged.compliance.medicalAlertMonths).toBe(5);
    expect(merged.offlineFormRules.some((r) => r.id === 'custom_rule_1')).toBe(true);

    // Auto-migrates legacy Gemini model names saved in old DB records
    const migratedGemini = mergeControlConfig({
      aiEngine: {
        provider: 'gemini',
        primaryModel: 'gemini-3.1-flash-lite',
        fallbackModel: 'gemini-2.5-flash',
        maxConcurrency: 16,
        fastLiteClassification: true,
        hybridMultiEngine: true,
        autoPhotoWhiteBg: true,
        keepPhotoOnlyAfterSave: true,
      },
    });
    expect(migratedGemini.aiEngine.primaryModel).toBe('gemini-3.5-flash-lite');
    expect(migratedGemini.aiEngine.fallbackModel).toBe('gemini-4-hydrogen');
    expect(migratedGemini.aiEngine.maxConcurrency).toBe(16);

    // Runtime store applies and restores cleanly
    setRuntimeCrmConfig(merged);
    expect(getRuntimeCrmConfig().referee.name).toBe('UPGRADED AGENCY');
    expect(getRuntimeCrmConfig().heroTheme).toBe('blood_drop');
    const flagBurstConfig = mergeControlConfig({ heroTheme: 'flag_balls' });
    expect(flagBurstConfig.heroTheme).toBe('flag_balls');
    const chinaAdmissionConfig = mergeControlConfig({ heroTheme: 'china_admission' });
    expect(chinaAdmissionConfig.heroTheme).toBe('china_admission');
    setRuntimeCrmConfig(DEFAULT_CRM_CONTROL_CONFIG);
    expect(getRuntimeCrmConfig().referee.name).toBe(DEFAULT_REFEREE_PROFILE.name);
    expect(getRuntimeCrmConfig().heroTheme).toBe('neon_globe');

    // Custom 5-month alert window flags a document expiring in ~4 months
    const customAlert = evaluateDocumentValidity({
      docKind: 'medical',
      fileName: '5.Medical Report.pdf',
      expiryDate: '2027-04-10',
      referenceDateIso: '2026-12-04',
      alertMonths: 5,
    });
    expect(customAlert.status).toBe('expiring_soon');
    expect(customAlert.needsUpdate).toBe(true);
    expect(customAlert.summaryText).toContain('less than 5 months');
  });
});

describe('Youjiang Medical University Highlighted DOCX Preservation & Auto-Fill Rules', () => {
  it('fills only the 21 yellow-highlighted fields + replaces portrait photo box while keeping fonts/sizes, agency address, checkboxes, and referees untouched', async () => {
    const baseRPr =
      '<w:rPr><w:rFonts w:ascii="Times New Roman" w:eastAsia="SimSun" w:hAnsi="Times New Roman"/><w:sz w:val="21"/><w:szCs w:val="21"/></w:rPr>';
    const hlRPr = (underline = true) =>
      `<w:rPr><w:rFonts w:ascii="Times New Roman" w:eastAsia="SimSun" w:hAnsi="Times New Roman"/><w:highlight w:val="yellow"/><w:sz w:val="21"/><w:szCs w:val="21"/>${underline ? '<w:u w:val="single"/>' : ''}</w:rPr>`;
    const rn = (t: string) => `<w:r>${baseRPr}<w:t xml:space="preserve">${t}</w:t></w:r>`;
    const hl = (t: string, underline = true) =>
      `<w:r>${hlRPr(underline)}<w:t xml:space="preserve">${t}</w:t></w:r>`;

    const blueBgPortrait = (() => {
      const png = new PNG({ width: 48, height: 64 });
      for (let y = 0; y < 64; y++) {
        for (let x = 0; x < 48; x++) {
          const idx = (y * 48 + x) * 4;
          const inFace = x >= 14 && x < 34 && y >= 14 && y < 60;
          png.data[idx] = inFace ? 185 : 30;
          png.data[idx + 1] = inFace ? 125 : 105;
          png.data[idx + 2] = inFace ? 95 : 220;
          png.data[idx + 3] = 255;
        }
      }
      return PNG.sync.write(png);
    })();

    const buildYoujiangDocx = async (splitDateMode = false): Promise<Buffer> => {
      const dobRuns = splitDateMode
        ? `${rn('出生日期Date of Birth  ')}${hl('2008')}${rn(' 年/YY  ')}${hl('12')}${rn(' 月/MM  ')}${hl('16')}${rn(' 日/DD')}`
        : `${rn('出生日期Date of Birth  ')}${hl('2008 年/YY  12 月/MM  16 日/DD')}`;
      const eduDurRuns = splitDateMode
        ? `${rn('在校时间Study Duration ')}${hl('2023')}${rn(' 年/YY ')}${hl('09')}${rn(' 月/MM   to ')}${hl('2026')}${rn(' 年/YY ')}${hl('06')}${rn(' 月/MM')}`
        : `${rn('在校时间Study Duration ')}${hl('2023 年/YY 09 月/MM   to 2026 年/YY 06 月/MM')}`;

      const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
  xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"
  xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"
  xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"
  xmlns:v="urn:schemas-microsoft-com:vml">
  <w:body>
    <w:p><w:r><w:t>Youjiang Medical University for Nationalities Application Form for International Students</w:t></w:r></w:p>
    <w:tbl>
      <w:tr><w:tc>
        <w:p>${rn('● 申请者基本资料 Basic Information of the applicant')}
          <w:r>
            <mc:AlternateContent>
              <mc:Choice Requires="wps">
                <w:drawing>
                  <wp:anchor behindDoc="0" layoutInCell="1" allowOverlap="1">
                    <wp:positionH relativeFrom="column"><wp:posOffset>4900000</wp:posOffset></wp:positionH>
                    <wp:positionV relativeFrom="paragraph"><wp:posOffset>80000</wp:posOffset></wp:positionV>
                    <wp:extent cx="1100000" cy="1450000"/>
                    <wp:docPr id="1" name="PhotoBoxFrame"/>
                    <a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape">
                      <wps:wsp><wps:cNvSpPr txBox="1"/><wps:spPr><a:ln w="9525"><a:solidFill><a:srgbClr val="000000"/></a:solidFill></a:ln></wps:spPr>
                        <wps:txbx><w:txbxContent><w:p><w:r><w:drawing><wp:inline><wp:extent cx="1050000" cy="1400000"/><wp:docPr id="2" name="OldBoyPhoto"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:blipFill><a:blip r:embed="rId9"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p></w:txbxContent></wps:txbx>
                      </wps:wsp>
                    </a:graphicData></a:graphic>
                  </wp:anchor>
                </w:drawing>
              </mc:Choice>
            </mc:AlternateContent>
          </w:r>
        </w:p>
        <w:p>${rn('姓Family Name ')}${hl('ZARZAR')}${rn('   名Given Name:')}${hl('BADEES ADEL ABRAHEEM')}</w:p>
        <w:p>${rn('国籍Nationality ')}${hl('LIBYAN')}${rn('   性别Gender ☑ Male □Female')}</w:p>
        <w:p>${rn('护照号码Passport No.')}${hl('AC742975')}${rn(' 电话Tel. No.')}${hl('+218912637899')}</w:p>
        <w:p>${rn('婚姻状况 Marital status □Married ☑Single 宗教信仰Religion   ')}${hl('ISLAM')}</w:p>
        <w:p>${dobRuns}</w:p>
        <w:p>${rn('有无吸毒史History of drug taking □Yes ☑No')}</w:p>
        <w:p>${rn('身体状况 Physical Status ☑ Healthy □ Fair □ Poor')}</w:p>
        <w:p>${rn('永久通信地址 Permanent address/Address for receiving JW202 and Admission Letter')}</w:p>
        <w:p>${rn('City:GUANGZHOU  Province: GUANGDONG   Country: CHINA   Postal Code: 510098')}</w:p>
        <w:p>${rn('Address: 广州市越秀区环市东路399号广东国际大厦主楼(广州中心皇冠假日酒店) 1510室')}</w:p>
        <w:p>${rn('Phone Number:+8618613114366   Email: mmarufbd@vip.163.com')}</w:p>
        <w:p>${rn('如不一致请写明 If inconsistent, please specify: ')}${hl('NALOUT,LIBYA')}</w:p>
        <w:p>${rn('● 申请者最后受教育情况 The latest education background')}</w:p>
        <w:p>${rn('学校 Institution ')}${hl('ALERTIQA ALLIBEYA SCHOOL')}</w:p>
        <w:p>${eduDurRuns}</w:p>
        <w:p>${rn('所获证书、学位Diploma received   ')}${hl('HIGHER SECONDARY SCHOOL CERTIFICATE')}</w:p>
        <w:p>${rn('☑ 汉语进修项目 (Chinese Language Program)')}</w:p>
        <w:p>${rn('申请来华时间(从某年某月至某年某月) Study Duration(month/year)')}</w:p>
        <w:p>${rn('自 From 2026 年 Year 09 月 Month 至 to 2027 年 Year 07 月 Month')}</w:p>
      </w:tc></w:tr>
    </w:tbl>
    <w:tbl>
      <w:tr><w:tc>
        <w:p>${rn('● 是否曾在华学习或工作过? Have you ever studied / worked in China?')}</w:p>
        <w:p>${rn('● 推荐人信息Information of Referees:')}</w:p>
        <w:p>${rn('姓名Name:  MALISHAEDU  机构 Institution:_MALISHAEDU')}</w:p>
        <w:p>${rn('职务Title:_AGENT_ 电话 Tel:__+8618613114366')}</w:p>
        <w:p>${rn('● 经济担保人或机构 Source of Financial Support')}</w:p>
        <w:p>${rn("父亲姓名 Father's Name: _")}${hl('IBRAHIM ZARZAR')}</w:p>
        <w:p>${rn("父亲的职业 Father's Occupation: _")}${hl('BUSINESSMAN')}</w:p>
        <w:p>${rn('工作单位 Work Unit/Employer: _')}${hl('PERSONAL BUSINESS')}</w:p>
        <w:p>${rn('联系电话 Tel.: __')}${hl('+218912637899')}</w:p>
        <w:p>${rn("母亲姓名 Mother's Name: _")}${hl('LAMIA MASUD AMRO IBRAHIM')}</w:p>
        <w:p>${rn("母亲的职业 Mother's Occupation: ")}${hl('HOUSEWIFE')}</w:p>
        <w:p>${rn('工作单位 Work Unit/Employer: _')}${hl('AT HOME')}</w:p>
        <w:p>${rn('联系电话 Tel.: __')}${hl('+218912637899')}</w:p>
        <w:p>${rn('家庭年总收入 Annual Income of the Family')}</w:p>
        <w:p>${rn('● 兴趣爱好、特长 Hobbies and Interests ________________________')}</w:p>
      </w:tc></w:tr>
      <w:tr><w:tc>
        <w:p>${rn('申请人保证/ I hereby affirm that:')}</w:p>
        <w:p>${rn('All the information I provided above is true and correct;')}</w:p>
        <w:p>${rn('申请人签字Signature:                  日期Date: ')}${hl('2026-12-04', false)}</w:p>
      </w:tc></w:tr>
    </w:tbl>
  </w:body>
</w:document>`;

      const zip = new JSZip();
      zip.file(
        '[Content_Types].xml',
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-officedocument.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/></Types>'
      );
      zip.file('word/document.xml', docXml);
      zip.file('word/media/old_boy.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
      zip.file(
        'word/_rels/document.xml.rels',
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/old_boy.png"/></Relationships>'
      );
      return zip.generateAsync({ type: 'nodebuffer' });
    };

    const studentCtx = {
      ...createEmptyStudentFillContext('Youjiang Medical University for Nationalities'),
      fullName: 'RAHMAN TANVIR',
      surname: 'RAHMAN',
      givenName: 'TANVIR HOSSAIN',
      passportNumber: 'A09876543',
      nationality: 'BANGLADESHI',
      dateOfBirth: '2005-03-19',
      phone: '+8801711223344',
      address: 'DHAKA, BANGLADESH',
      profileExt: {
        ...createEmptyStudentFillContext().profileExt,
        gender: 'MALE',
        religion: 'ISLAM',
        maritalStatus: 'SINGLE',
        country: 'BANGLADESH',
        educationHistory: [
          {
            universityName: 'DHAKA COLLEGE',
            studyDuration: '2021-09 to 2023-06',
            major: 'SCIENCE',
            educationStatus: 'GRADUATED',
            diplomaReceived: 'HSC CERTIFICATE',
          },
        ],
        familyMembers: [
          {
            relation: 'FATHER',
            name: 'KARIM RAHMAN',
            occupation: 'ENGINEER',
            organization: 'DHAKA TECH LTD',
            dateOfBirth: '1970-01-01',
            idOrPassportNumber: 'F1234',
            phone: '+8801811223344',
            email: '',
            address: 'DHAKA',
          },
          {
            relation: 'MOTHER',
            name: 'FATEMA BEGUM',
            occupation: 'TEACHER',
            organization: 'CITY HIGH SCHOOL',
            dateOfBirth: '1975-02-02',
            idOrPassportNumber: 'M1234',
            phone: '+8801911223344',
            email: '',
            address: 'DHAKA',
          },
        ],
      },
    };

    // 1. Continuous yellow-bar mode (exact match to uploaded screenshot)
    const ymunBuf = await buildYoujiangDocx(false);
    const parsed = await parseDocxFormStructure(ymunBuf);
    const keys = parsed.suggestedSlots.map((s) => s.mappedFieldKey);

    expect(keys).toContain('studentPhoto');
    expect(keys).toContain('surname');
    expect(keys).toContain('givenName');
    expect(keys).toContain('nationality');
    expect(keys).toContain('passportNumber');
    expect(keys).toContain('phone');
    expect(keys).toContain('religion');
    expect(keys).toContain('dateOfBirth');
    expect(keys).toContain('address');
    expect(keys).toContain('seniorHighSchool');
    expect(keys).toContain('seniorHighDuration');
    expect(keys).toContain('seniorHighDiploma');
    expect(keys).toContain('fatherName');
    expect(keys).toContain('fatherOccupation');
    expect(keys).toContain('fatherOrganization');
    expect(keys).toContain('fatherPhone');
    expect(keys).toContain('motherName');
    expect(keys).toContain('motherOccupation');
    expect(keys).toContain('motherOrganization');
    expect(keys).toContain('motherPhone');
    expect(keys).toContain('todayDate');

    // Never include unhighlighted Guangzhou agency fields, MALISHAEDU referees, checkboxes, or bottom Study Duration
    expect(keys).not.toContain('addressCity');
    expect(keys).not.toContain('addressProvince');
    expect(keys).not.toContain('addressZip');
    expect(keys).not.toContain('refereeName');
    expect(keys).not.toContain('studyStartYear');
    expect(keys.some((k) => k.startsWith('checkbox'))).toBe(false);
    expect(parsed.suggestedSlots.filter((s) => s.mappedFieldKey === 'studentPhoto')).toHaveLength(1);

    const vals = await resolveOfflineFormValuesForStudent(parsed.suggestedSlots, studentCtx);
    const out = await renderFilledOfflineFormBuffer({
      fileFormat: 'docx',
      fileBuffer: ymunBuf,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      slots: parsed.suggestedSlots,
      valuesBySlotId: vals,
      studentPhotoBuffer: blueBgPortrait,
    });
    const outZip = await JSZip.loadAsync(out.buffer);
    const outXml = await outZip.file('word/document.xml')!.async('string');
    const plain = (outXml.match(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g) || [])
      .map((t) => t.replace(/<[^>]+>/g, ''))
      .join('');

    // Verify all 21 values inserted cleanly & old sample strings removed
    expect(plain).toContain('RAHMAN');
    expect(plain).toContain('TANVIR HOSSAIN');
    expect(plain).toContain('BANGLADESHI');
    expect(plain).toContain('A09876543');
    expect(plain).toContain('+8801711223344');
    expect(plain).toContain('ISLAM');
    expect(plain).toContain('2005 年/YY  03 月/MM  19 日/DD');
    expect(plain).toContain('DHAKA, BANGLADESH');
    expect(plain).toContain('DHAKA COLLEGE');
    expect(plain).toContain('2021 年/YY 09 月/MM   to 2023 年/YY 06 月/MM');
    expect(plain).toContain('HSC CERTIFICATE');
    expect(plain).toContain('KARIM RAHMAN');
    expect(plain).toContain('ENGINEER');
    expect(plain).toContain('DHAKA TECH LTD');
    expect(plain).toContain('+8801811223344');
    expect(plain).toContain('FATEMA BEGUM');
    expect(plain).toContain('TEACHER');
    expect(plain).toContain('CITY HIGH SCHOOL');
    expect(plain).toContain('+8801911223344');
    const now = new Date();
    const expectedToday = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    expect(plain).toContain(`日期Date: ${expectedToday}`);

    expect(plain).not.toContain('ZARZAR');
    expect(plain).not.toContain('BADEES');
    expect(plain).not.toContain('NALOUT,LIBYA');
    expect(plain).not.toContain('ALERTIQA');
    expect(plain).not.toContain('LAMIA MASUD');

    // Original fonts & sizes preserved and yellow highlights removed from filled runs
    expect(outXml).toMatch(
      /<w:rPr><w:rFonts w:ascii="Times New Roman" w:eastAsia="SimSun" w:hAnsi="Times New Roman"\/><w:sz w:val="21"\/><w:szCs w:val="21"\/><w:u w:val="single"\/><\/w:rPr><w:t[^>]*>[^<]*TANVIR HOSSAIN/
    );
    expect(outXml).not.toContain('<w:highlight w:val="yellow"/>');

    // Unhighlighted fixed agency & referee data untouched
    expect(plain).toContain('City:GUANGZHOU');
    expect(plain).toContain('Province: GUANGDONG');
    expect(plain).toContain('Postal Code: 510098');
    expect(plain).toContain('mmarufbd@vip.163.com');
    expect(plain).toContain('MALISHAEDU');
    expect(plain).toContain('自 From 2026 年 Year 09 月 Month 至 to 2027 年 Year 07 月 Month');

    // Old photo removed, white-bg portrait photo inserted inside PhotoBoxFrame bounds
    expect(outXml).not.toContain('rId9');
    expect(outXml).not.toContain('OldBoyPhoto');
    expect(outXml).toContain('PhotoBoxFrame');
    expect(outXml).toContain('name="StudentPhoto"');
    const embeddedMediaKey = Object.keys(outZip.files).find((k) => k.includes('crm_student_photo'));
    expect(embeddedMediaKey).toBeTruthy();
    const embeddedPng = PNG.sync.read(await outZip.file(embeddedMediaKey!)!.async('nodebuffer'));
    expect([embeddedPng.data[0], embeddedPng.data[1], embeddedPng.data[2]]).toEqual([255, 255, 255]);

    // 2. Split-run highlight variant for DOB & Senior High Duration
    const ymunSplitBuf = await buildYoujiangDocx(true);
    const parsedSplit = await parseDocxFormStructure(ymunSplitBuf);
    const splitKeys = parsedSplit.suggestedSlots.map((s) => s.mappedFieldKey);
    expect(splitKeys).toContain('dobYear');
    expect(splitKeys).toContain('dobMonth');
    expect(splitKeys).toContain('dobDay');
    expect(splitKeys).toContain('seniorHighStartYear');
    expect(splitKeys).toContain('seniorHighStartMonth');
    expect(splitKeys).toContain('seniorHighEndYear');
    expect(splitKeys).toContain('seniorHighEndMonth');

    const splitVals = await resolveOfflineFormValuesForStudent(parsedSplit.suggestedSlots, studentCtx);
    const outSplit = await renderFilledOfflineFormBuffer({
      fileFormat: 'docx',
      fileBuffer: ymunSplitBuf,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      slots: parsedSplit.suggestedSlots,
      valuesBySlotId: splitVals,
    });
    const splitPlain = (
      (await (await JSZip.loadAsync(outSplit.buffer)).file('word/document.xml')!.async('string')).match(
        /<w:t[^>]*>([\s\S]*?)<\/w:t>/g
      ) || []
    )
      .map((t) => t.replace(/<[^>]+>/g, ''))
      .join('');
    expect(splitPlain).toMatch(/2005\s*年\/YY\s*03\s*月\/MM\s*19\s*日\/DD/);
    expect(splitPlain).toMatch(/2021\s*年\/YY\s*09\s*月\/MM\s*to\s*2023\s*年\/YY\s*06\s*月\/MM/);
  });

  it('signs and verifies scoped Portfolio Sync Keys and rejects tampered or expired keys', () => {
    const key = signPortfolioSyncKey({
      studentId: 42,
      uid: 'staff_1',
      email: 'staff@crm.local',
    });
    expect(key.startsWith('pk_')).toBe(true);

    const verified = verifyPortfolioSyncKey(key);
    expect(verified).not.toBeNull();
    expect(verified?.studentId).toBe(42);
    expect(verified?.scope).toBe('portfolio_sync');

    // Tampering rejects cleanly
    const tampered = `${key.slice(0, -1)}${key.endsWith('a') ? 'b' : 'a'}`;
    expect(verifyPortfolioSyncKey(tampered)).toBeNull();

    // Expired key rejects cleanly
    const expired = signPortfolioSyncKey(
      { studentId: 42, uid: 'staff_1', email: 'staff@crm.local' },
      -10
    );
    expect(verifyPortfolioSyncKey(expired)).toBeNull();
  });

  it('prioritizes A-Level (Senior High) over O-Level (Junior High), strips leading "of ", and leaves unprinted Subject/Major cleanly blank', async () => {
    expect(classifyDocumentFromFilename('2.1 A level certificates.pdf')).toBe('Certificate');
    expect(classifyDocumentFromFilename('2.2 O Level Certificate.pdf')).toBe('Certificate');
    expect(normalizeEducationLevel('O Level')).toBe('junior_high');
    expect(normalizeEducationLevel('A Level')).toBe('senior_high');

    const gceExtractor: IMultimodalExtractor = {
      async classifyDocument(doc) {
        return classifyDocumentFromFilename(doc.fileName) || 'Other';
      },
      async extractPrimaryDocument(doc, resolvedType) {
        if (resolvedType === 'Passport') {
          return {
            passportNumber: 'PK884411',
            surname: 'SULTAN',
            givenName: 'NAJWA ATIF',
            nationality: 'PAKISTANI',
            country: 'PAKISTAN',
            placeOfBirth: 'KARACHI',
            dateOfBirth: '2006-05-10',
            passportIssueDate: '2022-01-01',
            passportExpiryDate: '2032-01-01',
          };
        }
        // Upload O-Level BEFORE A-Level to verify academic rank beats upload order
        if (doc.fileName.includes('O Level')) {
          return {
            institutionName: 'of THE LYCEUM SCHOOL KARACHI',
            subjectMajor: null,
            educationLevel: 'junior_high',
            graduationOrEndDate: '2023-06-30',
          };
        }
        if (doc.fileName.includes('A level')) {
          return {
            institutionName: 'of THE LYCEUM SCHOOL KARACHI',
            subjectMajor: null,
            educationLevel: 'senior_high',
            graduationOrEndDate: '2024-06-30',
          };
        }
        return {};
      },
      async extractGapFields() {
        return [];
      },
    };

    const out = await runFieldResolutionEngine(
      [
        { tempId: 'p1', fileName: '1.Passport.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('a'), requestedType: 'Auto-detect' },
        { tempId: 'o1', fileName: '2.2 O Level Certificate.pdf', mimeType: 'application/pdf', buffer: Buffer.from('b'), requestedType: 'Auto-detect' },
        { tempId: 'a1', fileName: '2.1 A level certificates.pdf', mimeType: 'application/pdf', buffer: Buffer.from('c'), requestedType: 'Auto-detect' },
      ],
      gceExtractor
    );

    expect(out.fields.institutionName.value).toBe('THE LYCEUM SCHOOL KARACHI');
    expect(out.fields.subjectMajor.value).toBeNull();
    expect(out.fields.subjectMajor.status).toBe('OK');
    expect(out.fields.duration.value).toBe('2022-09-01 to 2024-06-30');
    expect(out.portfolioProfile.educationHistory[0]).toEqual({
      universityName: 'THE LYCEUM SCHOOL KARACHI',
      studyDuration: '2022-09-01 TO 2024-06-30',
      major: '',
      educationStatus: 'SENIOR HIGH',
    });
    expect(out.portfolioProfile.educationHistory[1]).toEqual({
      universityName: 'THE LYCEUM SCHOOL KARACHI',
      studyDuration: '2020-09-01 TO 2023-06-30',
      major: '',
      educationStatus: 'JUNIOR HIGH',
    });

    const copyText = formatScanCopyText({
      valuesByKey: Object.fromEntries(
        Object.entries(out.fields).map(([k, f]) => [k, f.value])
      ),
      juniorHighDuration: out.portfolioProfile.educationHistory[1]?.studyDuration,
    });
    expect(copyText).not.toContain('GENERAL HIGH');
    expect(copyText).toContain('THE LYCEUM SCHOOL KARACHI\n\n2022-09-01 to 2024-06-30');
  });

  it('handles full Masters > Honours/Bachelor > Senior High > Junior High academic tier hierarchy cleanly', async () => {
    expect(classifyDocumentFromFilename('3.1 BSc Honours Transcript.pdf')).toBe('Transcript');
    expect(classifyDocumentFromFilename('4.1 Masters Degree Certificate.pdf')).toBe('Certificate');
    expect(normalizeEducationLevel('BSc Honours')).toBe('bachelor');
    expect(normalizeEducationLevel('Masters Degree')).toBe('master');

    const gradExtractor: IMultimodalExtractor = {
      async classifyDocument(doc) {
        return classifyDocumentFromFilename(doc.fileName) || 'Other';
      },
      async extractPrimaryDocument(doc, resolvedType) {
        if (resolvedType === 'Passport') {
          return {
            passportNumber: 'BD991122',
            surname: 'KARIM',
            givenName: 'TANVIR',
            nationality: 'BANGLADESHI',
            country: 'BANGLADESH',
            placeOfBirth: 'DHAKA',
            dateOfBirth: '1999-04-12',
            passportIssueDate: '2022-01-01',
            passportExpiryDate: '2032-01-01',
          };
        }
        if (doc.fileName.includes('HSC')) {
          return {
            institutionName: 'DHAKA COLLEGE',
            subjectMajor: 'SCIENCE',
            educationLevel: 'senior_high',
            graduationOrEndDate: '2018-06-30',
          };
        }
        if (doc.fileName.includes('Honours')) {
          return {
            institutionName: 'UNIVERSITY OF DHAKA',
            subjectMajor: 'COMPUTER SCIENCE',
            educationLevel: 'bachelor',
            explicitStartDate: '2019-01-15',
            graduationOrEndDate: '2023-06-30',
          };
        }
        if (doc.fileName.includes('Masters')) {
          return {
            institutionName: 'BUET',
            subjectMajor: 'ARTIFICIAL INTELLIGENCE',
            educationLevel: 'master',
            explicitStartDate: '2023-09-01',
            graduationOrEndDate: '2025-07-31',
          };
        }
        return {};
      },
      async extractGapFields() {
        return [];
      },
    };

    const out = await runFieldResolutionEngine(
      [
        { tempId: 'p1', fileName: '1.Passport.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('a'), requestedType: 'Auto-detect' },
        { tempId: 's1', fileName: '2.1 HSC Certificate.pdf', mimeType: 'application/pdf', buffer: Buffer.from('b'), requestedType: 'Auto-detect' },
        { tempId: 'b1', fileName: '3.1 BSc Honours Transcript.pdf', mimeType: 'application/pdf', buffer: Buffer.from('c'), requestedType: 'Auto-detect' },
        { tempId: 'm1', fileName: '4.1 Masters Degree Certificate.pdf', mimeType: 'application/pdf', buffer: Buffer.from('d'), requestedType: 'Auto-detect' },
      ],
      gradExtractor
    );

    expect(out.fields.institutionName.value).toBe('BUET');
    expect(out.fields.subjectMajor.value).toBe('ARTIFICIAL INTELLIGENCE');
    expect(out.fields.duration.value).toBe('2023-09-01 to 2025-07-31');
    expect(out.portfolioProfile.educationHistory.map((r) => r.educationStatus)).toEqual([
      'MASTER',
      'BACHELOR',
      'SENIOR HIGH',
      'JUNIOR HIGH',
    ]);
    expect(out.portfolioProfile.educationHistory[0].universityName).toBe('BUET');
    expect(out.portfolioProfile.educationHistory[1].universityName).toBe('UNIVERSITY OF DHAKA');
    expect(out.portfolioProfile.educationHistory[2].universityName).toBe('DHAKA COLLEGE');
  });
});

describe('Resilient Persistent ScanQueue Recovery Across Server Restarts', () => {
  it('retrieves completed scan results and auto-resumes mid-scan jobs on a fresh ScanQueueManager instance', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-scanqueue-test-'));
    const storageDir = path.join(tmpRoot, 'files');
    const jobDir = path.join(tmpRoot, 'jobs');
    const diskStorage = new LocalDiskStorage(storageDir);

    const mockExtractorFactory = () =>
      ({
        async classifyDocument(doc: DocumentInputPayload) {
          return doc.requestedType === 'Auto-detect' ? 'Passport' : doc.requestedType;
        },
        async extractPrimaryDocument() {
          return {
            passportNumber: 'RECOVER999',
            surname: 'HASAN',
            givenName: 'MEHEDI',
            nationality: 'BANGLADESHI',
            placeOfBirth: 'DHAKA',
            dateOfBirth: '2002-05-10',
            passportIssueDate: '2023-01-01',
            passportExpiryDate: '2033-01-01',
          };
        },
        async extractGapFields() {
          return [];
        },
      }) satisfies IMultimodalExtractor;

    try {
      const storedDoc = await diskStorage.putObject(
        Buffer.from('mock-passport-image'),
        '1.Passport.jpg',
        'scans'
      );

      // 1. Complete a job on instance A, then verify fresh instance B reads completed result seamlessly
      const instanceA = new ScanQueueManager({
        jobDir,
        storage: diskStorage,
        extractorFactory: mockExtractorFactory,
        enableDb: false,
      });

      const jobId = await instanceA.enqueueJob('staff-1', [
        {
          tempId: 't1',
          fileName: '1.Passport.jpg',
          mimeType: 'image/jpeg',
          buffer: Buffer.from('mock-passport-image'),
          requestedType: 'Passport',
          storageKey: storedDoc.storageKey,
          previewUrl: '/api/documents/file?key=test',
        },
      ]);

      for (let i = 0; i < 40; i += 1) {
        if (instanceA.getJob(jobId)?.status === 'completed') break;
        await new Promise((r) => setTimeout(r, 25));
      }
      expect(instanceA.getJob(jobId)?.status).toBe('completed');

      const instanceB = new ScanQueueManager({
        jobDir,
        storage: diskStorage,
        extractorFactory: mockExtractorFactory,
        enableDb: false,
      });

      // RAM is empty on fresh instanceB, yet getOrRecoverJob restores full result cleanly
      expect(instanceB.getJob(jobId)).toBeUndefined();
      const recoveredDone = await instanceB.getOrRecoverJob(jobId, 'staff-1');
      expect(recoveredDone?.status).toBe('completed');
      expect(recoveredDone?.result?.fields.passportNumber.value).toBe('RECOVER999');

      // Wrong owner or path traversal cannot access job
      expect(await instanceB.getOrRecoverJob(jobId, 'other-staff')).toBeUndefined();
      expect(await instanceB.getOrRecoverJob('../etc/passwd', 'staff-1')).toBeUndefined();

      // 2. Simulate abrupt mid-scan server restart: persisted job stays 'processing' on disk
      const interruptedId = '11111111-2222-4333-8444-555555555555';
      fs.writeFileSync(
        path.join(jobDir, `${interruptedId}.json`),
        JSON.stringify({
          jobId: interruptedId,
          ownerUid: 'staff-1',
          status: 'processing',
          createdAt: Date.now() - 2000,
          updatedAt: Date.now() - 2000,
          activePassMessage: 'Parallel AI vision scan running...',
          fileProgress: {
            '1.Passport.jpg': {
              fileName: '1.Passport.jpg',
              progress: 40,
              stage: 'Scanning in parallel...',
            },
          },
          liveFindings: [],
          inputDocs: [
            {
              tempId: 't-int-1',
              fileName: '1.Passport.jpg',
              mimeType: 'image/jpeg',
              fileSizeBytes: 19,
              requestedType: 'Passport',
              storageKey: storedDoc.storageKey,
              previewUrl: '/api/documents/file?key=test',
            },
          ],
          workerInstanceId: 'crashed-old-instance',
          workerPid: 99999999,
        }),
        'utf8'
      );

      const instanceC = new ScanQueueManager({
        jobDir,
        storage: diskStorage,
        extractorFactory: mockExtractorFactory,
        enableDb: false,
      });
      const resumedInitial = await instanceC.getOrRecoverJob(interruptedId, 'staff-1');
      expect(resumedInitial).toBeDefined();
      expect(resumedInitial?.status).toBe('processing');

      for (let i = 0; i < 60; i += 1) {
        if (instanceC.getJob(interruptedId)?.status === 'completed') break;
        await new Promise((r) => setTimeout(r, 25));
      }
      const finishedAfterRecovery = await instanceC.getOrRecoverJob(interruptedId, 'staff-1');
      expect(finishedAfterRecovery?.status).toBe('completed');
      expect(finishedAfterRecovery?.result?.fields.passportNumber.value).toBe('RECOVER999');
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});

describe('Liaoning Petrochemical University (LNPU) offline form mapping & autofill', () => {
  const buildDocx = async (bodyInnerXml: string): Promise<Buffer> => {
    const zip = new JSZip();
    zip.file(
      '[Content_Types].xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'
    );
    zip.file(
      '_rels/.rels',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
    );
    zip.file(
      'word/_rels/document.xml.rels',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>'
    );
    zip.file(
      'word/document.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${bodyInnerXml}</w:body></w:document>`
    );
    return zip.generateAsync({ type: 'nodebuffer' });
  };

  const rn = (t: string, rPr = '') =>
    `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}<w:t xml:space="preserve">${t}</w:t></w:r>`;
  const hl = (t: string) =>
    `<w:r><w:rPr><w:highlight w:val="yellow"/><w:u w:val="single"/></w:rPr><w:t xml:space="preserve">${t}</w:t></w:r>`;
  const ul = (t: string) =>
    `<w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t xml:space="preserve">${t}</w:t></w:r>`;
  const plainOf = (xml: string) =>
    Array.from(xml.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g))
      .map((m) => m[1])
      .join('')
      .replace(/\u00A0/g, '');

  it('maps and fills all LNPU Page 1 letter paragraphs & Page 2 signature date + Parent/Student tables accurately', async () => {
    const lnpuHighlightedDocx = await buildDocx(`
      <w:p>${rn('辽宁石油化工大学国际教育学院：')}</w:p>
      <w:p>${rn('本人 ')}${hl('OLD FATHER')}${rn('（家长姓名，护照号 ')}${hl('OLD_FP_111')}${rn('，国籍 ')}${hl('YEMENI')}${rn('），自愿同意我的子女 ')}${hl('OLD STUDENT')}${rn('（学生姓名，护照号 ')}${hl('OLD_SP_222')}${rn('）前往辽宁石油化工大学就读，学习期限自 ')}${hl('2027')}${rn(' 年 ')}${hl('03')}${rn(' 月 ')}${hl('01')}${rn(' 日至 ')}${hl('2031')}${rn(' 年 ')}${hl('07')}${rn(' 月 ')}${hl('31')}${rn(' 日。')}</w:p>
      <w:p>${rn('在此留学全部期间，本人正式授权 ')}${hl('OLD FATHER')}${rn('（在华监护人姓名，身份证号/护照号 ')}${hl('OLD_FP_111')}${rn('）作为该生在中国境内的临时法定监护人。')}</w:p>
      <w:p>${rn('Liaoning Petrochemical University International Education College,')}</w:p>
      <w:p>${rn('I, ')}${hl('OLD FATHER')}${rn(" (Parent’s Name, Passport No.: ")}${hl('OLD_FP_111')}${rn(', Nationality: ')}${ul('YEMENI')}${rn('), voluntarily agree to send my child ')}${hl('OLD STUDENT')}${rn(" (Student’s Name, Passport No.: ")}${hl('OLD_SP_222')}${rn(') to study at Liaoning Petrochemical University from ')}${hl('2027')}${rn(' / ')}${hl('03')}${rn(' / ')}${hl('01')}${rn(' to ')}${hl('2031')}${rn(' / ')}${hl('07')}${rn(' / ')}${hl('31')}${rn('.')}</w:p>
      <w:p>${rn('For the entire study period, I authorize ')}${hl('OLD FATHER')}${rn(" (Guardian’s Name, ID/Passport No.: ")}${hl('OLD_FP_111')}${rn(') to be the temporary legal guardian of my child in China.')}</w:p>
      <w:p>${rn('签署日期 Date : ')}${hl('2024-01-05')}</w:p>
      <w:p>${rn('一、家长信息 Parent Information')}</w:p>
      <w:tbl>
        <w:tr><w:tc><w:p>${rn('姓名 Name')}</w:p></w:tc><w:tc><w:p>${hl('OLD FATHER')}</w:p></w:tc></w:tr>
        <w:tr><w:tc><w:p>${rn('护照号码 Passport No./身份证号 ID No.')}</w:p></w:tc><w:tc><w:p>${hl('OLD_FP_111')}</w:p></w:tc></w:tr>
        <w:tr><w:tc><w:p>${rn('性别 Gender')}</w:p></w:tc><w:tc><w:p>${hl('MALE')}</w:p></w:tc></w:tr>
        <w:tr><w:tc><w:p>${rn('国籍 Nationality')}</w:p></w:tc><w:tc><w:p>${hl('YEMENI')}</w:p></w:tc></w:tr>
        <w:tr><w:tc><w:p>${rn('与学生关系 Relationship to Student')}</w:p></w:tc><w:tc><w:p>${hl('FATHER')}</w:p></w:tc></w:tr>
        <w:tr><w:tc><w:p>${rn('联系电话 Phone Number')}</w:p></w:tc><w:tc><w:p>${hl('+000000000')}</w:p></w:tc></w:tr>
        <w:tr><w:tc><w:p>${rn('电子邮箱 Email Address')}</w:p></w:tc><w:tc><w:p>${hl('old@example.com')}</w:p></w:tc></w:tr>
        <w:tr><w:tc><w:p>${rn('常住家庭住址 Permanent Home Address')}</w:p></w:tc><w:tc><w:p>${hl('OLD ADDRESS')}</w:p></w:tc></w:tr>
      </w:tbl>
      <w:p>${rn('二、学生信息 Student Information')}</w:p>
      <w:tbl>
        <w:tr><w:tc><w:p>${rn('姓名 Name')}</w:p></w:tc><w:tc><w:p>${hl('OLD STUDENT')}</w:p></w:tc></w:tr>
        <w:tr><w:tc><w:p>${rn('护照号码 Passport No.')}</w:p></w:tc><w:tc><w:p>${hl('OLD_SP_222')}</w:p></w:tc></w:tr>
        <w:tr><w:tc><w:p>${rn('出生日期 Date of Birth')}</w:p></w:tc><w:tc><w:p>${hl('2000-01-01')}</w:p></w:tc></w:tr>
        <w:tr><w:tc><w:p>${rn('性别 Gender')}</w:p></w:tc><w:tc><w:p>${hl('MALE')}</w:p></w:tc></w:tr>
      </w:tbl>
    `);

    const parsed = await parseDocxFormStructure(lnpuHighlightedDocx);
    const byLoc = new Map(parsed.suggestedSlots.map((s) => [s.docxLocator, s]));

    // Page 1 Chinese Para 1 (p:1)
    expect(byLoc.get('p:1:hl:0')?.mappedFieldKey).toBe('fatherName');
    expect(byLoc.get('p:1:hl:1')?.mappedFieldKey).toBe('fatherIdOrPassport');
    expect(byLoc.get('p:1:hl:2')?.mappedFieldKey).toBe('nationality');
    expect(byLoc.get('p:1:hl:3')?.mappedFieldKey).toBe('fullName');
    expect(byLoc.get('p:1:hl:4')?.mappedFieldKey).toBe('passportNumber');
    expect(byLoc.get('p:1:hl:5')?.mappedFieldKey).toBe('studyStartYear');
    expect(byLoc.get('p:1:hl:6')?.mappedFieldKey).toBe('studyStartMonth');
    expect(byLoc.get('p:1:hl:7')?.mappedFieldKey).toBe('studyStartDay');
    expect(byLoc.get('p:1:hl:8')?.mappedFieldKey).toBe('studyEndYear');
    expect(byLoc.get('p:1:hl:9')?.mappedFieldKey).toBe('studyEndMonth');
    expect(byLoc.get('p:1:hl:10')?.mappedFieldKey).toBe('studyEndDay');

    // Page 1 Chinese Para 2 (p:2)
    expect(byLoc.get('p:2:hl:0')?.mappedFieldKey).toBe('fatherName');
    expect(byLoc.get('p:2:hl:1')?.mappedFieldKey).toBe('fatherIdOrPassport');

    // Page 1 English Para 1 (p:4) including unhighlighted underlined Nationality: YEMENI
    expect(byLoc.get('p:4:hl:0')?.mappedFieldKey).toBe('fatherName');
    expect(byLoc.get('p:4:hl:1')?.mappedFieldKey).toBe('fatherIdOrPassport');
    expect(byLoc.get('p:4')?.mappedFieldKey).toBe('nationality');
    expect(byLoc.get('p:4:hl:2')?.mappedFieldKey).toBe('fullName');
    expect(byLoc.get('p:4:hl:3')?.mappedFieldKey).toBe('passportNumber');
    expect(byLoc.get('p:4:hl:4')?.mappedFieldKey).toBe('studyStartYear');
    expect(byLoc.get('p:4:hl:5')?.mappedFieldKey).toBe('studyStartMonth');
    expect(byLoc.get('p:4:hl:6')?.mappedFieldKey).toBe('studyStartDay');
    expect(byLoc.get('p:4:hl:7')?.mappedFieldKey).toBe('studyEndYear');
    expect(byLoc.get('p:4:hl:8')?.mappedFieldKey).toBe('studyEndMonth');
    expect(byLoc.get('p:4:hl:9')?.mappedFieldKey).toBe('studyEndDay');

    // Page 1 English Para 2 (p:5)
    expect(byLoc.get('p:5:hl:0')?.mappedFieldKey).toBe('fatherName');
    expect(byLoc.get('p:5:hl:1')?.mappedFieldKey).toBe('fatherIdOrPassport');

    // Page 2 Date + Section I Parent Info (t:0) + Section II Student Info (t:1)
    expect(byLoc.get('p:6')?.mappedFieldKey).toBe('todayDate');
    expect(byLoc.get('t:0:r:0:c:1')?.mappedFieldKey).toBe('fatherName');
    expect(byLoc.get('t:0:r:1:c:1')?.mappedFieldKey).toBe('fatherIdOrPassport');
    expect(byLoc.get('t:0:r:2:c:1')?.mappedFieldKey).toBe('fatherGender');
    expect(byLoc.get('t:0:r:3:c:1')?.mappedFieldKey).toBe('fatherNationality');
    expect(byLoc.get('t:0:r:4:c:1')?.mappedFieldKey).toBe('sponsorRelation');
    expect(byLoc.get('t:0:r:5:c:1')?.mappedFieldKey).toBe('fatherPhone');
    expect(byLoc.get('t:0:r:6:c:1')?.mappedFieldKey).toBe('fatherEmail');
    expect(byLoc.get('t:0:r:7:c:1')?.mappedFieldKey).toBe('fatherAddress');

    expect(byLoc.get('t:1:r:0:c:1')?.mappedFieldKey).toBe('fullName');
    expect(byLoc.get('t:1:r:1:c:1')?.mappedFieldKey).toBe('passportNumber');
    expect(byLoc.get('t:1:r:2:c:1')?.mappedFieldKey).toBe('dateOfBirth');
    expect(byLoc.get('t:1:r:3:c:1')?.mappedFieldKey).toBe('gender');

    const studentCtx = createEmptyStudentFillContext('Liaoning Petrochemical University');
    studentCtx.fullName = 'GEHLAN TAYBA ALI MOHAMMED';
    studentCtx.passportNumber = '14031740';
    studentCtx.dateOfBirth = '2008-09-11';
    studentCtx.nationality = 'YEMENI';
    studentCtx.phone = '+8261835276';
    studentCtx.email = 'gehlam@eduimail.com';
    studentCtx.address = 'DUBAI CITY UNITED ARAB EMIRATES';
    studentCtx.targetMajor = 'Computer Science';
    studentCtx.profileExt.gender = 'FEMALE';
    studentCtx.profileExt.familyMembers = [
      {
        relation: 'FATHER',
        name: 'ALI MOHAMMED ALI GEHLAN',
        occupation: 'BUSINESSMAN',
        organization: 'PERSONAL BUSINESS',
        dateOfBirth: '',
        idOrPassportNumber: '09738129',
        phone: '+8261835276',
        email: 'gehlam@eduimail.com',
        address: 'DUBAI CITY UNITED ARAB EMIRATES',
      },
    ];

    // Inspect bundle should auto-skip computed studyStartDay/studyEndDay without errors
    const descriptors = inspectRequiredFieldsForBundle(
      [{ formTitle: 'LNPU Guardian Letter', slots: parsed.suggestedSlots }],
      studentCtx,
      false
    );
    expect(descriptors.map((d) => d.key)).not.toContain('studyStartDay');
    expect(descriptors.map((d) => d.key)).not.toContain('studyEndDay');
    expect(descriptors.filter((d) => d.missingInPortfolio)).toHaveLength(0);

    const values = await resolveOfflineFormValuesForStudent(parsed.suggestedSlots, studentCtx, {
      studyStartYear: '2027',
      studyStartMonth: '03',
      studyStartDay: '01',
      studyEndYear: '2031',
      studyEndMonth: '07',
      studyEndDay: '31',
    });

    const rendered = await renderFilledOfflineFormBuffer({
      fileFormat: 'docx',
      fileBuffer: lnpuHighlightedDocx,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      slots: parsed.suggestedSlots,
      valuesBySlotId: values,
    });

    const outXml = await (await JSZip.loadAsync(rendered.buffer)).file('word/document.xml')!.async('string');
    const outTxt = plainOf(outXml);
    const todayIso = new Date().toISOString().slice(0, 10);

    expect(outTxt).not.toContain('OLD FATHER');
    expect(outTxt).not.toContain('OLD STUDENT');
    expect(outTxt).not.toContain('OLD_FP_111');
    expect(outTxt).not.toContain('OLD_SP_222');
    expect(outTxt).not.toContain('2024-01-05');
    expect(outTxt).toContain(
      '本人 ALI MOHAMMED ALI GEHLAN（家长姓名，护照号 09738129，国籍 YEMENI），自愿同意我的子女 GEHLAN TAYBA ALI MOHAMMED（学生姓名，护照号 14031740）前往辽宁石油化工大学就读，学习期限自 2027 年 03 月 01 日至 2031 年 07 月 31 日。'
    );
    expect(outTxt).toContain(
      "I, ALI MOHAMMED ALI GEHLAN (Parent’s Name, Passport No.: 09738129, Nationality: YEMENI), voluntarily agree to send my child GEHLAN TAYBA ALI MOHAMMED (Student’s Name, Passport No.: 14031740) to study at Liaoning Petrochemical University from 2027 / 03 / 01 to 2031 / 07 / 31."
    );
    expect(outTxt).toContain(`签署日期 Date : ${todayIso}`);
    expect(outTxt).toContain('性别 GenderMALE');
    expect(outTxt).toContain('性别 GenderFEMALE');
    expect(outTxt).toContain('出生日期 Date of Birth2008-09-11');
    expect(outTxt).toContain('常住家庭住址 Permanent Home AddressDUBAI CITY UNITED ARAB EMIRATES');
  });

  it('maps unhighlighted LNPU blank/underscore lines & single-table merged section headers accurately', async () => {
    const blankDocx = await buildDocx(`
      <w:p>${rn('本人 ')}${ul('\u00A0\u00A0\u00A0\u00A0\u00A0')}${rn('（家长姓名，护照号 ')}${ul('\u00A0\u00A0\u00A0\u00A0\u00A0')}${rn('，国籍 ')}${ul('\u00A0\u00A0\u00A0\u00A0\u00A0')}${rn('），自愿同意我的子女 ')}${ul('\u00A0\u00A0\u00A0\u00A0\u00A0')}${rn('（学生姓名，护照号 ')}${ul('\u00A0\u00A0\u00A0\u00A0\u00A0')}${rn('）前往辽宁石油化工大学就读，学习期限自 ____ 年 ____ 月 ____ 日至 ____ 年 ____ 月 ____ 日。')}</w:p>
      <w:p>${rn('I, ______ (Parent’s Name, Passport No.: ______, Nationality: ______), voluntarily agree to send my child ______ (Student’s Name, Passport No.: ______) to study at Liaoning Petrochemical University from ____ / ____ / ____ to ____ / ____ / ____.')}</w:p>
      <w:p>${rn('签署日期 Date : ')}</w:p>
      <w:tbl>
        <w:tr><w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr><w:p>${rn('一、家长信息 Parent Information')}</w:p></w:tc></w:tr>
        <w:tr><w:tc><w:p>${rn('姓名 Name')}</w:p></w:tc><w:tc><w:p/></w:tc></w:tr>
        <w:tr><w:tc><w:p>${rn('性别 Gender')}</w:p></w:tc><w:tc><w:p/></w:tc></w:tr>
        <w:tr><w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr><w:p>${rn('二、学生信息 Student Information')}</w:p></w:tc></w:tr>
        <w:tr><w:tc><w:p>${rn('姓名 Name')}</w:p></w:tc><w:tc><w:p/></w:tc></w:tr>
        <w:tr><w:tc><w:p>${rn('性别 Gender')}</w:p></w:tc><w:tc><w:p/></w:tc></w:tr>
      </w:tbl>
    `);

    const parsed = await parseDocxFormStructure(blankDocx);
    const p0Keys = parsed.suggestedSlots.filter((s) => s.docxLocator === 'p:0').map((s) => s.mappedFieldKey);
    expect(p0Keys).toEqual([
      'fatherName',
      'fatherIdOrPassport',
      'nationality',
      'fullName',
      'passportNumber',
      'studyStartYear',
      'studyStartMonth',
      'studyStartDay',
      'studyEndYear',
      'studyEndMonth',
      'studyEndDay',
    ]);

    const p1Keys = parsed.suggestedSlots.filter((s) => s.docxLocator === 'p:1').map((s) => s.mappedFieldKey);
    expect(p1Keys).toEqual([
      'fatherName',
      'fatherIdOrPassport',
      'nationality',
      'fullName',
      'passportNumber',
      'studyStartYear',
      'studyStartMonth',
      'studyStartDay',
      'studyEndYear',
      'studyEndMonth',
      'studyEndDay',
    ]);

    expect(parsed.suggestedSlots.find((s) => s.docxLocator === 'p:2')?.mappedFieldKey).toBe('todayDate');
    expect(parsed.suggestedSlots.find((s) => s.docxLocator === 't:0:r:1:c:1')?.mappedFieldKey).toBe('fatherName');
    expect(parsed.suggestedSlots.find((s) => s.docxLocator === 't:0:r:2:c:1')?.mappedFieldKey).toBe('fatherGender');
    expect(parsed.suggestedSlots.find((s) => s.docxLocator === 't:0:r:4:c:1')?.mappedFieldKey).toBe('fullName');
    expect(parsed.suggestedSlots.find((s) => s.docxLocator === 't:0:r:5:c:1')?.mappedFieldKey).toBe('gender');
  });

  it('renders exact real-world LNPU DOCX (学习时间自, underlined space blanks, unhighlighted YEMENI, Section III isolation, and empty-father safety)', async () => {
    const sp = () => ul('       ');
    const realStyleDocx = await buildDocx(`
      <w:p>${rn('辽宁石油化工大学国际教育学院：')}</w:p>
      <w:p>${rn('本人 ')}${sp()}${rn('（家长姓名，护照号 ')}${sp()}${rn('，国籍 ')}${sp()}${rn('），自愿同意我的子女 ')}${sp()}${rn('（学生姓名，护照号 ')}${sp()}${rn('）前往辽宁石油化工大学就读，学习时间自 ')}${sp()}${rn(' 年 ')}${sp()}${rn(' 月 ')}${sp()}${rn(' 日至 ')}${sp()}${rn(' 年 ')}${sp()}${rn(' 月 ')}${sp()}${rn(' 日。')}</w:p>
      <w:p>${rn('在此留学全部期间，本人正式授权 ')}${sp()}${rn('（在华监护人姓名，身份证号/护照号 ')}${sp()}${rn('）作为该生在中国境内的临时法定监护人。')}</w:p>
      <w:p>${rn('Liaoning Petrochemical University International Education College,')}</w:p>
      <w:p>${rn('I, ')}${sp()}${rn(' (Parent’s Name, Passport No.: ')}${sp()}${rn(', Nationality: ')}${ul('YEMENI')}${rn('), voluntarily agree to send my child ')}${sp()}${rn(' (Student’s Name, Passport No.: ')}${sp()}${rn(') to study at Liaoning Petrochemical University from ')}${sp()}${rn(' / ')}${sp()}${rn(' / ')}${sp()}${rn(' to ')}${sp()}${rn(' / ')}${sp()}${rn(' / ')}${sp()}${rn('.')}</w:p>
      <w:p>${rn('For the entire study period, I authorize ')}${sp()}${rn(' (Guardian’s Name, ID/Passport No.: ')}${sp()}${rn(') to be the temporary legal guardian of my child in China.')}</w:p>
      <w:p>${rn('签署日期 Date : ')}${sp()}</w:p>
      <w:p>${rn('一、家长信息 Parent Information')}</w:p>
      <w:tbl>
        <w:tr><w:tc><w:p>${rn('姓名 Name')}</w:p></w:tc><w:tc><w:p/></w:tc></w:tr>
        <w:tr><w:tc><w:p>${rn('护照号码 Passport No./身份证号 ID No.')}</w:p></w:tc><w:tc><w:p/></w:tc></w:tr>
      </w:tbl>
      <w:p>${rn('二、学生信息 Student Information')}</w:p>
      <w:tbl>
        <w:tr><w:tc><w:p>${rn('姓名 Name')}</w:p></w:tc><w:tc><w:p/></w:tc></w:tr>
        <w:tr><w:tc><w:p>${rn('护照号码 Passport No.')}</w:p></w:tc><w:tc><w:p/></w:tc></w:tr>
      </w:tbl>
      <w:p>${rn('三、在华监护人信息 In-China Guardian Information')}</w:p>
      <w:tbl>
        <w:tr><w:tc><w:p>${rn('姓名 Name')}</w:p></w:tc><w:tc><w:p/></w:tc></w:tr>
        <w:tr><w:tc><w:p>${rn('身份证号码 ID No.')}</w:p></w:tc><w:tc><w:p/></w:tc></w:tr>
      </w:tbl>
    `);

    const parsed = await parseDocxFormStructure(realStyleDocx);
    const byLoc = (loc: string) =>
      parsed.suggestedSlots.filter((s) => s.docxLocator === loc).map((s) => s.mappedFieldKey);

    expect(byLoc('p:1')).toEqual([
      'fatherName',
      'fatherIdOrPassport',
      'nationality',
      'fullName',
      'passportNumber',
      'studyStartYear',
      'studyStartMonth',
      'studyStartDay',
      'studyEndYear',
      'studyEndMonth',
      'studyEndDay',
    ]);
    expect(byLoc('p:2')).toEqual(['fatherName', 'fatherIdOrPassport']);
    expect(byLoc('p:4')).toEqual([
      'fatherName',
      'fatherIdOrPassport',
      'fullName',
      'passportNumber',
      'studyStartYear',
      'studyStartMonth',
      'studyStartDay',
      'studyEndYear',
      'studyEndMonth',
      'studyEndDay',
      'nationality',
    ]);
    expect(byLoc('p:5')).toEqual(['fatherName', 'fatherIdOrPassport']);
    expect(byLoc('p:6')).toEqual(['todayDate']);
    // Section III In-China Guardian table (t:2) must NOT be mapped to father/student fields
    expect(parsed.suggestedSlots.filter((s) => s.docxLocator?.startsWith('t:2:'))).toHaveLength(0);
    // Ensure targetUniversity is never injected
    expect(parsed.suggestedSlots.map((s) => s.mappedFieldKey)).not.toContain('targetUniversity');

    // Case A: Full student + father context
    const fullCtx = createEmptyStudentFillContext('Liaoning Petrochemical University');
    fullCtx.fullName = 'GEHLAN TAYBA ALI MOHAMMED';
    fullCtx.passportNumber = '14031740';
    fullCtx.nationality = 'YEMENI';
    fullCtx.profileExt.familyMembers = [
      {
        relation: 'FATHER',
        name: 'ALI MOHAMMED ALI GEHLAN',
        occupation: 'BUSINESSMAN',
        organization: 'PERSONAL BUSINESS',
        dateOfBirth: '',
        idOrPassportNumber: '09738129',
        phone: '+8261835276',
        email: 'gehlam@eduimail.com',
        address: 'DUBAI',
      },
    ];
    const fullValues = await resolveOfflineFormValuesForStudent(parsed.suggestedSlots, fullCtx, {
      studyStartYear: '2027',
      studyStartMonth: '03',
      studyStartDay: '01',
      studyEndYear: '2031',
      studyEndMonth: '07',
      studyEndDay: '31',
    });
    const renderedFull = await renderFilledOfflineFormBuffer({
      fileFormat: 'docx',
      fileBuffer: realStyleDocx,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      slots: parsed.suggestedSlots,
      valuesBySlotId: fullValues,
    });
    const fullXml = await (await JSZip.loadAsync(renderedFull.buffer)).file('word/document.xml')!.async('string');
    const fullTxt = plainOf(fullXml).replace(/\s+/g, ' ');
    expect(fullTxt).toContain(
      '本人 ALI MOHAMMED ALI GEHLAN（家长姓名，护照号 09738129，国籍 YEMENI），自愿同意我的子女 GEHLAN TAYBA ALI MOHAMMED（学生姓名，护照号 14031740）前往辽宁石油化工大学就读，学习时间自 2027 年 03 月 01 日至 2031 年 07 月 31 日。'
    );
    expect(fullTxt).toContain(
      '在此留学全部期间，本人正式授权 ALI MOHAMMED ALI GEHLAN（在华监护人姓名，身份证号/护照号 09738129）作为该生在中国境内的临时法定监护人。'
    );
    expect(fullTxt).toContain(
      'I, ALI MOHAMMED ALI GEHLAN (Parent’s Name, Passport No.: 09738129, Nationality: YEMENI), voluntarily agree to send my child GEHLAN TAYBA ALI MOHAMMED (Student’s Name, Passport No.: 14031740) to study at Liaoning Petrochemical University from 2027 / 03 / 01 to 2031 / 07 / 31.'
    );
    expect(fullTxt).toContain(
      'For the entire study period, I authorize ALI MOHAMMED ALI GEHLAN (Guardian’s Name, ID/Passport No.: 09738129) to be the temporary legal guardian of my child in China.'
    );

    // Case B: Student without father details (must NEVER leak passportNumber into father blanks)
    const noFatherCtx = createEmptyStudentFillContext('Liaoning Petrochemical University');
    noFatherCtx.fullName = 'Solomon Hundie';
    noFatherCtx.passportNumber = 'E00672181';
    noFatherCtx.nationality = 'ETHIOPIAN';
    const noFatherValues = await resolveOfflineFormValuesForStudent(parsed.suggestedSlots, noFatherCtx, {
      studyStartYear: '2026',
      studyStartMonth: '09',
      studyStartDay: '01',
      studyEndYear: '2030',
      studyEndMonth: '07',
      studyEndDay: '15',
    });
    const renderedNoFather = await renderFilledOfflineFormBuffer({
      fileFormat: 'docx',
      fileBuffer: realStyleDocx,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      slots: parsed.suggestedSlots,
      valuesBySlotId: noFatherValues,
    });
    const noFatherXml = await (await JSZip.loadAsync(renderedNoFather.buffer))
      .file('word/document.xml')!
      .async('string');
    const noFatherTxt = plainOf(noFatherXml).replace(/\s+/g, ' ');
    expect(noFatherTxt).toContain('I, (Parent’s Name, Passport No.: , Nationality: ETHIOPIAN)');
    expect(noFatherTxt).toContain(
      'voluntarily agree to send my child Solomon Hundie (Student’s Name, Passport No.: E00672181) to study at Liaoning Petrochemical University from 2026 / 09 / 01 to 2030 / 07 / 15.'
    );
    expect(noFatherTxt).toContain(
      'For the entire study period, I authorize (Guardian’s Name, ID/Passport No.: ) to be the temporary legal guardian of my child in China.'
    );
    expect(noFatherTxt).not.toContain('本人 E00672181');
  });

  it('routes digital selectable-text PDFs and TXT files to fast text lane while keeping Passport PDFs on Vision lane', async () => {
    const pdfDoc = await PDFDocument.create();
    const page = pdfDoc.addPage([595, 842]);
    page.drawText(
      'OFFICIAL STUDENT APPLICATION FORM: Name: RAHIM AHMED. Phone: +8801711223344. Email: rahim@example.com.',
      { x: 40, y: 760, size: 10 }
    );
    page.drawText(
      'Father Name: KARIM AHMED. Mother Name: SALMA BEGUM. Residential Address: HOUSE 12 ROAD 4 DHAKA BANGLADESH.',
      { x: 40, y: 740, size: 10 }
    );
    const digitalPdfBytes = Buffer.from(await pdfDoc.save());

    const digitalPrepared = await prepareDocumentPartsForExtraction(
      {
        tempId: 'tmp-digital-pdf',
        fileName: 'ApplicationForm.pdf',
        mimeType: 'application/pdf',
        buffer: digitalPdfBytes,
        requestedType: 'Application Form',
      },
      'Extract contact fields'
    );
    expect(digitalPrepared.isTextOnly).toBe(true);
    expect(digitalPrepared.lane).toBe('text_pdf');
    expect('text' in digitalPrepared.parts[0]).toBe(true);
    if ('text' in digitalPrepared.parts[0]) {
      expect(digitalPrepared.parts[0].text).toContain('RAHIM AHMED');
    }

    const passportPrepared = await prepareDocumentPartsForExtraction(
      {
        tempId: 'tmp-passport-pdf',
        fileName: '1.Passport.pdf',
        mimeType: 'application/pdf',
        buffer: digitalPdfBytes,
        requestedType: 'Passport',
      },
      'Extract passport',
      { skipDigitalPdfText: true }
    );
    expect(passportPrepared.isTextOnly).toBe(false);
    expect(passportPrepared.lane).toBe('vision_pdf');
  });
});

describe('China University of Petroleum East China (CUPE) offline form mapping & autofill', () => {
  const buildDocx = async (bodyInnerXml: string): Promise<Buffer> => {
    const zip = new JSZip();
    zip.file(
      '[Content_Types].xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'
    );
    zip.file(
      '_rels/.rels',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
    );
    zip.file(
      'word/_rels/document.xml.rels',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>'
    );
    zip.file(
      'word/document.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${bodyInnerXml}</w:body></w:document>`
    );
    return zip.generateAsync({ type: 'nodebuffer' });
  };

  const rn = (t: string) => `<w:r><w:t xml:space="preserve">${t}</w:t></w:r>`;
  const hl = (t: string) =>
    `<w:r><w:rPr><w:highlight w:val="yellow"/></w:rPr><w:t xml:space="preserve">${t}</w:t></w:r>`;
  const ul = (t: string) =>
    `<w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t xml:space="preserve">${t}</w:t></w:r>`;
  const plainOf = (xml: string) =>
    Array.from(xml.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g))
      .map((m) => m[1])
      .join('')
      .replace(/\u00A0/g, ' ');

  it('formats YYYY-MM-DD dates, skips Consulate/Chinese Name/tick rows, maps Education/Family roles cleanly, and preserves Signature underline + Date blank', async () => {
    const cupeDocx = await buildDocx(`
      <w:p>${rn('1. *Personal Info 个人基本信息')}</w:p>
      <w:tbl>
        <w:tr>
          <w:tc><w:p>${rn('Chinese Name (if applicable) 中文名')}</w:p></w:tc>
          <w:tc><w:p/></w:tc>
          <w:tc><w:p>${rn('*Present country/city 当前所在国家/城市')}</w:p></w:tc>
          <w:tc><w:p/></w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:p>${rn('*Place of birth (as passport) 出生地（与护照一致）')}</w:p></w:tc>
          <w:tc><w:p/></w:tc>
          <w:tc><w:p>${rn('*Date of birth (YYYY-MM-DD) 出生日期（年-月-日）')}</w:p></w:tc>
          <w:tc><w:p/></w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:p>${rn('*Passport No. 护照号')}</w:p></w:tc>
          <w:tc><w:p/></w:tc>
          <w:tc><w:p>${rn('*Passport expiry date (YYYY-MM-DD) 护照有效期至（年-月-日）')}</w:p></w:tc>
          <w:tc><w:p/></w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:p>${rn('Native language 母语')}</w:p></w:tc>
          <w:tc><w:p/></w:tc>
          <w:tc><w:p>${rn('Official language 官方语言')}</w:p></w:tc>
          <w:tc><w:p/></w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:p>${rn('Name of the Consulate applying for visa 申请签证的使馆名称')}</w:p></w:tc>
          <w:tc><w:p/></w:tc>
          <w:tc><w:p>${rn('Email of the Consulate applying for visa 申请签证的使馆邮箱')}</w:p></w:tc>
          <w:tc><w:p/></w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:p>${rn('*Marital status 婚姻状况')}</w:p></w:tc>
          <w:tc><w:tcPr><w:gridSpan w:val="3"/></w:tcPr><w:p>${rn('Single 单身___√___ Married 已婚______ Divorced 离异______（Please check 请打√）')}</w:p></w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:p>${rn('*Highest education level 最高学历')}</w:p></w:tc>
          <w:tc><w:tcPr><w:gridSpan w:val="3"/></w:tcPr><w:p>${rn('High school高中___√___ Bachelor本科______ Master硕士______（Please check请打√）')}</w:p></w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:p>${rn('*Current address (street, city, country) 当前居住地址:')}</w:p></w:tc>
          <w:tc><w:tcPr><w:gridSpan w:val="3"/></w:tcPr><w:p>${rn('*Current address (street, city, country) 当前居住地址（街道，城市，国家）：')}</w:p><w:p>${hl('TRIPOLI, LIBYA')}</w:p></w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:p>${rn('*家庭电话 Home Tel')}</w:p></w:tc>
          <w:tc><w:p/></w:tc>
          <w:tc><w:p>${rn('*家庭电话')}</w:p></w:tc>
          <w:tc><w:p/></w:tc>
        </w:tr>
      </w:tbl>
      <w:p>${rn('2. *Education Background 教育背景')}</w:p>
      <w:tbl>
        <w:tr>
          <w:tc><w:p>${rn('Education Stage 学习阶段')}</w:p></w:tc>
          <w:tc><w:p>${rn('*Name of School 学校名称')}</w:p></w:tc>
          <w:tc><w:p>${rn('Country Where School is 所在国家')}</w:p></w:tc>
          <w:tc><w:p>${rn('GPA')}</w:p></w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:p>${rn('High school 高中')}</w:p></w:tc>
          <w:tc><w:p/></w:tc>
          <w:tc><w:p/></w:tc>
          <w:tc><w:p/></w:tc>
        </w:tr>
      </w:tbl>
      <w:p>${rn('4. *Family Members 家庭成员')}</w:p>
      <w:tbl>
        <w:tr>
          <w:tc><w:p>${rn('Relationship 关系')}</w:p></w:tc>
          <w:tc><w:p>${rn('*Name 姓名')}</w:p></w:tc>
          <w:tc><w:p>${rn('Occupation 职业')}</w:p></w:tc>
          <w:tc><w:p>${rn('Email 邮箱')}</w:p></w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:p>${rn('Father父亲')}</w:p></w:tc>
          <w:tc><w:p/></w:tc>
          <w:tc><w:p/></w:tc>
          <w:tc><w:p/></w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:p>${rn('Mother母亲')}</w:p></w:tc>
          <w:tc><w:p/></w:tc>
          <w:tc><w:p/></w:tc>
          <w:tc><w:p/></w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:p>${rn('Other其他人')}</w:p></w:tc>
          <w:tc><w:p/></w:tc>
          <w:tc><w:p/></w:tc>
          <w:tc><w:p/></w:tc>
        </w:tr>
      </w:tbl>
      <w:p>${rn('8.*Pic of Applicant (Student)’s Handwritten Signature申请人（学生）本人手写签名照片')}</w:p>
      <w:tbl>
        <w:tr><w:tc><w:p/></w:tc></w:tr>
      </w:tbl>
      <w:p>${rn('I Hereby Affirm That 申请人保证：')}</w:p>
      <w:p>${rn('申请人签字/Signature :_________________  日期/Date: :')}${ul('\u00A0\u00A0\u00A0\u00A0\u00A0\u00A0\u00A0\u00A0')}</w:p>
    `);

    const parsed = await parseDocxFormStructure(cupeDocx);
    const byLoc = new Map(parsed.suggestedSlots.map((s) => [s.docxLocator, s]));

    expect(byLoc.get('t:0:r:0:c:1')).toBeUndefined(); // Chinese Name stays blank
    expect(byLoc.get('t:0:r:1:c:3')?.mappedFieldKey).toBe('dateOfBirth');
    expect(byLoc.get('t:0:r:2:c:3')?.mappedFieldKey).toBe('passportExpiryDate');
    expect(byLoc.get('t:0:r:3:c:3')?.mappedFieldKey).toBe('nativeLanguage');
    expect(byLoc.get('t:0:r:4:c:1')).toBeUndefined(); // Consulate Name excluded
    expect(byLoc.get('t:0:r:4:c:3')).toBeUndefined(); // Consulate Email excluded
    expect(byLoc.get('t:0:r:5:c:1')).toBeUndefined(); // √ tick row preserved
    expect(byLoc.get('t:0:r:6:c:1')).toBeUndefined(); // √ tick row preserved
    expect(byLoc.get('t:0:r:7:c:1:p:0')?.mappedFieldKey).toBe('address');
    expect(byLoc.get('t:0:r:7:c:1:p:1')?.mappedFieldKey).toBe('clearMask');
    expect(byLoc.get('t:0:r:8:c:3')?.mappedFieldKey).toBe('phone');
    expect(byLoc.get('t:1:r:1:c:2')?.mappedFieldKey).toBe('country');
    expect(byLoc.get('t:2:r:1:c:1')?.mappedFieldKey).toBe('fatherName');
    expect(byLoc.get('t:2:r:2:c:1')?.mappedFieldKey).toBe('motherName');
    expect(byLoc.get('t:2:r:3:c:0')).toBeUndefined(); // "Other其他人" row label preserved
    expect(byLoc.get('t:3:r:0:c:0')?.mappedFieldKey).not.toBe('studentPhoto'); // handwritten signature box not studentPhoto

    const sigDateSlot = parsed.suggestedSlots.find((s) => s.mappedFieldKey === 'todayDate');
    expect(sigDateSlot).toBeDefined();

    const ctx = createEmptyStudentFillContext('China University of Petroleum East China(CUPE)');
    ctx.fullName = 'SALIM SUHAYB ABDULLAH ALFEETOURI';
    ctx.surname = 'SALIM';
    ctx.givenName = 'SUHAYB ABDULLAH ALFEETOURI';
    ctx.passportNumber = 'AF425056';
    ctx.dateOfBirth = '2008-08-06';
    ctx.passportIssueDate = '2025-05-15';
    ctx.passportExpiryDate = '2033-05-15';
    ctx.nationality = 'LIBYAN';
    ctx.placeOfBirth = 'TRIPOLI';
    ctx.phone = '+218912345678';
    ctx.email = 'suhayb5056@edugmails.com';
    ctx.address = 'TRIPOLI, LIBYA';
    ctx.profileExt = {
      gender: 'MALE',
      religion: 'ISLAM',
      maritalStatus: 'SINGLE',
      country: 'LIBYA',
      currentOccupation: 'STUDENT',
      addressCountry: 'LIBYA',
      addressCity: 'TRIPOLI',
      addressZip: '00000',
      educationHistory: [
        {
          universityName: 'AL SAQR AL HUR INTERNATIONAL SCHOOL',
          studyDuration: '2022-09-01 TO 2025-06-30',
          major: 'SCIENCE',
          educationStatus: 'SENIOR HIGH',
        },
      ],
      familyMembers: [
        {
          relation: 'FATHER',
          name: 'ABDULLAH ALFEETOURI',
          occupation: 'ENGINEER',
          organization: 'OIL CO',
          dateOfBirth: '1975-01-01',
          idOrPassportNumber: 'F111',
          phone: '+218911111111',
          email: 'father@example.com',
        },
        {
          relation: 'MOTHER',
          name: 'FATIMA SALIM',
          occupation: 'TEACHER',
          organization: 'HIGH SCHOOL',
          dateOfBirth: '1980-02-02',
          idOrPassportNumber: 'M222',
          phone: '+218922222222',
          email: 'mother@example.com',
        },
      ],
    };

    const values = await resolveOfflineFormValuesForStudent(parsed.suggestedSlots, ctx);
    const rendered = await renderFilledOfflineFormBuffer({
      fileFormat: 'docx',
      fileBuffer: cupeDocx,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      slots: parsed.suggestedSlots,
      valuesBySlotId: values,
    });

    const outXml = await (await JSZip.loadAsync(rendered.buffer)).file('word/document.xml')!.async('string');
    const outTxt = plainOf(outXml);
    const todayIso = new Date().toISOString().slice(0, 10);

    expect(outTxt).toContain('2008-08-06');
    expect(outTxt).not.toContain('06-08-2008');
    expect(outTxt).toContain('2033-05-15');
    expect(outTxt).toContain('ARABIC');
    expect(outTxt).toContain('Single 单身___√___ Married 已婚______');
    expect(outTxt).toContain('High school高中___√___ Bachelor本科______');
    expect(outTxt).toContain('Other其他人');
    expect(outTxt).toContain('ABDULLAH ALFEETOURI');
    expect(outTxt).toContain('FATIMA SALIM');
    expect(outTxt).toContain('申请人签字/Signature :_________________  日期/Date: :');
    expect(outTxt).toMatch(new RegExp(`日期/Date:\\s*:\\s*${todayIso}`));
    expect(outTxt).not.toContain(`Signature :${todayIso}`);
  });
});


