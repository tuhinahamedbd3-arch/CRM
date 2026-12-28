import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import {
  createEmptyStudentFillContext,
  parseDocxFormStructure,
  renderFilledOfflineFormBuffer,
  resolveOfflineFormValuesForStudent,
} from '../server/offlineFormEngine';

const SHANDONG_DOCX_PATH = path.resolve(
  process.cwd(),
  'src/tests/fixtures/docx/shandong_resume.docx'
);

function extractTableRowTexts(docXml: string): string[][] {
  const tblMatch = docXml.match(/<w:tbl\b[\s\S]*?<\/w:tbl>/);
  if (!tblMatch) return [];
  const trs = Array.from(tblMatch[0].matchAll(/<w:tr\b[\s\S]*?<\/w:tr>/g)).map((m) => m[0]);
  return trs.map((tr) =>
    Array.from(tr.matchAll(/<w:tc\b[\s\S]*?<\/w:tc>/g)).map((tc) =>
      tc[0]
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    )
  );
}

function extractTableRowParagraphs(docXml: string): string[][][] {
  const tblMatch = docXml.match(/<w:tbl\b[\s\S]*?<\/w:tbl>/);
  if (!tblMatch) return [];
  const trs = Array.from(tblMatch[0].matchAll(/<w:tr\b[\s\S]*?<\/w:tr>/g)).map((m) => m[0]);
  return trs.map((tr) =>
    Array.from(tr.matchAll(/<w:tc\b[\s\S]*?<\/w:tc>/g)).map((tc) =>
      Array.from(tc[0].matchAll(/<w:p\b[\s\S]*?<\/w:p>/g)).map((p) =>
        p[0]
          .replace(/<[^>]+>/g, '')
          .replace(/\s+/g, ' ')
          .trim()
      )
    )
  );
}

