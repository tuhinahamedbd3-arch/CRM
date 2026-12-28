import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import {
  applyPermanentOfflineFormRulesToSlots,
  createEmptyStudentFillContext,
  parseDocxFormStructure,
  renderFilledOfflineFormBuffer,
  resolveOfflineFormValuesForStudent,
} from '../server/offlineFormEngine';
import type { OfflineFormSlot } from '../types/crm';

const HZNU_DOCX_PATH = path.resolve(
  process.cwd(),
  'src/tests/fixtures/docx/hznu_guarantor.docx'
);

function getTableCellsText(docXml: string, tableIdx: number, rowIdx: number): string[] {
  const tbls = Array.from(docXml.matchAll(/<w:tbl\b[\s\S]*?<\/w:tbl>/g)).map((m) => m[0]);
  const trs = Array.from((tbls[tableIdx] || '').matchAll(/<w:tr\b[\s\S]*?<\/w:tr>/g)).map(
    (m) => m[0]
  );
  const tr = trs[rowIdx] || '';
  return Array.from(tr.matchAll(/<w:tc\b[\s\S]*?<\/w:tc>/g)).map((tc) =>
    Array.from(tc[0].matchAll(/<w:p\b[\s\S]*?<\/w:p>/g))
      .map((p) => p[0].replace(/<[^>]+>/g, '').trim())
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

describe('HZNU Statement of Financial Support .docx Guarantor Mapping', () => {
  it('maps Guarantor Family Name to fatherName, keeps Guarantor Given Name blank, and maps Passport or ID No. to fatherIdOrPassport', async () => {
    const buf = fs.readFileSync(HZNU_DOCX_PATH);
    const parsed = await parseDocxFormStructure(buf);
    const byLoc = new Map(parsed.suggestedSlots.map((s) => [s.docxLocator, s.mappedFieldKey]));

    // Section I: Applicant
    expect(byLoc.get('t:0:r:0:c:1:p:1')).toBe('surname');
    expect(byLoc.get('t:0:r:0:c:3:p:1')).toBe('givenName');
    expect(byLoc.get('t:0:r:2:c:3:p:1')).toBe('passportNumber');

    // Section II: Guarantor (Father)
    expect(byLoc.get('t:1:r:0:c:1:p:1')).toBe('fatherName');
    expect(byLoc.get('t:1:r:0:c:3')).toBe('clearMask');
    expect(byLoc.get('t:1:r:3:c:3')).toBe('fatherIdOrPassport');
  });

  it('fills Father full name into Guarantor Family Name, leaves Given Name empty, and puts Father passport only in Passport or ID No.', async () => {
    const buf = fs.readFileSync(HZNU_DOCX_PATH);
    const parsed = await parseDocxFormStructure(buf);

    const ctx = createEmptyStudentFillContext('Hangzhou Normal University');
    ctx.fullName = 'SAAD ALDINE MOHAMAD';
    ctx.surname = 'SAAD ALDINE';
    ctx.givenName = 'MOHAMAD';
    ctx.dateOfBirth = '2008-12-05';
    ctx.nationality = 'LEBANESE';
    ctx.passportNumber = 'LR3573143';
    ctx.profileExt.gender = 'MALE';
    ctx.profileExt.familyMembers = [
      {
        relation: 'FATHER',
        name: 'SAAD ALDINE AHMED',
        occupation: 'TRADER',
        organization: '',
        dateOfBirth: '1979-07-11',
        idOrPassportNumber: 'A07777777',
        phone: '+96103913302',
        email: 'saadaldine@goedumail.com',
        address: '',
      },
    ];

    const values = await resolveOfflineFormValuesForStudent(parsed.suggestedSlots, ctx);
    const out = await renderFilledOfflineFormBuffer({
      fileFormat: 'docx',
      fileBuffer: buf,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      slots: parsed.suggestedSlots,
      valuesBySlotId: values,
    });

    const outZip = await JSZip.loadAsync(out.buffer);
    const outXml = await outZip.file('word/document.xml')!.async('string');

    const gRow0 = getTableCellsText(outXml, 1, 0);
    expect(gRow0).toEqual([
      '护照姓/Family Name',
      'SAAD ALDINE AHMED',
      '护照名/Given Name',
      '',
    ]);

    const gRow3 = getTableCellsText(outXml, 1, 3);
    expect(gRow3).toEqual([
      '国籍/Nationality',
      'LEBANESE',
      '护照或证件号码/ Passport or ID No.',
      'A07777777',
    ]);
  });

  it('keeps both Guarantor Given Name and Passport or ID No. blank when Father passport number is absent', async () => {
    const buf = fs.readFileSync(HZNU_DOCX_PATH);
    const parsed = await parseDocxFormStructure(buf);

    const ctx = createEmptyStudentFillContext('Hangzhou Normal University');
    ctx.fullName = 'MAHMOUD ALI MKHTAR SALEM';
    ctx.surname = 'MAHMOUD';
    ctx.givenName = 'ALI MKHTAR SALEM';
    ctx.dateOfBirth = '2006-07-19';
    ctx.nationality = 'LIBYAN';
    ctx.passportNumber = 'AF288631';
    ctx.profileExt.gender = 'MALE';
    ctx.profileExt.familyMembers = [
      {
        relation: 'FATHER',
        name: 'MKHTAR SALEM OMAR MAHMOUD',
        occupation: '',
        organization: '',
        dateOfBirth: '1973-11-01',
        idOrPassportNumber: '',
        phone: '+218918739424',
        email: 'mahmoud631@goedumail.com',
        address: '',
      },
    ];

    const values = await resolveOfflineFormValuesForStudent(parsed.suggestedSlots, ctx);
    const out = await renderFilledOfflineFormBuffer({
      fileFormat: 'docx',
      fileBuffer: buf,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      slots: parsed.suggestedSlots,
      valuesBySlotId: values,
    });

    const outZip = await JSZip.loadAsync(out.buffer);
    const outXml = await outZip.file('word/document.xml')!.async('string');

    const gRow0 = getTableCellsText(outXml, 1, 0);
    expect(gRow0).toEqual([
      '护照姓/Family Name',
      'MKHTAR SALEM OMAR MAHMOUD',
      '护照名/Given Name',
      '',
    ]);

    const gRow3 = getTableCellsText(outXml, 1, 3);
    expect(gRow3).toEqual([
      '国籍/Nationality',
      'LIBYAN',
      '护照或证件号码/ Passport or ID No.',
      '',
    ]);
  });

  it('self-heals previously saved template slots where Guarantor Family Name and Given Name were misclassified as fatherIdOrPassport', () => {
    const legacySlots: OfflineFormSlot[] = [
      {
        id: 'app_surname',
        page: 1,
        xPct: 0,
        yPct: 0,
        wPct: 0,
        hPct: 0,
        docxLocator: 't:0:r:0:c:1:p:1',
        detectedLabel: '护照姓/Family Name',
        mappedFieldKey: 'surname',
      },
      {
        id: 'app_given',
        page: 1,
        xPct: 0,
        yPct: 0,
        wPct: 0,
        hPct: 0,
        docxLocator: 't:0:r:0:c:3:p:1',
        detectedLabel: '护照名/Given Name',
        mappedFieldKey: 'givenName',
      },
      {
        id: 'guarantor_surname',
        page: 1,
        xPct: 0,
        yPct: 0,
        wPct: 0,
        hPct: 0,
        docxLocator: 't:1:r:0:c:1:p:1',
        detectedLabel: '护照姓/Family Name',
        mappedFieldKey: 'fatherIdOrPassport',
      },
      {
        id: 'guarantor_given',
        page: 1,
        xPct: 0,
        yPct: 0,
        wPct: 0,
        hPct: 0,
        docxLocator: 't:1:r:0:c:3',
        detectedLabel: '护照名/Given Name',
        mappedFieldKey: 'fatherIdOrPassport',
      },
      {
        id: 'guarantor_passport',
        page: 1,
        xPct: 0,
        yPct: 0,
        wPct: 0,
        hPct: 0,
        docxLocator: 't:1:r:3:c:3',
        detectedLabel: '护照或证件号码/ Passport or ID No.',
        mappedFieldKey: 'fatherIdOrPassport',
      },
    ];

    const normalized = applyPermanentOfflineFormRulesToSlots(legacySlots);
    const byId = new Map(normalized.map((s) => [s.id, s.mappedFieldKey]));
    expect(byId.get('app_surname')).toBe('surname');
    expect(byId.get('app_given')).toBe('givenName');
    expect(byId.get('guarantor_surname')).toBe('fatherName');
    expect(byId.get('guarantor_given')).toBe('clearMask');
    expect(byId.get('guarantor_passport')).toBe('fatherIdOrPassport');
  });
});
