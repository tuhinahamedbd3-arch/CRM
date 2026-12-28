import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import {
  CURRENT_DOCX_PARSER_VERSION,
  UNIVERSITY_TEMPLATE_PROFILES,
  createEmptyStudentFillContext,
  parseDocxFormStructure,
  renderFilledOfflineFormBuffer,
  resolveOfflineFormValuesForStudent,
  shouldAutoReanalyzeDocxSlots,
} from '../server/offlineFormEngine';
import {
  parseDownloadFilenameFromContentDisposition,
  toUtf8ContentDisposition,
} from '../utils/guetFileRename';

const NCWU_DOCX_PATH = path.resolve(
  process.cwd(),
  'src/tests/fixtures/docx/ncwu.docx'
);

async function extractTableCellTexts(docxBuf: Buffer): Promise<string[][]> {
  const zip = await JSZip.loadAsync(docxBuf);
  const docXml = await zip.file('word/document.xml')!.async('string');
  const tblMatch = docXml.match(/<w:tbl\b[\s\S]*?<\/w:tbl>/);
  const tblXml = tblMatch ? tblMatch[0] : '';
  const rows = tblXml.match(/<w:tr\b[\s\S]*?<\/w:tr>/g) || [];
  return rows.map((tr) => {
    const cells = tr.match(/<w:tc\b[\s\S]*?<\/w:tc>/g) || [];
    return cells.map((tc) =>
      tc
        .replace(/<\/w:p>/g, '\n')
        .replace(/<[^>]+>/g, '')
        .split('\n')
        .map((line) => line.replace(/[ \t]+/g, ' ').trim())
        .filter(Boolean)
        .join(' | ')
    );
  });
}

