import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { PNG } from 'pngjs';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { generateFilledPortfolioApplicationPdf } from '../server/portfolioApplicationPdf';

function createSyntheticPortraitPng(): Buffer {
  const png = new PNG({ width: 120, height: 150 });
  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) {
      const idx = (png.width * y + x) << 2;
      png.data[idx] = 240;
      png.data[idx + 1] = 240;
      png.data[idx + 2] = 240;
      png.data[idx + 3] = 255;
    }
  }
  return PNG.sync.write(png);
}

async function extractPageTexts(pdfBytes: Uint8Array): Promise<
  Array<{
    pageNumber: number;
    fullText: string;
    items: Array<{ str: string; x: number; y: number }>;
  }>
> {
  const loadingTask = pdfjsLib.getDocument({ data: pdfBytes, useWorkerFetch: false });
  const doc = await loadingTask.promise;
  const result: Array<{
    pageNumber: number;
    fullText: string;
    items: Array<{ str: string; x: number; y: number }>;
  }> = [];

  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const items: Array<{ str: string; x: number; y: number }> = [];
    for (const item of content.items) {
      if ('str' in item && item.str.trim()) {
        items.push({
          str: item.str,
          x: item.transform[4],
          y: item.transform[5],
        });
      }
    }
    result.push({
      pageNumber: p,
      fullText: items.map((i) => i.str).join(' '),
      items,
    });
  }
  return result;
}

