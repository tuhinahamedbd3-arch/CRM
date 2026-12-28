import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import {
  CURRENT_DOCX_PARSER_VERSION,
  createEmptyStudentFillContext,
  parseDocxFormStructure,
  renderFilledOfflineFormBuffer,
  resolveOfflineFormValuesForStudent,
  shouldAutoReanalyzeDocxSlots,
} from '../server/offlineFormEngine';

const GUET_DOCX_PATH = path.resolve(
  process.cwd(),
  'src/tests/fixtures/docx/guet_app.docx'
);

async function extractRunsByMarker(docxBuf: Buffer) {
  const zip = await JSZip.loadAsync(docxBuf);
  const xml = await zip.file('word/document.xml')!.async('string');
  const runs = xml.match(/<w:r\b[\s\S]*?<\/w:r>/g) || [];
  const redHighlightRuns: string[] = [];
  const redShadingRuns: string[] = [];
  for (const r of runs) {
    const text = [...r.matchAll(/<w:t(?:\s+[^>]*)?>([\s\S]*?)<\/w:t>/g)]
      .map((m) => m[1])
      .join('');
    if (!text.trim()) continue;
    if (/<w:highlight\b[^>]*w:val=["']red["']/i.test(r)) {
      redHighlightRuns.push(text);
    }
    if (/<w:shd\b[^>]*w:fill=["']FF0000["']/i.test(r)) {
      redShadingRuns.push(text);
    }
  }
  const plainText = xml
    .replace(/<\/w:p>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .split('\n')
    .map((l) => l.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
  return { xml, redHighlightRuns, redShadingRuns, plainText };
}

async function extractAllTables(docxBuf: Buffer): Promise<string[][][]> {
  const zip = await JSZip.loadAsync(docxBuf);
  const xml = await zip.file('word/document.xml')!.async('string');
  const tbls = xml.match(/<w:tbl\b[\s\S]*?<\/w:tbl>/g) || [];
  return tbls.map((tbl) => {
    const rows = tbl.match(/<w:tr\b[\s\S]*?<\/w:tr>/g) || [];
    return rows.map((tr) => {
      const cells = tr.match(/<w:tc\b[\s\S]*?<\/w:tc>/g) || [];
      return cells.map((tc) =>
        tc
          .replace(/<\/w:p>/g, ' ')
          .replace(/<[^>]+>/g, '')
          .replace(/[ \t]+/g, ' ')
          .trim()
      );
    });
  });
}

describe('GUET .docx Offline Form Yellow-Highlight-Only Autofill', () => {
  it('detects strictly the 44 yellow-highlighted slots plus the applicant photo slot at p:53 and ignores red highlights, red headers, email, checkboxes, and empty tables', async () => {
    const buf = fs.readFileSync(GUET_DOCX_PATH);
    const parsed = await parseDocxFormStructure(buf);

    expect(parsed.suggestedSlots.length).toBe(45);
    expect(
      parsed.suggestedSlots.every(
        (s) => s.highlightSource === 'word_highlight' || s.mappedFieldKey === 'studentPhoto'
      )
    ).toBe(true);
    expect(parsed.suggestedSlots.every((s) => s.parserVersion === CURRENT_DOCX_PARSER_VERSION)).toBe(true);

    const byLoc = new Map(parsed.suggestedSlots.map((s) => [s.docxLocator, s.mappedFieldKey]));
    expect(byLoc.get('p:53')).toBe('studentPhoto');

    // Ensure no red warning or red header or non-yellow table row was captured
    for (const badLoc of ['p:29', 'p:30', 'p:44', 'p:45', 'p:54', 'p:67', 'p:68', 't:1:r:1:c:0']) {
      expect(byLoc.has(badLoc)).toBe(false);
    }

    // Top summary & date
    expect(byLoc.get('p:11')).toBe('fullName');
    expect(byLoc.get('p:12')).toBe('nationality');
    expect(byLoc.get('p:16:hl:0')).toBe('todayYear');
    expect(byLoc.get('p:16:hl:1')).toBe('todayMonth');
    expect(byLoc.get('p:16:hl:2')).toBe('todayDay');

    // Personal Info
    expect(byLoc.get('p:55')).toBe('fullName');
    expect(byLoc.get('p:56')).toBe('surname');
    expect(byLoc.get('p:57')).toBe('givenName');
    expect(byLoc.get('p:58:hl:0')).toBe('nationality');
    expect(byLoc.get('p:58:hl:1')).toBe('passportNumber');
    expect(byLoc.get('p:59:hl:0')).toBe('dobYear');
    expect(byLoc.get('p:59:hl:1')).toBe('dobMonth');
    expect(byLoc.get('p:59:hl:2')).toBe('dobDay');
    expect(byLoc.get('p:60:hl:0')).toBe('placeOfBirth');
    expect(byLoc.get('p:60:hl:1')).toBe('birthCountry');
    expect(byLoc.get('p:60:hl:2')).toBe('birthCity');
    expect(byLoc.get('p:63:hl:0')).toBe('nativeLanguage');
    expect(byLoc.get('p:63:hl:1')).toBe('religion');
    expect(byLoc.get('p:64')).toBe('address');
    expect(byLoc.get('p:65')).toBe('phone');
    expect(byLoc.get('p:66')).toBe('address');

    // Education table
    expect(byLoc.get('t:0:r:1:c:0')).toBe('seniorHighSchool');
    expect(byLoc.get('t:0:r:1:c:1')).toBe('seniorHighDuration');
    expect(byLoc.get('t:0:r:1:c:2')).toBe('seniorHighMajor');
    expect(byLoc.get('t:0:r:1:c:3:p:0')).toBe('seniorHighDiploma');
    expect(byLoc.get('t:0:r:2:c:0')).toBe('juniorHighSchool');
    expect(byLoc.get('t:0:r:2:c:1')).toBe('juniorHighDuration');
    expect(byLoc.get('t:0:r:2:c:2')).toBe('juniorHighMajor');
    expect(byLoc.get('t:0:r:2:c:3')).toBe('juniorHighStatus');

    // Language & Study plan
    expect(byLoc.get('p:75')).toBe('nativeLanguage');
    expect(byLoc.get('p:83')).toBe('targetMajor');
    expect(byLoc.get('p:85:hl:0')).toBe('studyStartYear');
    expect(byLoc.get('p:85:hl:1')).toBe('studyStartMonth');
    expect(byLoc.get('p:85:hl:2')).toBe('studyEndYear');
    expect(byLoc.get('p:85:hl:3')).toBe('studyEndMonth');

    // Family table
    expect(byLoc.get('t:2:r:1:c:1')).toBe('fatherName');
    expect(byLoc.get('t:2:r:1:c:2')).toBe('fatherAge');
    expect(byLoc.get('t:2:r:1:c:3')).toBe('fatherOccupation');
    expect(byLoc.get('t:2:r:1:c:4')).toBe('fatherPhone');
    expect(byLoc.get('t:2:r:2:c:1')).toBe('motherName');
    expect(byLoc.get('t:2:r:2:c:2')).toBe('motherAge');
    expect(byLoc.get('t:2:r:2:c:3')).toBe('motherOccupation');
    expect(byLoc.get('t:2:r:2:c:4')).toBe('motherPhone');

    // Final signature date
    expect(byLoc.get('p:112')).toBe('todayDate');
  });

  it('updates ONLY yellow-highlighted information while preserving red highlights, red section headers, email, checkboxes, and empty rows byte-for-byte in text', async () => {
    const buf = fs.readFileSync(GUET_DOCX_PATH);
    const before = await extractRunsByMarker(buf);
    const parsed = await parseDocxFormStructure(buf);

    const ctx = createEmptyStudentFillContext('Guilin University of Electronic Technology');
    ctx.fullName = 'RAHMAN TANVIR AHMED';
    ctx.surname = 'RAHMAN';
    ctx.givenName = 'TANVIR AHMED';
    ctx.nationality = 'BANGLADESHI';
    ctx.passportNumber = 'BK1122334';
    ctx.dateOfBirth = '2005-04-19';
    ctx.placeOfBirth = 'DHAKA';
    ctx.targetMajor = 'SOFTWARE ENGINEERING';
    ctx.phone = '+8801712345678';
    ctx.email = 'tanvir.different@example.com'; // Must NOT overwrite non-yellow mmarufbd@vip.163.com!
    ctx.address = 'HOUSE 12, ROAD 7, DHANMONDI, DHAKA 1205, BANGLADESH';
    ctx.profileExt.country = 'BANGLADESH';
    ctx.profileExt.nativeLanguage = 'BENGALI';
    ctx.profileExt.religion = 'ISLAM';
    ctx.profileExt.educationHistory = [
      {
        universityName: 'DHAKA COLLEGE',
        studyDuration: '2022-07-01 to 2024-06-30',
        major: 'SCIENCE',
        educationStatus: 'SENIOR HIGH',
        diplomaReceived: 'HIGHER SECONDARY CERTIFICATE',
      },
      {
        universityName: 'IDEAL SCHOOL DHAKA',
        studyDuration: '2019-01-01 to 2021-12-31',
        major: 'SCIENCE',
        educationStatus: 'JUNIOR HIGH',
        diplomaReceived: 'SSC',
      },
    ];
    ctx.profileExt.workExperience = [
      {
        company: 'SHOULD NOT BE WRITTEN',
        duration: '2024-01 to 2025-01',
        workEngaged: 'INTERN',
        position: 'TRAINEE',
      },
    ];
    ctx.profileExt.familyMembers = [
      {
        relation: 'FATHER',
        name: 'RAHMAN KARIM',
        occupation: 'DOCTOR',
        organization: '',
        dateOfBirth: '1970-01-01',
        idOrPassportNumber: '',
        phone: '+8801711112222',
      },
      {
        relation: 'MOTHER',
        name: 'BEGUM SALMA',
        occupation: 'TEACHER',
        organization: '',
        dateOfBirth: '1976-01-01',
        idOrPassportNumber: '',
        phone: '+8801733334444',
      },
    ];

    // Minimal valid 1x1 PNG buffer representing the portfolio student photo
    const fakeStudentPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    );

    const vals = await resolveOfflineFormValuesForStudent(parsed.suggestedSlots, ctx);
    const rendered = await renderFilledOfflineFormBuffer({
      fileFormat: 'docx',
      fileBuffer: buf,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      slots: parsed.suggestedSlots,
      valuesBySlotId: vals,
      studentPhotoBuffer: fakeStudentPng,
    });

    const renderedZip = await JSZip.loadAsync(rendered.buffer);
    const renderedXml = await renderedZip.file('word/document.xml')!.async('string');
    const renderedRels = await renderedZip.file('word/_rels/document.xml.rels')!.async('string');

    // Old student photo (rId5) must be removed; new portfolio photo embedded & referenced at the exact same floating frame position; top GUET logo (rId4) & frame preserved
    expect(renderedZip.file('word/media/crm_student_photo.png')).not.toBeNull();
    expect(renderedRels).toContain('Target="media/crm_student_photo.png"');
    const crmPhotoRid =
      renderedRels.match(/Id="([^"]+)"[^>]*Target="media\/crm_student_photo\.png"/i)?.[1] || '';
    expect(crmPhotoRid).not.toBe('');
    expect(renderedXml).not.toContain('r:embed="rId5"');
    expect(renderedXml).toContain('r:embed="rId4"');
    expect(renderedXml).toContain(`r:embed="${crmPhotoRid}"`);
    expect(renderedXml).toContain('name="Text Box 2"');
    expect(renderedXml).toContain('relativeHeight="251660288"');
    expect(renderedXml).not.toContain('C:/Users/Tuhin/Desktop/8.Photo.jpg');

    const after = await extractRunsByMarker(rendered.buffer);
    const tables = await extractAllTables(rendered.buffer);
    const todayIso = new Date().toISOString().slice(0, 10);

    // 1. Every single RED highlight run & its red highlight formatting is IDENTICAL
    expect(after.redHighlightRuns).toEqual(before.redHighlightRuns);
    expect(after.redHighlightRuns.length).toBe(6);

    // 2. Every single RED-shaded section header is IDENTICAL
    expect(after.redShadingRuns).toEqual(before.redShadingRuns);
    expect(after.redShadingRuns.length).toBe(7);

    // 3. Non-yellow email, checkboxes, and empty Employment Record table are UNTOUCHED
    expect(after.plainText).toMatch(/E-mail:.*mmarufbd@vip\.163\.com/);
    expect(after.plainText).not.toContain('tanvir.different@example.com');
    expect(after.plainText).not.toContain('SHOULD NOT BE WRITTEN');
    expect(tables[1][1]).toEqual(['', '', '', '']);
    expect(tables[1][2]).toEqual(['', '', '', '']);

    // 4. All yellow-highlighted student values ARE updated
    expect(after.plainText).toContain('RAHMAN TANVIR AHMED');
    expect(after.plainText).toContain('BANGLADESHI');
    expect(after.plainText).toContain('BK1122334');
    expect(after.plainText).toMatch(/出生日期\/Date of Birth:\s*2005\s*年\/Year\s*04\s*月\/Month\s*19\s*日\/Day/);
    expect(after.plainText).toMatch(/自\/From：\s*2027\s*年\/Year\s*09\s*月\/Month\s*至\/To：\s*2031\s*年\/Year\s*07\s*月\/Month/);
    expect(after.plainText).toContain('BENGALI');
    expect(after.plainText).toContain('ISLAM');
    expect(after.plainText).toContain('HOUSE 12, ROAD 7, DHANMONDI, DHAKA 1205, BANGLADESH');
    expect(after.plainText).toContain('+8801712345678');
    expect(after.plainText).toContain('SOFTWARE ENGINEERING');
    expect(after.plainText).toMatch(new RegExp(`日期/Date:\\s*${todayIso}`));

    expect(tables[0][1]).toEqual([
      'DHAKA COLLEGE',
      '2022-07-01 to 2024-06-30',
      'SCIENCE',
      'HIGHER SECONDARY CERTIFICATE',
    ]);
    expect(tables[0][2]).toEqual([
      'IDEAL SCHOOL DHAKA',
      '2019-01-01 to 2021-12-31',
      'SCIENCE',
      'JUNIOR HIGH',
    ]);
    expect(tables[0][3]).toEqual(['', '', '', '']);

    expect(tables[2][1][0]).toBe('FATHER');
    expect(tables[2][1][1]).toBe('RAHMAN KARIM');
    expect(tables[2][1][3]).toBe('DOCTOR');
    expect(tables[2][1][4]).toBe('+8801711112222');

    expect(tables[2][2][0]).toBe('MOTHER');
    expect(tables[2][2][1]).toBe('BEGUM SALMA');
    expect(tables[2][2][3]).toBe('TEACHER');
    expect(tables[2][2][4]).toBe('+8801733334444');

    // 5. None of the previous student's yellow-highlighted values leak through
    for (const stale of [
      'HAILESELASSIE',
      'NATNAEL MESERET',
      'EP9042928',
      'DAERO ACADEMY',
      'MESERET HAILESELASSIE',
      'ZAIDE ADANE',
      'MEKELLE',
      'BOLE ROAD',
      '+251997137984',
      '+251942748133',
      'AMHARIC',
      'ORTHODOX',
      '2026-06-15',
    ]) {
      expect(after.plainText).not.toContain(stale);
    }
  });

  it('accepts fresh GUET slots and flags stale saved GUET slots for automatic re-analysis', async () => {
    const parsed = await parseDocxFormStructure(fs.readFileSync(GUET_DOCX_PATH));
    const meta = {
      universityName: 'Guilin University of Electronic Technology',
      formTitle: 'International Student Application Form of Guilin University of Electronic Technology(GUET)',
    };

    expect(shouldAutoReanalyzeDocxSlots(parsed.suggestedSlots, undefined, meta)).toBe(false);

    // Stale slot containing red warning text
    const withRed = [
      ...parsed.suggestedSlots,
      {
        id: 'slot_p:45',
        page: 1,
        xPct: 0,
        yPct: 0,
        wPct: 0,
        hPct: 0,
        docxLocator: 'p:45',
        docxTargetText: 'Please confirm if your E-mail Address is correct or not',
        detectedLabel: 'Please confirm if your E-mail Address is correct or not',
        mappedFieldKey: 'clearMask',
        highlightSource: 'word_highlight' as const,
        parserVersion: CURRENT_DOCX_PARSER_VERSION,
      },
    ];
    expect(shouldAutoReanalyzeDocxSlots(withRed, undefined, meta)).toBe(true);

    // Stale non-yellow slot (empty work table)
    const withNonYellow = [
      ...parsed.suggestedSlots,
      {
        id: 'slot_t:1:r:1:c:0',
        page: 1,
        xPct: 0,
        yPct: 0,
        wPct: 0,
        hPct: 0,
        docxLocator: 't:1:r:1:c:0',
        detectedLabel: 'Employer',
        mappedFieldKey: 'workExp1Company',
        highlightSource: 'ai_detected' as const,
        parserVersion: CURRENT_DOCX_PARSER_VERSION,
      },
    ];
    expect(shouldAutoReanalyzeDocxSlots(withNonYellow, undefined, meta)).toBe(true);

    // Stale GUET slots missing the applicant photo slot
    const withoutPhoto = parsed.suggestedSlots.filter((s) => s.mappedFieldKey !== 'studentPhoto');
    expect(shouldAutoReanalyzeDocxSlots(withoutPhoto, undefined, meta)).toBe(true);
  });
});
