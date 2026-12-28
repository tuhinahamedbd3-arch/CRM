import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import {
  type ChineseStudyCertificateRecord,
  type ChineseVisaRecord,
  type DocumentValidityRecord,
  type EducationHistoryRow,
  type EnglishProficiencyRecord,
  type FamilyMemberRow,
  type FinancialSupportProfile,
  type StudentInChinaStatus,
} from '../types/crm.ts';
import { ensureWhiteBackgroundPhotoBuffer } from './offlineFormEngine.ts';
import { inferNativeLanguageUppercase } from '../utils/nativeLanguage.ts';

export interface PortfolioApplicationPdfInput {
  fullName?: string;
  surname?: string;
  givenName?: string;
  gender?: string;
  religion?: string;
  maritalStatus?: string;
  dateOfBirth?: string;
  placeOfBirth?: string;
  nationality?: string;
  country?: string;
  nativeLanguage?: string;
  currentOccupation?: string;
  drugHistory?: string;
  physicalStatus?: string;
  studentInChina?: StudentInChinaStatus | string;
  address?: string;
  addressCountry?: string;
  addressProvince?: string;
  addressCity?: string;
  addressZip?: string;
  email?: string;
  phone?: string;
  passportNumber?: string;
  passportIssueDate?: string;
  passportExpiryDate?: string;
  educationHistory?: EducationHistoryRow[];
  familyMembers?: FamilyMemberRow[];
  financialSupport?: FinancialSupportProfile | null;
  englishProficiency?: EnglishProficiencyRecord | null;
  chineseStudyCertificate?: ChineseStudyCertificateRecord | null;
  chineseVisa?: ChineseVisaRecord | null;
  documentValidity?: DocumentValidityRecord[];
  workExperience?: Array<{
    duration?: string;
    company?: string;
    workEngaged?: string;
    position?: string;
    achievements?: string;
  }>;
  hasMedicalDoc?: boolean;
  hasNonCriminalDoc?: boolean;
  studentPhotoBuffer?: Buffer | null;
  todayIsoDate?: string;
}

const TEMPLATE_CANDIDATE_PATHS = [
  path.resolve(process.cwd(), 'src/server/templates/chinese-language-application-form.pdf'),
  path.resolve(
    process.cwd(),
    'public/assets/aistudio/application-form-chinese-language__3__5dd9f71e.pdf'
  ),
];

function loadTemplatePdfBytes(): Buffer {
  for (const p of TEMPLATE_CANDIDATE_PATHS) {
    if (fs.existsSync(p)) {
      return fs.readFileSync(p);
    }
  }
  throw new Error('Application Form PDF template file not found on server.');
}