describe('NCWU .docx Offline Form Autofill', () => {
  it('fixes Date of Birth, single Religion, Common Language empty adjacent cell, Cell-phone country code, full Present Address, and ascending Junior->Senior education order', async () => {
    const buf = fs.readFileSync(NCWU_DOCX_PATH);
    const parsed = await parseDocxFormStructure(buf);
    const byId = new Map(parsed.suggestedSlots.map((s) => [s.id, s]));

    expect(byId.get('slot_t:0:r:2:c:2:p:1')?.mappedFieldKey).toBe('dateOfBirth');
    expect(byId.get('slot_t:0:r:5:c:0:p:0')).toBeUndefined();
    expect(byId.get('slot_t:0:r:5:c:0:p:1')?.mappedFieldKey).toBe('religion');
    expect(byId.get('slot_t:0:r:5:c:2:p:1')?.mappedFieldKey).toBe('clearMask');
    expect(byId.get('slot_t:0:r:5:c:3')?.mappedFieldKey).toBe('nativeLanguage');
    expect(byId.get('slot_t:0:r:7:c:0:p:1_cc')?.mappedFieldKey).toBe('phoneCountryCode');
    expect(byId.get('slot_t:0:r:7:c:0:p:1')?.mappedFieldKey).toBe('phone');
    expect(byId.get('slot_t:0:r:10:c:0')?.mappedFieldKey).toBe('address');
    expect(byId.get('slot_t:0:r:17:c:2')?.mappedFieldKey).toBe('eduAsc1Diploma');
    expect(byId.get('slot_t:0:r:18:c:2')?.mappedFieldKey).toBe('eduAsc2Diploma');
    expect(byId.get('slot_t:0:r:19:c:2')?.mappedFieldKey).toBe('eduAsc3Diploma');

    const ctx = createEmptyStudentFillContext('North China University of Water Resources and Electric Power');
    ctx.fullName = 'AL-MANSOOR AHMED';
    ctx.surname = 'AL-MANSOOR';
    ctx.givenName = 'AHMED';
    ctx.dateOfBirth = '2004-05-18';
    ctx.placeOfBirth = 'CAIRO';
    ctx.nationality = 'EGYPTIAN';
    ctx.phone = '+201012345678';
    ctx.email = 'ahmed@eduimail.com';
    ctx.address = 'FLAT 4, 18 NILE CORNICHE ST, MAADI, CAIRO 11728, EGYPT';
    ctx.passportNumber = 'A99887766';
    ctx.passportIssueDate = '2023-02-10';
    ctx.passportExpiryDate = '2030-02-09';
    ctx.profileExt.gender = 'MALE';
    ctx.profileExt.religion = 'ISLAM';
    ctx.profileExt.maritalStatus = 'SINGLE';
    ctx.profileExt.nativeLanguage = 'ARABIC';
    ctx.profileExt.currentOccupation = 'STUDENT';
    ctx.profileExt.addressZip = '11728';
    // Listed Senior High before Junior High to verify ascending sort flips them Junior -> Senior
    ctx.profileExt.educationHistory = [
      {
        universityName: 'CAIRO MODERN SENIOR HIGH SCHOOL',
        studyDuration: '2019-09-01 to 2022-06-30',
        major: 'SCIENCE',
        educationStatus: 'SENIOR HIGH',
        diplomaReceived: 'HIGH SCHOOL DIPLOMA',
      },
      {
        universityName: 'MAADI PREPARATORY JUNIOR HIGH SCHOOL',
        studyDuration: '2016-09-01 to 2019-06-30',
        major: 'GENERAL',
        educationStatus: 'JUNIOR HIGH',
        diplomaReceived: 'JUNIOR HIGH DIPLOMA',
      },
    ];

    const vals = await resolveOfflineFormValuesForStudent(parsed.suggestedSlots, ctx);
    const rendered = await renderFilledOfflineFormBuffer({
      fileFormat: 'docx',
      fileBuffer: buf,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      slots: parsed.suggestedSlots,
      valuesBySlotId: vals,
    });

    const rows = await extractTableCellTexts(rendered.buffer);

    // 1. Date of birth
    expect(rows[2][2]).toContain('2004-05-18');
    expect(rows[2][2]).not.toContain('CAIRO');

    // 2. Religion single line without duplicated nationality
    expect(rows[5][0]).toMatch(/Religion\s*:\s*\|?\s*ISLAM$/i);
    expect(rows[5][0]).not.toContain('EGYPTIAN');

    // 3. Common language value placed in adjacent empty cell (c:3), old c:2 highlight cleared
    expect(rows[5][2]).toBe('通用语言/Common Language');
    expect(rows[5][3]).toBe('ARABIC');

    // 4. Cell phone has extracted country code inside () and full phone after
    expect(rows[7][0]).toContain('(+20)');
    expect(rows[7][0]).toContain('+201012345678');
    expect(rows[7][0]).not.toContain('(Country Code)');

    // 5. Present address receives full street address rather than only zip code
    expect(rows[10][0]).toContain('FLAT 4, 18 NILE CORNICHE ST, MAADI, CAIRO 11728, EGYPT');

    // 6. Educational background sorted Junior High -> Senior High, empty 3rd row cleared
    expect(rows[17]).toEqual([
      '2016-09-01 to 2019-06-30',
      'MAADI PREPARATORY JUNIOR HIGH SCHOOL',
      'JUNIOR HIGH',
    ]);
    expect(rows[18]).toEqual([
      '2019-09-01 to 2022-06-30',
      'CAIRO MODERN SENIOR HIGH SCHOOL',
      'SENIOR HIGH',
    ]);
    expect(rows[19]).toEqual(['', '', '']);
  });

  it('orders Bachelor + Senior High education history in ascending Senior High -> Bachelor order and handles 3-digit calling codes', async () => {
    const buf = fs.readFileSync(NCWU_DOCX_PATH);
    const parsed = await parseDocxFormStructure(buf);

    const ctx = createEmptyStudentFillContext('North China University of Water Resources and Electric Power');
    ctx.nationality = 'BANGLADESHI';
    ctx.phone = '+8801712345678';
    ctx.profileExt.educationHistory = [
      {
        universityName: 'DHAKA ENGINEERING UNIVERSITY',
        studyDuration: '2021-09-01 to 2025-06-30',
        major: 'CIVIL ENGINEERING',
        educationStatus: 'BACHELOR',
        diplomaReceived: 'BACHELOR',
      },
      {
        universityName: 'NOTRE DAME COLLEGE DHAKA',
        studyDuration: '2019-07-01 to 2021-05-30',
        major: 'SCIENCE',
        educationStatus: 'SENIOR HIGH',
        diplomaReceived: 'SENIOR HIGH',
      },
    ];

    const vals = await resolveOfflineFormValuesForStudent(parsed.suggestedSlots, ctx);
    const rendered = await renderFilledOfflineFormBuffer({
      fileFormat: 'docx',
      fileBuffer: buf,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      slots: parsed.suggestedSlots,
      valuesBySlotId: vals,
    });

    const rows = await extractTableCellTexts(rendered.buffer);
    expect(rows[7][0]).toContain('(+880)');
    expect(rows[7][0]).toContain('+8801712345678');

    expect(rows[17]).toEqual([
      '2019-07-01 to 2021-05-30',
      'NOTRE DAME COLLEGE DHAKA',
      'SENIOR HIGH',
    ]);
    expect(rows[18]).toEqual([
      '2021-09-01 to 2025-06-30',
      'DHAKA ENGINEERING UNIVERSITY',
      'BACHELOR',
    ]);
    expect(rows[19]).toEqual(['', '', '']);
  });

  it('round-trips exact English and Chinese form download names via UTF-8 Content-Disposition with no FILLED_ prefix', () => {
    const ncwuHeader = toUtf8ContentDisposition('Application Form for International Students to NCWU.docx');
    expect(ncwuHeader).not.toContain('FILLED_');
    expect(parseDownloadFilenameFromContentDisposition(ncwuHeader, 'fallback.docx')).toBe(
      'Application Form for International Students to NCWU.docx'
    );

    const cjkHeader = toUtf8ContentDisposition('广东理工学院国际学生申请表(1).docx');
    expect(cjkHeader).not.toContain('FILLED_');
    expect(parseDownloadFilenameFromContentDisposition(cjkHeader, 'fallback.docx')).toBe(
      '广东理工学院国际学生申请表(1).docx'
    );
  });

  it('stamps CURRENT_DOCX_PARSER_VERSION on parsed slots and detects stale NCWU slots via UNIVERSITY_TEMPLATE_PROFILES', async () => {
    expect(UNIVERSITY_TEMPLATE_PROFILES.length).toBeGreaterThanOrEqual(6);
    const buf = fs.readFileSync(NCWU_DOCX_PATH);
    const parsed = await parseDocxFormStructure(buf);

    expect(parsed.suggestedSlots.length).toBeGreaterThan(0);
    expect(parsed.suggestedSlots.every((s) => s.parserVersion === CURRENT_DOCX_PARSER_VERSION)).toBe(true);

    expect(
      shouldAutoReanalyzeDocxSlots(parsed.suggestedSlots, undefined, {
        universityName: 'North China University of Water Resources and Electric Power',
        formTitle: 'NCWU Application Form',
        fileName: 'ncwu.docx',
      })
    ).toBe(false);

    const legacyVersionSlots = parsed.suggestedSlots.map((s) => ({ ...s, parserVersion: 1 }));
    expect(
      shouldAutoReanalyzeDocxSlots(legacyVersionSlots, undefined, {
        universityName: 'North China University of Water Resources and Electric Power',
      })
    ).toBe(true);

    const brokenDobSlots = parsed.suggestedSlots.map((s) =>
      s.docxLocator === 't:0:r:2:c:2:p:1' ? { ...s, mappedFieldKey: 'placeOfBirth' } : s
    );
    expect(
      shouldAutoReanalyzeDocxSlots(brokenDobSlots, undefined, {
        universityName: 'North China University of Water Resources and Electric Power',
      })
    ).toBe(true);

    const missingCallingCodeSlots = parsed.suggestedSlots.filter((s) => s.mappedFieldKey !== 'phoneCountryCode');
    expect(
      shouldAutoReanalyzeDocxSlots(missingCallingCodeSlots, undefined, {
        universityName: 'North China University of Water Resources and Electric Power',
      })
    ).toBe(true);
  });
});
