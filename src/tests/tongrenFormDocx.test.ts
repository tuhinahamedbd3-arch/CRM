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

const FIXTURES_DIR = path.resolve(process.cwd(), 'src/tests/fixtures/docx');
const SPONSOR_DOCX_PATH = path.join(FIXTURES_DIR, 'tongren_sponsor.docx');
const GUARDIANSHIP_DOCX_PATH = path.join(FIXTURES_DIR, 'tongren_guardianship.docx');
const APP_DOCX_PATH = path.join(FIXTURES_DIR, 'tongren_app.docx');

async function extractParagraphTexts(docxBuf: Buffer): Promise<string[]> {
  const zip = await JSZip.loadAsync(docxBuf);
  const docXml = await zip.file('word/document.xml')!.async('string');
  const paras = docXml.match(/<w:p\b[\s\S]*?<\/w:p>/g) || [];
  return paras.map((p) =>
    p
      .replace(/<[^>]+>/g, '')
      .replace(/[ \t]+/g, ' ')
      .trim()
  );
}

async function extractTableRows(docxBuf: Buffer): Promise<string[][]> {
  const zip = await JSZip.loadAsync(docxBuf);
  const docXml = await zip.file('word/document.xml')!.async('string');
  const tblMatch = docXml.match(/<w:tbl\b[\s\S]*?<\/w:tbl>/);
  const tblXml = tblMatch ? tblMatch[0] : '';
  const rows = tblXml.match(/<w:tr\b[\s\S]*?<\/w:tr>/g) || [];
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
}