function cleanVal(val?: string | null): string {
  return String(val ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Standard Helvetica uses WinAnsi encoding and throws on characters outside Latin-1/Windows-1252.
 * Sanitize non-WinAnsi glyphs cleanly so PDF generation never fails on unexpected characters.
 */
function sanitizeWinAnsi(text: string): string {
  return text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '')
    .trim();
}

function wrapLines(text: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  const words = text.split(' ').filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
      current = candidate;
      continue;
    }
    if (current) {
      lines.push(current);
      current = '';
    }
    if (font.widthOfTextAtSize(word, fontSize) <= maxWidth) {
      current = word;
    } else {
      let chunk = '';
      for (const ch of word) {
        if (font.widthOfTextAtSize(chunk + ch, fontSize) <= maxWidth) {
          chunk += ch;
        } else {
          if (chunk) lines.push(chunk);
          chunk = ch;
        }
      }
      current = chunk;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function drawCellText(
  page: PDFPage,
  font: PDFFont,
  rawText: string | undefined | null,
  x0: number,
  x1: number,
  yBot: number,
  yTop: number
) {
  const safe = sanitizeWinAnsi(cleanVal(rawText));
  if (!safe) return;

  const padX = 5.5;
  const maxWidth = Math.max(20, x1 - x0 - padX * 2);
  const rowH = Math.max(12, yTop - yBot);
  const textColor = rgb(0.08, 0.11, 0.18);

  // Try single-line fit from 9pt down to 7pt first
  for (let size = 9; size >= 7; size -= 0.5) {
    if (font.widthOfTextAtSize(safe, size) <= maxWidth) {
      const y = yBot + (rowH - size * 0.72) / 2;
      page.drawText(safe, {
        x: x0 + padX,
        y,
        size,
        font,
        color: textColor,
      });
      return;
    }
  }

  // Otherwise wrap cleanly into up to 2 lines (or 3 for tall rows)
  const maxLines = rowH >= 32 ? 3 : 2;
  for (const size of [7.8, 7.0, 6.4]) {
    const lines = wrapLines(safe, font, size, maxWidth);
    if (lines.length <= maxLines || size === 6.4) {
      const used = lines.slice(0, maxLines);
      if (lines.length > maxLines && used.length > 0) {
        let last = used[used.length - 1];
        while (last.length > 3 && font.widthOfTextAtSize(`${last}...`, size) > maxWidth) {
          last = last.slice(0, -1);
        }
        used[used.length - 1] = `${last}...`;
      }
      const lineStep = size + 1.8;
      const totalTextH = used.length * size + (used.length - 1) * 1.8;
      const firstBaselineY = yBot + (rowH + totalTextH) / 2 - size * 0.85;
      used.forEach((ln, idx) => {
        page.drawText(ln, {
          x: x0 + padX,
          y: firstBaselineY - idx * lineStep,
          size,
          font,
          color: textColor,
        });
      });
      return;
    }
  }
}

function drawCheckMark(page: PDFPage, boxLeftX: number, baselineY: number) {
  const color = rgb(0.08, 0.11, 0.18);
  const startX = boxLeftX + 1.2;
  const startY = baselineY + 3.1;
  const midX = boxLeftX + 3.0;
  const midY = baselineY + 1.1;
  const endX = boxLeftX + 6.5;
  const endY = baselineY + 5.9;

  page.drawLine({
    start: { x: startX, y: startY },
    end: { x: midX, y: midY },
    thickness: 1.35,
    color,
  });
  page.drawLine({
    start: { x: midX, y: midY },
    end: { x: endX, y: endY },
    thickness: 1.35,
    color,
  });
}

function drawYesNoCheckbox(
  page: PDFPage,
  value: boolean | null | undefined,
  yesX: number,
  noX: number,
  baselineY: number
) {
  if (value === true) drawCheckMark(page, yesX, baselineY);
  else if (value === false) drawCheckMark(page, noX, baselineY);
}

function parseDurationDates(duration?: string | null): { startDate: string; endDate: string } {
  const raw = cleanVal(duration);
  if (!raw) return { startDate: '', endDate: '' };

  const normalizeToken = (tok: string): string => {
    const m = tok.match(/(\d{4})\s*[-./年]\s*(\d{1,2})(?:\s*[-./月]\s*(\d{1,2}))?/);
    if (m) {
      return `${m[1]}-${m[2].padStart(2, '0')}-${(m[3] || '01').padStart(2, '0')}`;
    }
    const yr = tok.match(/^\d{4}$/);
    return yr ? `${yr[0]}-09-01` : '';
  };

  const parts = raw
    .split(/\s+(?:to|until|through|and)\s+|\s*[~～至—–]+\s*|\s+-\s+/i)
    .filter(Boolean);
  if (parts.length >= 2) {
    return {
      startDate: normalizeToken(parts[0]),
      endDate: /present|now|current|至今/i.test(parts[1]) ? '' : normalizeToken(parts[1]),
    };
  }
  const tokens = raw.match(/\d{4}[-./年]\d{1,2}(?:[-./月]\d{1,2})?/g) || [];
  return {
    startDate: tokens[0] ? normalizeToken(tokens[0]) : '',
    endDate: tokens[1] ? normalizeToken(tokens[1]) : '',
  };
}

function mapStudiedAsLabel(status?: string | null): string {
  const s = cleanVal(status).toUpperCase();
  if (!s) return '';
  if (s.includes('PHD') || s.includes('DOCTOR')) return 'Doctoral';
  if (s.includes('MASTER')) return 'Master';
  if (s.includes('BACHELOR') || s.includes('HONOUR') || s.includes('UNDERGRAD')) return 'Bachelor';
  if (s.includes('JUNIOR')) return 'Junior High';
  if (s.includes('ELEMENTARY') || s.includes('PRIMARY')) return 'Elementary School';
  if (s.includes('HIGH') || s.includes('SECONDARY') || s.includes('DIPLOMA')) return 'High School';
  return cleanVal(status);
}

function mapInstitutionTypeLabel(status?: string | null, schoolName?: string | null): string {
  const s = `${cleanVal(status)} ${cleanVal(schoolName)}`.toUpperCase();
  if (!cleanVal(status) && !cleanVal(schoolName)) return '';
  if (s.includes('PHD') || s.includes('DOCTOR') || s.includes('MASTER') || s.includes('BACHELOR') || s.includes('UNIVERSITY') || s.includes('COLLEGE')) {
    return 'University';
  }
  if (s.includes('JUNIOR')) return 'Junior High';
  if (s.includes('ELEMENTARY') || s.includes('PRIMARY')) return 'Elementary School';
  if (s.includes('VOCATIONAL') || s.includes('TECHNICAL')) return 'Vocational School';
  if (s.includes('HIGH') || s.includes('SECONDARY') || s.includes('SCHOOL')) return 'High School';
  return '';
}

function deduplicateProvinceCity(province?: string | null, city?: string | null): string {
  const parts = [cleanVal(province), cleanVal(city)].filter(Boolean);
  const unique: string[] = [];
  for (const p of parts) {
    if (!unique.some((u) => u.toUpperCase() === p.toUpperCase())) {
      unique.push(p);
    }
  }
  return unique.join(', ');
}

function deriveBirthCity(placeOfBirth?: string | null, fallbackCity?: string | null): string {
  const raw = cleanVal(placeOfBirth);
  if (!raw) return cleanVal(fallbackCity);
  if (raw.includes('/')) {
    const first = cleanVal(raw.split('/')[0]);
    return first || raw;
  }
  if (raw.includes(',')) {
    const first = cleanVal(raw.split(',')[0]);
    return first || raw;
  }
  return raw;
}

export async function generateFilledPortfolioApplicationPdf(
  input: PortfolioApplicationPdfInput
): Promise<Uint8Array> {
  const templateBytes = loadTemplatePdfBytes();
  const pdfDoc = await PDFDocument.load(templateBytes);
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const pages = pdfDoc.getPages();

  const p1 = pages[0];
  const p2 = pages[1];
  const p3 = pages[2];
  const p4 = pages[3];
  const p5 = pages[4];

  const L_X0 = 163.2;
  const L_X1 = 292.3;
  const R_X0 = 421.1;
  const R_X1 = 550.2;
  const FULL_X0 = 163.2;
  const FULL_X1 = 550.2;

  const YES_L = 168.6;
  const NO_L = 216.1;
  const YES_R = 426.6;
  const NO_R = 474.0;

  const resolvedCountry = cleanVal(input.country) || cleanVal(input.addressCountry);
  const resolvedNationality = cleanVal(input.nationality) || resolvedCountry;
  const resolvedNativeLang =
    cleanVal(input.nativeLanguage) ||
    inferNativeLanguageUppercase(
      input.nationality,
      input.country,
      input.addressCountry,
      input.placeOfBirth
    );
  const resolvedCityOfBirth = deriveBirthCity(input.placeOfBirth, input.addressCity);
  const resolvedProvinceCity = deduplicateProvinceCity(input.addressProvince, input.addressCity);
  const studentInChina = cleanVal(input.studentInChina).toLowerCase() === 'yes';

  // ==================== PAGE 1 ====================
  if (p1) {
    // Student Profile Photo (top-right placeholder area: 35x45mm ratio box covering placeholder text)
    if (input.studentPhotoBuffer && input.studentPhotoBuffer.length > 0) {
      try {
        const normalizedPhoto = ensureWhiteBackgroundPhotoBuffer(input.studentPhotoBuffer);
        const isPng = normalizedPhoto
          .subarray(0, 4)
          .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
        const embeddedPhoto = isPng
          ? await pdfDoc.embedPng(normalizedPhoto)
          : await pdfDoc.embedJpg(normalizedPhoto);

        // Cover existing placeholder text cleanly before placing the portrait
        p1.drawRectangle({
          x: 444,
          y: 762,
          width: 110,
          height: 44,
          color: rgb(1, 1, 1),
        });

        const boxX = 496;
        const boxY = 746.5;
        const boxW = 54;
        const boxH = 69.5;
        const dims = embeddedPhoto.scaleToFit(boxW - 2, boxH - 2);
        const drawX = boxX + (boxW - dims.width) / 2;
        const drawY = boxY + (boxH - dims.height) / 2;

        p1.drawImage(embeddedPhoto, {
          x: drawX,
          y: drawY,
          width: dims.width,
          height: dims.height,
        });
        p1.drawRectangle({
          x: boxX,
          y: boxY,
          width: boxW,
          height: boxH,
          borderColor: rgb(0.8, 0.84, 0.89),
          borderWidth: 0.6,
        });
      } catch {
        // Leave placeholder if unreadable image buffer
      }
    }

    // Header Nationality (Intake left blank as not in portfolio)
    drawCellText(p1, font, resolvedNationality, 147.8, 292.3, 693.8, 719.2);

    // 01 Personal Information
    drawCellText(p1, font, input.givenName, L_X0, L_X1, 629.3, 654.5);
    drawCellText(p1, font, input.surname, R_X0, R_X1, 629.3, 654.5);

    // Row 604..629.3: Chinese Name (blank) | Gender
    drawCellText(p1, font, input.gender, R_X0, R_X1, 604.0, 629.3);

    // Row 578.8..604.0: Date of Birth | Marital Status
    drawCellText(p1, font, input.dateOfBirth, L_X0, L_X1, 578.8, 604.0);
    drawCellText(p1, font, input.maritalStatus, R_X0, R_X1, 578.8, 604.0);

    // Row 553.5..578.8: Country of Birth | City of Birth
    drawCellText(p1, font, resolvedCountry, L_X0, L_X1, 553.5, 578.8);
    drawCellText(p1, font, resolvedCityOfBirth, R_X0, R_X1, 553.5, 578.8);

    // Row 528.3..553.5: Native Language | Religion
    drawCellText(p1, font, resolvedNativeLang, L_X0, L_X1, 528.3, 553.5);
    drawCellText(p1, font, input.religion, R_X0, R_X1, 528.3, 553.5);

    // Row 502.9..528.3: Current Occupation | Occupation Other (blank)
    drawCellText(p1, font, input.currentOccupation, L_X0, L_X1, 502.9, 528.3);

    // Row 452.3..477.7: Email | Mobile
    drawCellText(p1, font, input.email, L_X0, L_X1, 452.3, 477.7);
    drawCellText(p1, font, input.phone, R_X0, R_X1, 452.3, 477.7);

    // 02 Passport Information
    drawCellText(p1, font, input.passportNumber, L_X0, L_X1, 399.4, 424.6);
    if (cleanVal(input.passportNumber)) {
      drawCellText(p1, font, 'ORDINARY', R_X0, R_X1, 399.4, 424.6);
    }
    // Passport Issue Date (right column; Issuing Authority left blank)
    drawCellText(p1, font, input.passportIssueDate, R_X0, R_X1, 374.0, 399.4);
    // Passport Expiry Date (left column; Old Passport blank)
    drawCellText(p1, font, input.passportExpiryDate, L_X0, L_X1, 348.8, 374.0);

    // 03 Address Information -> HOME ADDRESS (Permanent)
    drawCellText(p1, font, input.addressCountry || resolvedCountry, L_X0, L_X1, 243.9, 269.2);
    drawCellText(p1, font, resolvedProvinceCity, R_X0, R_X1, 243.9, 269.2);
    drawCellText(p1, font, input.address, FULL_X0, FULL_X1, 218.7, 243.9);
    drawCellText(p1, font, input.addressZip, L_X0, L_X1, 193.4, 218.7);
    drawCellText(p1, font, input.phone, R_X0, R_X1, 193.4, 218.7);
    drawCellText(p1, font, input.email, FULL_X0, FULL_X1, 167.9, 193.4);

    // CURRENT ADDRESS (Where you live now): populate from permanent home address when student is not in China;
    // when student is in China, populate China study institution if present so we don't mislabel home address as China address.
    if (!studentInChina) {
      drawCellText(p1, font, input.addressCountry || resolvedCountry, L_X0, L_X1, 120.7, 146.0);
      drawCellText(p1, font, resolvedProvinceCity, R_X0, R_X1, 120.7, 146.0);
      drawCellText(p1, font, input.address, FULL_X0, FULL_X1, 95.5, 120.7);
      drawCellText(p1, font, input.addressZip, L_X0, L_X1, 70.2, 95.5);
      drawCellText(p1, font, input.phone, R_X0, R_X1, 70.2, 95.5);
      drawCellText(p1, font, input.email, FULL_X0, FULL_X1, 46.2, 70.2);
    } else if (cleanVal(input.chineseStudyCertificate?.universityName)) {
      drawCellText(p1, font, 'CHINA', L_X0, L_X1, 120.7, 146.0);
      drawCellText(p1, font, input.chineseStudyCertificate?.universityName, FULL_X0, FULL_X1, 95.5, 120.7);
      drawCellText(p1, font, input.phone, R_X0, R_X1, 70.2, 95.5);
      drawCellText(p1, font, input.email, FULL_X0, FULL_X1, 46.2, 70.2);
    }
  }

  // ==================== PAGE 2 ====================
  const father = input.familyMembers?.[0];
  const mother = input.familyMembers?.[1];
  const sponsorRelation = cleanVal(input.financialSupport?.relation || 'FATHER').toUpperCase();
  const eduList = Array.isArray(input.educationHistory) ? input.educationHistory : [];

  if (p2) {
    // 04 Family Members -> MEMBER 1 (Father)
    if (father && (cleanVal(father.name) || cleanVal(father.idOrPassportNumber) || cleanVal(father.dateOfBirth))) {
      drawCellText(p2, font, father.name, L_X0, L_X1, 716.6, 741.8);
      drawCellText(p2, font, father.relation || 'FATHER', R_X0, R_X1, 716.6, 741.8);
      drawCellText(p2, font, father.idOrPassportNumber, R_X0, R_X1, 691.3, 716.6);
      drawCellText(p2, font, father.dateOfBirth, L_X0, L_X1, 666.0, 691.3);
      drawCellText(p2, font, father.occupation, R_X0, R_X1, 666.0, 691.3);
      drawCellText(p2, font, father.organization, L_X0, L_X1, 640.8, 666.0);
      drawCellText(p2, font, father.phone || input.phone, R_X0, R_X1, 615.5, 640.8);
      drawCellText(p2, font, father.email || input.email, FULL_X0, FULL_X1, 590.3, 615.5);
      drawCellText(p2, font, father.address || input.address, FULL_X0, FULL_X1, 564.9, 590.3);

      const fatherIsSponsor = sponsorRelation !== 'MOTHER';
      drawYesNoCheckbox(p2, fatherIsSponsor, YES_L, NO_L, 548.3); // Guarantor
      drawYesNoCheckbox(p2, fatherIsSponsor, YES_R, NO_R, 548.3); // Financial Sponsor
      drawYesNoCheckbox(p2, true, YES_L, NO_L, 523.0); // Emergency Contact (Home)
      drawYesNoCheckbox(p2, false, YES_R, NO_R, 523.0); // Emergency Contact (China)
    }

    // 04 Family Members -> MEMBER 2 (Mother)
    if (mother && (cleanVal(mother.name) || cleanVal(mother.idOrPassportNumber) || cleanVal(mother.dateOfBirth))) {
      drawCellText(p2, font, mother.name, L_X0, L_X1, 467.0, 492.3);
      drawCellText(p2, font, mother.relation || 'MOTHER', R_X0, R_X1, 467.0, 492.3);
      drawCellText(p2, font, mother.idOrPassportNumber, R_X0, R_X1, 441.8, 467.0);
      drawCellText(p2, font, mother.dateOfBirth, L_X0, L_X1, 416.5, 441.8);
      drawCellText(p2, font, mother.occupation, R_X0, R_X1, 416.5, 441.8);
      drawCellText(p2, font, mother.organization, L_X0, L_X1, 391.3, 416.5);
      drawCellText(p2, font, mother.phone || father?.phone || input.phone, R_X0, R_X1, 365.9, 391.3);
      drawCellText(p2, font, mother.email || father?.email || input.email, FULL_X0, FULL_X1, 340.7, 365.9);
      drawCellText(p2, font, mother.address || father?.address || input.address, FULL_X0, FULL_X1, 315.4, 340.7);

      const motherIsSponsor = sponsorRelation === 'MOTHER';
      drawYesNoCheckbox(p2, motherIsSponsor, YES_L, NO_L, 298.9); // Guarantor
      drawYesNoCheckbox(p2, motherIsSponsor, YES_R, NO_R, 298.9); // Financial Sponsor
      drawYesNoCheckbox(p2, true, YES_L, NO_L, 273.5); // Emergency Contact (Home)
      drawYesNoCheckbox(p2, false, YES_R, NO_R, 273.5); // Emergency Contact (China)
    }

    // 05 Education Background -> EDUCATION 1 (Highest education)
    const edu1 = eduList[0];
    if (edu1 && (cleanVal(edu1.universityName) || cleanVal(edu1.studyDuration) || cleanVal(edu1.major))) {
      const { startDate, endDate } = parseDurationDates(edu1.studyDuration);
      drawCellText(p2, font, edu1.universityName, L_X0, L_X1, 193.2, 218.4);
      drawCellText(p2, font, edu1.major, L_X0, L_X1, 167.9, 193.2);
      drawCellText(p2, font, edu1.diplomaReceived, R_X0, R_X1, 167.9, 193.2);
      drawCellText(p2, font, startDate, L_X0, L_X1, 142.7, 167.9);
      drawCellText(p2, font, endDate, R_X0, R_X1, 142.7, 167.9);
      drawCellText(p2, font, mapStudiedAsLabel(edu1.educationStatus), R_X0, R_X1, 76.3, 117.4);
      drawCellText(
        p2,
        font,
        mapInstitutionTypeLabel(edu1.educationStatus, edu1.universityName),
        L_X0,
        L_X1,
        48.6,
        76.3
      );
    }
  }

  // ==================== PAGE 3 ====================
  if (p3) {
    // EDUCATION 2
    const edu2 = eduList[1];
    if (edu2 && (cleanVal(edu2.universityName) || cleanVal(edu2.studyDuration) || cleanVal(edu2.major))) {
      const { startDate, endDate } = parseDurationDates(edu2.studyDuration);
      drawCellText(p3, font, edu2.universityName, L_X0, L_X1, 715.6, 740.8);
      drawCellText(p3, font, edu2.major, L_X0, L_X1, 690.3, 715.6);
      drawCellText(p3, font, edu2.diplomaReceived, R_X0, R_X1, 690.3, 715.6);
      drawCellText(p3, font, startDate, L_X0, L_X1, 665.0, 690.3);
      drawCellText(p3, font, endDate, R_X0, R_X1, 665.0, 690.3);
      drawCellText(p3, font, mapStudiedAsLabel(edu2.educationStatus), R_X0, R_X1, 598.7, 639.8);
      drawCellText(
        p3,
        font,
        mapInstitutionTypeLabel(edu2.educationStatus, edu2.universityName),
        L_X0,
        L_X1,
        557.5,
        598.7
      );
    }

    // EDUCATION 3
    const edu3 = eduList[2];
    if (edu3 && (cleanVal(edu3.universityName) || cleanVal(edu3.studyDuration) || cleanVal(edu3.major))) {
      const { startDate, endDate } = parseDurationDates(edu3.studyDuration);
      drawCellText(p3, font, edu3.universityName, L_X0, L_X1, 484.9, 510.2);
      drawCellText(p3, font, edu3.major, L_X0, L_X1, 459.6, 484.9);
      drawCellText(p3, font, edu3.diplomaReceived, R_X0, R_X1, 459.6, 484.9);
      drawCellText(p3, font, startDate, L_X0, L_X1, 434.4, 459.6);
      drawCellText(p3, font, endDate, R_X0, R_X1, 434.4, 459.6);
      drawCellText(p3, font, mapStudiedAsLabel(edu3.educationStatus), R_X0, R_X1, 367.9, 409.0);
      drawCellText(
        p3,
        font,
        mapInstitutionTypeLabel(edu3.educationStatus, edu3.universityName),
        L_X0,
        L_X1,
        326.8,
        367.9
      );
    }

    // 06 Language Proficiency -> ENGLISH & CERTIFICATE 1
    const eng = input.englishProficiency;
    const hasEng = Boolean(
      eng &&
        (eng.detected ||
          cleanVal(eng.overallScore) ||
          cleanVal(eng.testType) ||
          cleanVal(eng.certificateNumber))
    );
    if (hasEng && eng) {
      const level =
        cleanVal(eng.cefrLevel) ||
        (cleanVal(eng.testType).toUpperCase() === 'MOI' ? 'Advanced' : 'Intermediate');
      drawCellText(p3, font, level, L_X0, L_X1, 221.7, 255.1);

      const testType = cleanVal(eng.testType).toUpperCase();
      if (testType && testType !== 'IELTS' && testType !== 'TOEFL') {
        const extra = [
          cleanVal(eng.testName) || testType,
          cleanVal(eng.overallScore) ? `Score: ${cleanVal(eng.overallScore)}` : '',
          cleanVal(eng.certificateNumber) ? `No: ${cleanVal(eng.certificateNumber)}` : '',
        ]
          .filter(Boolean)
          .join(' | ');
        drawCellText(p3, font, extra, R_X0, R_X1, 221.7, 255.1);
      }

      drawCellText(p3, font, eng.testType, L_X0, L_X1, 174.6, 199.8);
      drawCellText(p3, font, eng.testDate, R_X0, R_X1, 174.6, 199.8);
      drawCellText(p3, font, eng.overallScore, L_X0, L_X1, 149.3, 174.6);
      drawCellText(p3, font, eng.cefrLevel || eng.overallScore, R_X0, R_X1, 149.3, 174.6);
      drawCellText(p3, font, eng.subscores?.reading, L_X0, L_X1, 124.1, 149.3);
      drawCellText(p3, font, eng.subscores?.writing, R_X0, R_X1, 124.1, 149.3);
      drawCellText(p3, font, eng.subscores?.listening, L_X0, L_X1, 98.6, 124.1);
      drawCellText(p3, font, eng.subscores?.speaking, R_X0, R_X1, 98.6, 124.1);
    }

    // 06 CHINESE header row on Page 3
    if (input.chineseStudyCertificate?.detected || cleanVal(input.chineseStudyCertificate?.universityName)) {
      drawCellText(p3, font, 'Intermediate', L_X0, L_X1, 51.4, 76.6);
    }
  }

  // ==================== PAGE 4 ====================
  if (p4) {
    // 06 CHINESE -> Learning Institution / Start / End
    const cStudy = input.chineseStudyCertificate;
    if (cStudy && (cStudy.detected || cleanVal(cStudy.universityName))) {
      const parsedDur = parseDurationDates(cStudy.studyDuration);
      const start = cleanVal(cStudy.enrollmentDate) || parsedDur.startDate;
      const end = cleanVal(cStudy.expectedGraduationDate) || parsedDur.endDate;
      drawCellText(p4, font, cStudy.universityName, L_X0, L_X1, 654.0, 679.2);
      drawCellText(p4, font, start, R_X0, R_X1, 654.0, 679.2);
      drawCellText(p4, font, end, L_X0, L_X1, 628.5, 654.0);
    }

    // 07 Work Experience (only if present in portfolio)
    const w0 = Array.isArray(input.workExperience) ? input.workExperience[0] : undefined;
    if (w0 && (cleanVal(w0.company) || cleanVal(w0.position) || cleanVal(w0.duration))) {
      const { startDate, endDate } = parseDurationDates(w0.duration);
      drawCellText(p4, font, w0.company, L_X0, L_X1, 509.7, 534.9);
      drawCellText(p4, font, w0.position || w0.workEngaged, R_X0, R_X1, 509.7, 534.9);
      drawCellText(p4, font, startDate, R_X0, R_X1, 433.9, 459.1);
      drawCellText(p4, font, endDate, L_X0, L_X1, 408.5, 433.9);
    }

    // 08 Immigration Information (left blank — not stored in student portfolio)

    // 09 Visa Information (only if student has Chinese Visa record in portfolio)
    const visa = input.chineseVisa;
    if (visa && (visa.detected || cleanVal(visa.visaNumber) || cleanVal(visa.visaType))) {
      drawCellText(p4, font, visa.visaNumber, L_X0, L_X1, 124.3, 149.6);
      drawCellText(p4, font, visa.visaType, R_X0, R_X1, 124.3, 149.6);
      if (cleanVal(visa.visaType) || cleanVal(visa.visaNumber)) {
        drawCellText(p4, font, 'Study', L_X0, L_X1, 99.0, 124.3);
      }
      drawCellText(p4, font, visa.issuingPlace || visa.issuingAuthority, R_X0, R_X1, 99.0, 124.3);
      drawCellText(p4, font, visa.issueDate, L_X0, L_X1, 73.6, 99.0);
      drawCellText(p4, font, visa.expiryDate, R_X0, R_X1, 73.6, 99.0);
    }
  }

  // ==================== PAGE 5 ====================
  if (p5) {
    // 10 Criminal Record left blank ("Leave blank if none")

    // 11 Health Information
    const phys = cleanVal(input.physicalStatus);
    if (phys) {
      drawCellText(p5, font, phys, L_X0, L_X1, 644.8, 678.0);
      if (/healthy|good|normal|fit/i.test(phys)) {
        drawYesNoCheckbox(p5, false, YES_R, NO_R, 657.4); // Has particular diseases? -> No
        drawYesNoCheckbox(p5, false, YES_L, NO_L, 628.3); // Medical History? -> No
        drawYesNoCheckbox(p5, false, YES_R, NO_R, 628.3); // Allergy? -> No
      }
    }

    const hasMedicalDoc = Boolean(
      input.hasMedicalDoc || input.documentValidity?.some((d) => d.docKind === 'medical')
    );
    const hasNonCriminalDoc = Boolean(
      input.hasNonCriminalDoc || input.documentValidity?.some((d) => d.docKind === 'non_criminal')
    );

    if (hasMedicalDoc) {
      drawYesNoCheckbox(p5, true, YES_L, NO_L, 577.7); // Has physical exam form? -> Yes
    }
    if (hasNonCriminalDoc) {
      drawYesNoCheckbox(p5, true, YES_R, NO_R, 577.7); // Has non-criminal record? -> Yes
    }

    // Declaration Date
    const dateStr =
      cleanVal(input.todayIsoDate) || new Date().toISOString().slice(0, 10);
    p5.drawText(dateStr, {
      x: 428,
      y: 454,
      size: 9.5,
      font,
      color: rgb(0.08, 0.11, 0.18),
    });
  }

  return pdfDoc.save();
}