describe('Shandong University of Technology .docx Resume Autofill', () => {
  it('maps every template cell strictly, preserves the university crest, and pairs resume timeline columns', async () => {
    const buf = fs.readFileSync(SHANDONG_DOCX_PATH);
    const parsed = await parseDocxFormStructure(buf);

    expect(parsed.suggestedSlots.some((s) => s.mappedFieldKey === 'studentPhoto')).toBe(false);

    const byLoc = new Map(parsed.suggestedSlots.map((s) => [s.docxLocator, s.mappedFieldKey]));
    expect(byLoc.get('t:0:r:1:c:1')).toBe('fullName');
    expect(byLoc.get('t:0:r:1:c:3')).toBe('dateOfBirth');
    expect(byLoc.get('t:0:r:1:c:5')).toBe('seniorHighStatus');
    expect(byLoc.get('t:0:r:2:c:1')).toBe('nationality');
    expect(byLoc.get('t:0:r:2:c:3')).toBe('placeOfBirth');
    expect(byLoc.get('t:0:r:2:c:5')).toBe('finalDegreeDate');
    expect(byLoc.get('t:0:r:3:c:1')).toBe('passportNumber');
    expect(byLoc.get('t:0:r:3:c:3')).toBe('email');
    expect(byLoc.get('t:0:r:3:c:5')).toBe('phone');
    expect(byLoc.get('t:0:r:4:c:1:p:0')).toBe('fatherName');
    expect(byLoc.get('t:0:r:4:c:1:p:1')).toBe('motherName');
    expect(byLoc.get('t:0:r:5:c:1')).toBe('address');
    expect(byLoc.get('t:0:r:5:c:3')).toBe('fatherPhone');
    expect(byLoc.get('t:0:r:6:c:3')).toBe('motherPhone');
    expect(byLoc.get('t:0:r:7:c:1')).toBe('fatherOccupation');
    expect(byLoc.get('t:0:r:7:c:3')).toBe('motherOccupation');
    expect(byLoc.get('t:0:r:8:c:1')).toBe('englishLevel');
    expect(byLoc.get('t:0:r:8:c:3')).toBe('maritalStatus');
    expect(byLoc.get('t:0:r:8:c:5')).toBe('physicalStatus');
    expect(byLoc.get('t:0:r:11:c:0')).toBe('resume1Duration');
    expect(byLoc.get('t:0:r:11:c:1')).toBe('resume1Institution');
    expect(byLoc.get('t:0:r:12:c:0')).toBe('resume2Duration');
    expect(byLoc.get('t:0:r:12:c:1')).toBe('resume2Institution');
    expect(byLoc.get('t:0:r:13:c:0')).toBe('resume3Duration');
    expect(byLoc.get('t:0:r:13:c:1')).toBe('resume3Institution');
  });

  it('fills populated student records into exact cells without overwriting the top crest or spilling father fields into mother cells', async () => {
    const buf = fs.readFileSync(SHANDONG_DOCX_PATH);
    const parsed = await parseDocxFormStructure(buf);

    const ctx = createEmptyStudentFillContext('Shandong University of Technology');
    ctx.fullName = 'RABIZADEH SARA';
    ctx.passportNumber = 'R73706971';
    ctx.nationality = 'IRANIAN';
    ctx.placeOfBirth = 'SARI';
    ctx.dateOfBirth = '2003-11-11';
    ctx.phone = '+989124546310';
    ctx.email = 'sararabizadeh@eduimail.com';
    ctx.address = 'NO. 12 ENGHELAB ST, SARI';
    ctx.profileExt.maritalStatus = 'SINGLE';
    ctx.profileExt.physicalStatus = 'HEALTHY';
    ctx.profileExt.englishProficiency = {
      detected: true,
      testType: 'OTHER',
      testName: 'EF SET',
      overallScore: '69',
      testDate: '',
      subscores: {},
    };
    ctx.profileExt.educationHistory = [
      {
        universityName: 'MOHAMMAD SADEGH HIGH SCHOOL',
        studyDuration: '2019-09-01 TO 2022-06-30',
        major: '',
        educationStatus: 'HIGH SCHOOL',
      },
      {
        universityName: 'MOHAMMAD SADEGH JUNIOR HIGH',
        studyDuration: '2016-09-01 TO 2019-06-30',
        major: '',
        educationStatus: 'JUNIOR HIGH',
      },
    ];
    ctx.profileExt.workExperience = [
      {
        duration: '2022-08-01 TO 2024-05-30',
        company: 'SARI TECH LAB',
        workEngaged: 'ASSISTANT',
        position: 'INTERN',
      },
    ];
    ctx.profileExt.familyMembers = [
      {
        relation: 'FATHER',
        name: 'ALI RABIZADEH',
        occupation: 'RETIRED',
        organization: '',
        dateOfBirth: '',
        idOrPassportNumber: '',
        phone: '+989111234567',
        email: '',
        address: '',
      },
      {
        relation: 'MOTHER',
        name: 'ZAHRA AHMADI',
        occupation: 'HOUSEWIFE',
        organization: '',
        dateOfBirth: '',
        idOrPassportNumber: '',
        phone: '+989119998877',
        email: '',
        address: '',
      },
    ];

    const portraitJpg = Buffer.from([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9,
    ]);
    const values = await resolveOfflineFormValuesForStudent(parsed.suggestedSlots, ctx);
    const out = await renderFilledOfflineFormBuffer({
      fileFormat: 'docx',
      fileBuffer: buf,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      slots: parsed.suggestedSlots,
      valuesBySlotId: values,
      studentPhotoBuffer: portraitJpg,
    });

    const outZip = await JSZip.loadAsync(out.buffer);
    const outXml = await outZip.file('word/document.xml')!.async('string');

    expect(outXml).toContain('山东理工大学校徽');
    expect(outXml).not.toContain('StudentPhoto');
    expect(outXml).not.toContain('LAGUIA');
    expect(outXml).not.toContain('AZZAITOUNE');

    const rows = extractTableRowTexts(outXml);
    expect(rows[1]).toEqual([
      'Full English Name',
      'RABIZADEH SARA',
      'Date of Birth',
      '2003-11-11',
      'Final Degree',
      'HIGH SCHOOL',
    ]);
    expect(rows[2]).toEqual([
      'Nationality',
      'IRANIAN',
      'Place of Birth',
      'SARI',
      'Time of Abtaining the Final Degree',
      '2022-06-30',
    ]);
    expect(rows[3]).toEqual([
      'Passport Number',
      'R73706971',
      'E-mail',
      'sararabizadeh@eduimail.com',
      'Mobile Phone number',
      '+989124546310',
    ]);

    const paras = extractTableRowParagraphs(outXml);
    expect(paras[4]?.[1]).toEqual(['FATHER: ALI RABIZADEH', 'MOTHER: ZAHRA AHMADI']);

    expect(rows[5]).toEqual([
      'Current Home Address',
      'NO. 12 ENGHELAB ST, SARI',
      "Father's Contact Information",
      '+989111234567',
    ]);
    expect(rows[6]).toEqual(['', '', "Mother's Contact Information", '+989119998877']);
    expect(rows[7]).toEqual([
      "Father's Occupation",
      'RETIRED',
      "Mother's Occupation",
      'HOUSEWIFE',
    ]);
    expect(rows[8]).toEqual([
      'English Level',
      'EF SET 69',
      'Marital Status',
      'SINGLE',
      'Health Condition',
      'HEALTHY',
    ]);
    expect(rows[11]).toEqual(['2016-09-01 TO 2019-06-30', 'MOHAMMAD SADEGH JUNIOR HIGH']);
    expect(rows[12]).toEqual(['2019-09-01 TO 2022-06-30', 'MOHAMMAD SADEGH HIGH SCHOOL']);
    expect(rows[13]).toEqual(['2022-08-01 TO 2024-05-30', 'SARI TECH LAB']);
    expect(rows[14]).toEqual(['', '']);
  });

  it('leaves empty/missing fields strictly blank without cross-person fallbacks or leftover sample values', async () => {
    const buf = fs.readFileSync(SHANDONG_DOCX_PATH);
    const parsed = await parseDocxFormStructure(buf);

    const sparseCtx = createEmptyStudentFillContext('Shandong University of Technology');
    sparseCtx.fullName = 'RABIZADEH SARA';
    sparseCtx.passportNumber = 'R73706971';
    sparseCtx.nationality = 'IRANIAN';
    sparseCtx.placeOfBirth = 'SARI';
    sparseCtx.dateOfBirth = '2003-11-11';
    sparseCtx.phone = '+989124546310';
    sparseCtx.email = 'sararabizadeh@eduimail.com';
    sparseCtx.address = '';
    sparseCtx.profileExt.maritalStatus = '';
    sparseCtx.profileExt.physicalStatus = '';
    sparseCtx.profileExt.englishProficiency = undefined;
    sparseCtx.profileExt.educationHistory = [
      {
        universityName: 'ONLY ONE HIGH SCHOOL',
        studyDuration: '2019-09-01 TO 2022-06-30',
        major: '',
        educationStatus: 'SENIOR HIGH',
      },
    ];
    sparseCtx.profileExt.familyMembers = [
      {
        relation: 'FATHER',
        name: '',
        occupation: 'RETIRED',
        organization: '',
        dateOfBirth: '',
        idOrPassportNumber: '',
        phone: '',
        email: '',
        address: '',
      },
      {
        relation: 'MOTHER',
        name: '',
        occupation: '',
        organization: '',
        dateOfBirth: '',
        idOrPassportNumber: '',
        phone: '',
        email: '',
        address: '',
      },
    ];

    const values = await resolveOfflineFormValuesForStudent(parsed.suggestedSlots, sparseCtx);
    const out = await renderFilledOfflineFormBuffer({
      fileFormat: 'docx',
      fileBuffer: buf,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      slots: parsed.suggestedSlots,
      valuesBySlotId: values,
    });

    const outZip = await JSZip.loadAsync(out.buffer);
    const outXml = await outZip.file('word/document.xml')!.async('string');

    expect(outXml).not.toContain('ADIL LAGUIA');
    expect(outXml).not.toContain('ZINEB MOULOUA');
    expect(outXml).not.toContain('HOUSEWIFE');
    expect(outXml).not.toContain('MANAGER');
    expect(outXml).not.toContain('+2120612063399');
    expect(outXml).not.toContain('GOOD');
    expect(outXml).not.toContain('SINGLE');
    expect(outXml).not.toContain('HEALTHY');
    expect(outXml).not.toContain('AZZAITOUNE');

    const rows = extractTableRowTexts(outXml);
    const paras = extractTableRowParagraphs(outXml);

    expect(paras[4]?.[1]).toEqual(['FATHER:', 'MOTHER:']);
    expect(rows[5]).toEqual([
      'Current Home Address',
      '',
      "Father's Contact Information",
      '',
    ]);
    expect(rows[6]).toEqual(['', '', "Mother's Contact Information", '']);
    expect(rows[7]).toEqual(["Father's Occupation", 'RETIRED', "Mother's Occupation", '']);
    expect(rows[8]).toEqual([
      'English Level',
      '',
      'Marital Status',
      '',
      'Health Condition',
      '',
    ]);
    expect(rows[11]).toEqual(['2019-09-01 TO 2022-06-30', 'ONLY ONE HIGH SCHOOL']);
    expect(rows[12]).toEqual(['', '']);
  });
});