describe('Tongren University .docx Offline Form Autofill', () => {
  it('fills Financial Sponsor Agreement Date / 日期 with running date instead of sponsor name', async () => {
    const buf = fs.readFileSync(SPONSOR_DOCX_PATH);
    const parsed = await parseDocxFormStructure(buf);
    const byId = new Map(parsed.suggestedSlots.map((s) => [s.id, s]));

    expect(byId.get('slot_p:15')?.mappedFieldKey).toBe('todayDate');
    expect(byId.get('slot_p:16')?.mappedFieldKey).toBe('fatherName');
    expect(byId.get('slot_p:17')?.mappedFieldKey).toBe('sponsorRelation');

    const ctx = createEmptyStudentFillContext('Tongren University');
    ctx.fullName = 'RABIZADEH SARA';
    ctx.surname = 'RABIZADEH';
    ctx.givenName = 'SARA';
    ctx.address = 'NO.21, BANDEHVAR ST, BEHSHAHR, IRAN';
    ctx.profileExt.familyMembers = [
      {
        relation: 'FATHER',
        name: 'ESMAEIL RBIZADEH',
        occupation: 'BUSINESSMAN',
        organization: '',
        dateOfBirth: '',
        idOrPassportNumber: '',
        phone: '+989112223344',
        email: 'esmaeil@example.com',
        address: 'NO.21, BANDEHVAR ST, BEHSHAHR, IRAN',
      },
    ];

    const vals = await resolveOfflineFormValuesForStudent(parsed.suggestedSlots, ctx);
    const todayIso = new Date().toISOString().slice(0, 10);
    expect(vals['slot_p:15']).toBe(todayIso);
    expect(vals['slot_p:16']).toBe('ESMAEIL RBIZADEH');

    const rendered = await renderFilledOfflineFormBuffer({
      fileFormat: 'docx',
      fileBuffer: buf,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      slots: parsed.suggestedSlots,
      valuesBySlotId: vals,
    });

    const paras = await extractParagraphTexts(rendered.buffer);
    const dateLine = paras.find((line) => /Date\s*\/\s*日期/i.test(line)) || '';
    const sponsorNameLine = paras.find((line) => /Financial Sponsor[’']s\s*Name/i.test(line)) || '';

    expect(dateLine).toContain(todayIso);
    expect(dateLine).not.toContain('ESMAEIL RBIZADEH');
    expect(sponsorNameLine).toContain('ESMAEIL RBIZADEH');
  });

  it('autofills Application Form Family Status FATHER and MOTHER rows and replaces previous student text', async () => {
    const buf = fs.readFileSync(APP_DOCX_PATH);
    const parsed = await parseDocxFormStructure(buf);
    const byId = new Map(parsed.suggestedSlots.map((s) => [s.id, s]));

    // Static FATHER/MOTHER row label cells remain untouched (not mapped as editable slots)
    expect(byId.get('slot_t:0:r:43:c:0')).toBeUndefined();
    expect(byId.get('slot_t:0:r:44:c:0')).toBeUndefined();

    // Father row
    expect(byId.get('slot_t:0:r:43:c:1')?.mappedFieldKey).toBe('fatherName');
    expect(byId.get('slot_t:0:r:43:c:2')?.mappedFieldKey).toBe('fatherOccupation');
    expect(byId.get('slot_t:0:r:43:c:3')?.mappedFieldKey).toBe('fatherPhone');
    expect(byId.get('slot_t:0:r:43:c:4')?.mappedFieldKey).toBe('fatherEmail');

    // Mother row
    expect(byId.get('slot_t:0:r:44:c:1')?.mappedFieldKey).toBe('motherName');
    expect(byId.get('slot_t:0:r:44:c:2')?.mappedFieldKey).toBe('motherOccupation');
    expect(byId.get('slot_t:0:r:44:c:3')?.mappedFieldKey).toBe('motherPhone');
    expect(byId.get('slot_t:0:r:44:c:4')?.mappedFieldKey).toBe('motherEmail');

    const ctx = createEmptyStudentFillContext('Tongren University');
    ctx.fullName = 'RAHMAN TANVIR';
    ctx.profileExt.familyMembers = [
      {
        relation: 'FATHER',
        name: 'RAHMAN KARIM',
        occupation: 'ENGINEER',
        organization: '',
        dateOfBirth: '',
        idOrPassportNumber: '',
        phone: '+8801711112222',
        email: 'karim.father@example.com',
      },
      {
        relation: 'MOTHER',
        name: 'BEGUM SALMA',
        occupation: 'TEACHER',
        organization: '',
        dateOfBirth: '',
        idOrPassportNumber: '',
        phone: '+8801733334444',
        email: 'salma.mother@example.com',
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

    const rows = await extractTableRows(rendered.buffer);
    const fatherRow = rows[43];
    const motherRow = rows[44];

    expect(fatherRow).toEqual([
      'FATHER',
      'RAHMAN KARIM',
      'ENGINEER',
      '+8801711112222',
      'karim.father@example.com',
    ]);
    expect(motherRow).toEqual([
      'MOTHER',
      'BEGUM SALMA',
      'TEACHER',
      '+8801733334444',
      'salma.mother@example.com',
    ]);

    const familyCombined = `${fatherRow.join(' ')} ${motherRow.join(' ')}`;
    expect(familyCombined).not.toContain('RAFALIRIVOJAONA');
    expect(familyCombined).not.toContain('RASOAVOLOLONA');
    expect(familyCombined).not.toContain('rafaliarivo962@gqgmail.com');
    expect(familyCombined).not.toContain('+261');
  });

  it('fills Guardianship letter with Father name and Father passport (never student passport) and running date', async () => {
    const buf = fs.readFileSync(GUARDIANSHIP_DOCX_PATH);
    const parsed = await parseDocxFormStructure(buf);
    const byId = new Map(parsed.suggestedSlots.map((s) => [s.id, s]));

    expect(byId.get('slot_p:2:hl:0')?.mappedFieldKey).toBe('fatherName');
    expect(byId.get('slot_p:2:hl:1')?.mappedFieldKey).toBe('fatherIdOrPassport');
    expect(byId.get('slot_p:2:hl:2')?.mappedFieldKey).toBe('fullName');
    expect(byId.get('slot_p:2:hl:3')?.mappedFieldKey).toBe('passportNumber');
    expect(byId.get('slot_p:6')?.mappedFieldKey).toBe('todayDate');

    const todayIso = new Date().toISOString().slice(0, 10);

    // Case 1: Father has his own passport number
    const ctxWithFatherPassport = createEmptyStudentFillContext('Tongren University');
    ctxWithFatherPassport.fullName = 'RAHMAN TANVIR';
    ctxWithFatherPassport.passportNumber = 'R73706971';
    ctxWithFatherPassport.profileExt.familyMembers = [
      {
        relation: 'FATHER',
        name: 'RAHMAN KARIM',
        occupation: '',
        organization: '',
        dateOfBirth: '',
        idOrPassportNumber: 'FP9876543',
      },
    ];

    const vals1 = await resolveOfflineFormValuesForStudent(parsed.suggestedSlots, ctxWithFatherPassport);
    expect(vals1['slot_p:2:hl:0']).toBe('RAHMAN KARIM');
    expect(vals1['slot_p:2:hl:1']).toBe('FP9876543');
    expect(vals1['slot_p:2:hl:2']).toBe('RAHMAN TANVIR');
    expect(vals1['slot_p:2:hl:3']).toBe('R73706971');
    expect(vals1['slot_p:6']).toBe(todayIso);

    const rendered1 = await renderFilledOfflineFormBuffer({
      fileFormat: 'docx',
      fileBuffer: buf,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      slots: parsed.suggestedSlots,
      valuesBySlotId: vals1,
    });
    const paras1 = await extractParagraphTexts(rendered1.buffer);
    const body1 = paras1.find((p) => /My name is/i.test(p)) || '';
    expect(body1).toContain('RAHMAN KARIM');
    expect(body1).toContain('FP9876543');
    expect(body1).toContain('RAHMAN TANVIR');
    expect(body1).toContain('R73706971');
    expect(paras1.find((p) => /签署时间|Date/i.test(p)) || '').toContain(todayIso);

    // Case 2: Father has NO passport number — must stay blank, never leak student's passport R73706971
    const ctxNoFatherPassport = createEmptyStudentFillContext('Tongren University');
    ctxNoFatherPassport.fullName = 'RAHMAN TANVIR';
    ctxNoFatherPassport.passportNumber = 'R73706971';
    ctxNoFatherPassport.profileExt.familyMembers = [
      {
        relation: 'FATHER',
        name: 'RAHMAN KARIM',
        occupation: '',
        organization: '',
        dateOfBirth: '',
        idOrPassportNumber: '',
      },
    ];

    const vals2 = await resolveOfflineFormValuesForStudent(parsed.suggestedSlots, ctxNoFatherPassport);
    expect(vals2['slot_p:2:hl:0']).toBe('RAHMAN KARIM');
    expect(vals2['slot_p:2:hl:1']).toBe('');
    expect(vals2['slot_p:2:hl:3']).toBe('R73706971');

    const rendered2 = await renderFilledOfflineFormBuffer({
      fileFormat: 'docx',
      fileBuffer: buf,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      slots: parsed.suggestedSlots,
      valuesBySlotId: vals2,
    });
    const paras2 = await extractParagraphTexts(rendered2.buffer);
    const body2 = paras2.find((p) => /My name is/i.test(p)) || '';
    const occurrencesOfStudentPassport = body2.split('R73706971').length - 1;
    expect(occurrencesOfStudentPassport).toBe(1);
    expect(body2).not.toContain('MG0056962');
  });

  it('flags stale Tongren saved slots and accepts freshly parsed version slots via shouldAutoReanalyzeDocxSlots', async () => {
    const sponsorParsed = await parseDocxFormStructure(fs.readFileSync(SPONSOR_DOCX_PATH));
    const guardianParsed = await parseDocxFormStructure(fs.readFileSync(GUARDIANSHIP_DOCX_PATH));
    const appParsed = await parseDocxFormStructure(fs.readFileSync(APP_DOCX_PATH));

    for (const parsed of [sponsorParsed, guardianParsed, appParsed]) {
      expect(parsed.suggestedSlots.every((s) => s.parserVersion === CURRENT_DOCX_PARSER_VERSION)).toBe(true);
    }

    expect(
      shouldAutoReanalyzeDocxSlots(sponsorParsed.suggestedSlots, undefined, {
        universityName: 'Tongren University',
        formTitle: 'Financial Sponsor Agreement',
      })
    ).toBe(false);
    expect(
      shouldAutoReanalyzeDocxSlots(guardianParsed.suggestedSlots, undefined, {
        universityName: 'Tongren University',
        formTitle: 'Guardianship letter',
      })
    ).toBe(false);
    expect(
      shouldAutoReanalyzeDocxSlots(appParsed.suggestedSlots, undefined, {
        universityName: 'Tongren University',
        formTitle: 'Application Form for International Students',
      })
    ).toBe(false);

    // Stale sponsor date mapped to fatherName
    const staleSponsor = sponsorParsed.suggestedSlots.map((s) =>
      s.docxLocator === 'p:15' ? { ...s, mappedFieldKey: 'fatherName' } : s
    );
    expect(
      shouldAutoReanalyzeDocxSlots(staleSponsor, undefined, {
        universityName: 'Tongren University',
        formTitle: 'Financial Sponsor Agreement',
      })
    ).toBe(true);

    // Stale guardianship father name mapped to passportNumber
    const staleGuardianName = guardianParsed.suggestedSlots.map((s) =>
      s.docxLocator === 'p:2:hl:0' ? { ...s, mappedFieldKey: 'passportNumber' } : s
    );
    expect(
      shouldAutoReanalyzeDocxSlots(staleGuardianName, undefined, {
        universityName: 'Tongren University',
        formTitle: 'Guardianship letter',
      })
    ).toBe(true);

    // Stale guardianship father passport mapped to student passportNumber
    const staleGuardianPassport = guardianParsed.suggestedSlots.map((s) =>
      s.docxLocator === 'p:2:hl:1' ? { ...s, mappedFieldKey: 'passportNumber' } : s
    );
    expect(
      shouldAutoReanalyzeDocxSlots(staleGuardianPassport, undefined, {
        universityName: 'Tongren University',
        formTitle: 'Guardianship letter',
      })
    ).toBe(true);

    // Stale application form Family Status cell mapped to custom
    const staleAppFamily = appParsed.suggestedSlots.map((s) =>
      s.docxLocator === 't:0:r:43:c:1' ? { ...s, mappedFieldKey: 'custom' } : s
    );
    expect(
      shouldAutoReanalyzeDocxSlots(staleAppFamily, undefined, {
        universityName: 'Tongren University',
        formTitle: 'Application Form for International Students',
      })
    ).toBe(true);
  });
});