describe('Portfolio Application Form PDF Autofill', () => {
  it('fills all 5 pages cleanly with portfolio A-Z fields, photo, and exact coordinates', async () => {
    const photoBuffer = createSyntheticPortraitPng();
    const pdfBytes = await generateFilledPortfolioApplicationPdf({
      fullName: 'RABIZADEH SARA',
      surname: 'RABIZADEH',
      givenName: 'SARA',
      gender: 'FEMALE',
      religion: 'ISLAM',
      maritalStatus: 'SINGLE',
      dateOfBirth: '2003-11-11',
      placeOfBirth: 'SARI/IRN',
      nationality: 'IRANIAN',
      country: 'IRAN',
      nativeLanguage: 'PERSIAN',
      currentOccupation: 'STUDENT',
      drugHistory: 'NO',
      physicalStatus: 'HEALTHY',
      studentInChina: 'no',
      address: 'NO.21, BANDEHVAR ST, BEHSHAHR TOWN, MAZANDARAN',
      addressCountry: 'IRAN',
      addressProvince: 'MAZANDARAN',
      addressCity: 'SARI',
      addressZip: '4851917711',
      email: 'sararabizadeh@eduimail.com',
      phone: '+989124546310',
      passportNumber: 'R73706971',
      passportIssueDate: '2025-08-23',
      passportExpiryDate: '2030-08-23',
      familyMembers: [
        {
          relation: 'FATHER',
          name: 'ALI RABIZADEH',
          idOrPassportNumber: '2091234567',
          dateOfBirth: '1970-05-10',
          occupation: 'ENGINEER',
          organization: 'MAZANDARAN POWER CO',
          phone: '+989121112233',
          email: 'ali.rabizadeh@eduimail.com',
          address: 'NO.21, BANDEHVAR ST, BEHSHAHR',
        },
        {
          relation: 'MOTHER',
          name: 'MARYAM KARIMI',
          idOrPassportNumber: '2097654321',
          dateOfBirth: '1975-09-20',
          occupation: 'TEACHER',
          organization: 'SARI HIGH SCHOOL',
          phone: '+989124445566',
          email: 'maryam.karimi@eduimail.com',
          address: 'NO.21, BANDEHVAR ST, BEHSHAHR',
        },
      ],
      financialSupport: {
        relation: 'FATHER',
        supporterName: 'ALI RABIZADEH',
        occupation: 'ENGINEER',
        workUnit: 'MAZANDARAN POWER CO',
        phone: '+989121112233',
        email: 'ali.rabizadeh@eduimail.com',
        address: 'NO.21, BANDEHVAR ST, BEHSHAHR',
      },
      educationHistory: [
        {
          universityName: 'TEHRAN TECHNICAL INSTITUTE',
          studyDuration: '2019-09-01 to 2022-06-30',
          major: 'INTERIOR ARCHITECTURE',
          educationStatus: 'SENIOR HIGH',
          diplomaReceived: 'HIGH SCHOOL DIPLOMA',
        },
        {
          universityName: 'SARI JUNIOR HIGH SCHOOL',
          studyDuration: '2016-09-01 to 2019-06-30',
          major: 'GENERAL',
          educationStatus: 'JUNIOR HIGH',
          diplomaReceived: 'JUNIOR HIGH CERTIFICATE',
        },
      ],
      englishProficiency: {
        detected: true,
        testType: 'IELTS',
        testName: 'IELTS Academic',
        testDate: '2025-10-12',
        overallScore: '6.5',
        cefrLevel: 'B2',
        subscores: {
          listening: '6.5',
          reading: '7.0',
          writing: '6.0',
          speaking: '6.5',
        },
      },
      chineseStudyCertificate: {
        detected: true,
        universityName: 'ZHEJIANG UNIVERSITY',
        major: 'CHINESE LANGUAGE',
        studyDuration: '2024-09-01 to 2025-07-01',
      },
      workExperience: [
        {
          duration: '2022-08-01 to 2024-05-01',
          company: 'PARS DESIGN STUDIO',
          position: 'JUNIOR DESIGNER',
        },
      ],
      chineseVisa: {
        detected: true,
        visaNumber: 'E12345678',
        visaType: 'X1',
        issuingPlace: 'TEHRAN',
        issueDate: '2024-08-15',
        expiryDate: '2025-07-15',
      },
      hasMedicalDoc: true,
      hasNonCriminalDoc: true,
      studentPhotoBuffer: photoBuffer,
      todayIsoDate: '2026-12-17',
    });

    const loaded = await PDFDocument.load(pdfBytes);
    expect(loaded.getPageCount()).toBe(5);
    const p1Size = loaded.getPage(0).getSize();
    expect(Math.round(p1Size.width)).toBe(595);
    expect(Math.round(p1Size.height)).toBe(842);

    const pages = await extractPageTexts(pdfBytes);
    expect(pages).toHaveLength(5);

    // Page 1 assertions + coordinate checks
    const p1 = pages[0];
    expect(p1.fullText).toContain('IRANIAN');
    expect(p1.fullText).toContain('SARA');
    expect(p1.fullText).toContain('RABIZADEH');
    expect(p1.fullText).toContain('2003-11-11');
    expect(p1.fullText).toContain('PERSIAN');
    expect(p1.fullText).toContain('R73706971');
    expect(p1.fullText).toContain('ORDINARY');
    expect(p1.fullText).toContain('2025-08-23');
    expect(p1.fullText).toContain('2030-08-23');
    expect(p1.fullText).toContain('sararabizadeh@eduimail.com');
    expect(p1.fullText).toContain('+989124546310');
    expect(p1.fullText).toContain('4851917711');

    const givenNameItem = p1.items.find((i) => i.str === 'SARA');
    expect(givenNameItem).toBeDefined();
    expect(givenNameItem!.x).toBeGreaterThanOrEqual(163);
    expect(givenNameItem!.x).toBeLessThanOrEqual(292);
    expect(givenNameItem!.y).toBeGreaterThanOrEqual(629);
    expect(givenNameItem!.y).toBeLessThanOrEqual(655);

    // Page 2 assertions
    const p2 = pages[1];
    expect(p2.fullText).toContain('ALI RABIZADEH');
    expect(p2.fullText).toContain('ENGINEER');
    expect(p2.fullText).toContain('MARYAM KARIMI');
    expect(p2.fullText).toContain('TEACHER');
    expect(p2.fullText).toContain('TEHRAN TECHNICAL INSTITUTE');
    expect(p2.fullText).toContain('INTERIOR ARCHITECTURE');
    expect(p2.fullText).toContain('2019-09-01');
    expect(p2.fullText).toContain('2022-06-30');
    expect(p2.fullText).toContain('High School');

    // Page 3 assertions
    const p3 = pages[2];
    expect(p3.fullText).toContain('SARI JUNIOR HIGH SCHOOL');
    expect(p3.fullText).toContain('2016-09-01');
    expect(p3.fullText).toContain('2019-06-30');
    expect(p3.fullText).toContain('IELTS');
    expect(p3.fullText).toContain('2025-10-12');
    expect(p3.fullText).toContain('6.5');
    expect(p3.fullText).toContain('B2');
    expect(p3.fullText).toContain('Intermediate');

    // Page 4 assertions
    const p4 = pages[3];
    expect(p4.fullText).toContain('ZHEJIANG UNIVERSITY');
    expect(p4.fullText).toContain('2024-09-01');
    expect(p4.fullText).toContain('2025-07-01');
    expect(p4.fullText).toContain('PARS DESIGN STUDIO');
    expect(p4.fullText).toContain('JUNIOR DESIGNER');
    expect(p4.fullText).toContain('E12345678');
    expect(p4.fullText).toContain('X1');

    // Page 5 assertions
    const p5 = pages[4];
    expect(p5.fullText).toContain('HEALTHY');
    expect(p5.fullText).toContain('2026-12-17');
  });

  it('handles sparse student data and non-WinAnsi characters safely without throwing', async () => {
    const pdfBytes = await generateFilledPortfolioApplicationPdf({
      surname: 'ABUDAIA',
      givenName: 'EISA ASHOUR',
      nationality: 'BRASILEIRO(A)',
      country: 'BRAZIL',
      placeOfBirth: 'TRIPOLI/LBY — 中文测试',
      studentInChina: 'no',
      todayIsoDate: '2026-12-17',
    });

    const loaded = await PDFDocument.load(pdfBytes);
    expect(loaded.getPageCount()).toBe(5);

    const pages = await extractPageTexts(pdfBytes);
    // Native language inferred automatically from country/nationality when omitted
    expect(pages[0].fullText).toContain('PORTUGUESE');
    expect(pages[0].fullText).toContain('EISA ASHOUR');
    expect(pages[0].fullText).toContain('ABUDAIA');
    expect(pages[4].fullText).toContain('2026-12-17');
  });
});
