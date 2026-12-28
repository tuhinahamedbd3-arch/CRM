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

const GUANGDONG_TECH_DOCX_PATH = path.resolve(
  process.cwd(),
  'src/tests/fixtures/docx/guangdong_tech.docx'
);

function extractBalancedTopLevelTables(docXml: string): string[] {
  const out: string[] = [];
  let cursor = 0;
  while (cursor < docXml.length) {
    const start = docXml.indexOf('<w:tbl', cursor);
    if (start < 0) break;
    let depth = 0;
    let scan = start;
    let end = docXml.length;
    while (scan < docXml.length) {
      const nextOpen = docXml.indexOf('<w:tbl', scan);
      const nextClose = docXml.indexOf('</w:tbl>', scan);
      if (nextClose < 0) break;
      if (nextOpen >= 0 && nextOpen < nextClose) {
        const ch = docXml[nextOpen + 6];
        if (ch === '>' || ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
          depth++;
        }
        scan = nextOpen + 6;
      } else {
        depth--;
        scan = nextClose + 8;
        if (depth <= 0) {
          end = scan;
          break;
        }
      }
    }
    out.push(docXml.slice(start, end));
    cursor = end;
  }
  return out;
}

function getTableRowCells(tblXml: string, rowIdx: number): string[][] {
  // Mask nested tables before splitting rows/cells
  const masked = tblXml.replace(/<w:tc\b[\s\S]*?<\/w:tc>/g, (tc) => {
    const firstEnd = tc.indexOf('>');
    const inner = tc.slice(firstEnd + 1);
    const cleaned = inner.replace(/<w:tbl\b[\s\S]*?<\/w:tbl>/g, '');
    return tc.slice(0, firstEnd + 1) + cleaned;
  });
  const trs = Array.from(masked.matchAll(/<w:tr\b[\s\S]*?<\/w:tr>/g)).map((m) => m[0]);
  const tr = trs[rowIdx] || '';
  return Array.from(tr.matchAll(/<w:tc\b[\s\S]*?<\/w:tc>/g)).map((tc) =>
    Array.from(tc[0].matchAll(/<w:p\b[\s\S]*?<\/w:p>/g)).map((p) =>
      p[0]
        .replace(/<[^>]+>/g, '')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/\s+/g, ' ')
        .trim()
    )
  );
}

describe('Guangdong Technology College .docx Offline Autofill', () => {
  it('parses row 7 single-value slots, Passport Valid Until, Address & Tel, and Guarantor in China as financialSupporter', async () => {
    const buf = fs.readFileSync(GUANGDONG_TECH_DOCX_PATH);
    const parsed = await parseDocxFormStructure(buf);
    const byLoc = new Map(parsed.suggestedSlots.map((s) => [s.docxLocator, s.mappedFieldKey]));

    // No duplicate :p:0 slots in t:0:r:7
    expect(byLoc.has('t:0:r:7:c:0:p:0')).toBe(false);
    expect(byLoc.has('t:0:r:7:c:1:p:0')).toBe(false);
    expect(byLoc.has('t:0:r:7:c:2:p:0')).toBe(false);
    expect(byLoc.has('t:0:r:7:c:3:p:0')).toBe(false);

    expect(byLoc.get('t:0:r:7:c:0:p:1')).toBe('nativeLanguage');
    expect(byLoc.get('t:0:r:7:c:1:p:1')).toBe('maritalStatus');
    expect(byLoc.get('t:0:r:7:c:2:p:1')).toBe('seniorHighStatus');
    expect(byLoc.get('t:0:r:7:c:3:p:1')).toBe('currentOccupation');

    expect(byLoc.get('t:0:r:4:c:0:p:1')).toBe('passportExpiryDate');

    // Family Members Address & Tel (NOT Phone & Email)
    expect(byLoc.get('t:4:r:1:c:3')).toBe('fatherAddressPhone');
    expect(byLoc.get('t:4:r:2:c:3')).toBe('motherAddressPhone');
    expect(byLoc.get('t:4:r:3:c:3')).toBe('financialSupporterName');

    // Section 7 Guarantor in China -> Father/Mother (financialSupporter*), NOT referee
    expect(byLoc.get('t:6:r:0:c:0')).toBe('financialSupporterName');
    expect(byLoc.get('t:6:r:0:c:1')).toBe('financialSupporterPhone');
    expect(byLoc.get('t:6:r:1:c:0')).toBe('financialSupporterOccupation');
    expect(byLoc.get('t:6:r:1:c:1')).toBe('financialSupporterEmail');

    // Section 6 Referees (MALISHAEDU) untouched
    expect(parsed.suggestedSlots.some((s) => (s.docxLocator || '').startsWith('t:5:'))).toBe(false);

    // Affirmation date
    expect(byLoc.get('t:7:r:0:c:0:p:3')).toBe('todayDate');
  });

  it('fills Passport Valid Until as 年Y 月M 日D, keeps row 7 un-duplicated, fills Family Address & Tel, and fills Guarantor in China with Father', async () => {
    const buf = fs.readFileSync(GUANGDONG_TECH_DOCX_PATH);
    const parsed = await parseDocxFormStructure(buf);

    const ctx = createEmptyStudentFillContext('Guangdong Technology College');
    ctx.fullName = 'SAAD ALDINE MOHAMAD';
    ctx.surname = 'SAAD ALDINE';
    ctx.givenName = 'MOHAMAD';
    ctx.nationality = 'LEBANESE';
    ctx.passportNumber = 'LR3573143';
    ctx.passportExpiryDate = '2029-05-08';
    ctx.dateOfBirth = '2008-12-05';
    ctx.placeOfBirth = 'BEBNINE';
    ctx.phone = '+96103913302';
    ctx.email = 'saadaldine@goedumail.com';
    ctx.address = 'BAIYUN STREET, TRIPOLI, LEBANON';
    ctx.profileExt.gender = 'MALE';
    ctx.profileExt.religion = 'ISLAM';
    ctx.profileExt.maritalStatus = 'SINGLE';
    ctx.profileExt.nativeLanguage = 'ARABIC';
    ctx.profileExt.currentOccupation = 'STUDENT';
    ctx.profileExt.educationHistory = [
      {
        universityName: 'TRIPOLI HIGH SCHOOL',
        studyDuration: '2021-09-01 TO 2024-06-30',
        major: 'SCIENCE',
        educationStatus: 'BACHELOR',
      },
    ];
    ctx.profileExt.familyMembers = [
      {
        relation: 'FATHER',
        name: 'ABED ALFATTAH SAAD ALDINE',
        occupation: 'BUSINESS OWNER',
        organization: '',
        dateOfBirth: '',
        idOrPassportNumber: '',
        phone: '+96103913302',
        email: 'saadaldine@goedumail.com',
        address: 'BAIYUN STREET, TRIPOLI, LEBANON',
      },
      {
        relation: 'MOTHER',
        name: 'DIMA ALMIR',
        occupation: 'BUSINESS OWNER',
        organization: '',
        dateOfBirth: '',
        idOrPassportNumber: '',
        phone: '+96103913302',
        email: 'saadaldine@goedumail.com',
        address: 'BAIYUN STREET, TRIPOLI, LEBANON',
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
    const tbls = extractBalancedTopLevelTables(outXml);

    // 1. Passport Valid Until preserves 年Y 月M 日D format
    const t0Row4 = getTableRowCells(tbls[0], 4);
    expect(t0Row4[0][1]).toBe('有效期至/Passport Valid Until: 2029年Y 05 月M 08 日D');

    // 2. Row 7 cells each have exactly 1 label paragraph + 1 matching value paragraph
    const t0Row7 = getTableRowCells(tbls[0], 7);
    expect(t0Row7[0]).toEqual(['母语Native language:', 'ARABIC']);
    expect(t0Row7[1]).toEqual(['婚姻状况Marital Status:', 'SINGLE']);
    expect(t0Row7[2]).toEqual(['最高学历Highest Education:', 'BACHELOR']);
    expect(t0Row7[3]).toEqual(['职业 Occupation:', 'STUDENT']);

    // 3. Family Members Address & Tel uses Address & Phone (not Email) and preserves Financial Support
    const t4Row1 = getTableRowCells(tbls[4], 1);
    const t4Row2 = getTableRowCells(tbls[4], 2);
    const t4Row3 = getTableRowCells(tbls[4], 3);
    expect(t4Row1[3].join(' ')).toBe('BAIYUN STREET, TRIPOLI, LEBANON & +96103913302');
    expect(t4Row2[3].join(' ')).toBe('BAIYUN STREET, TRIPOLI, LEBANON & +96103913302');
    expect(t4Row3[2].join(' ')).toContain('Financial Support');
    expect(t4Row3[3].join(' ')).toBe('ABED ALFATTAH SAAD ALDINE');

    // 4. Section 6 Referees (MALISHAEDU) stays intact
    const t5Row1 = getTableRowCells(tbls[5], 1);
    expect(t5Row1[0][0]).toBe('MALISHAEDU');

    // 5. Section 7 Guarantor in China uses Father info, NOT MALISHAEDU / STUDENT
    const t6Row0 = getTableRowCells(tbls[6], 0);
    const t6Row1 = getTableRowCells(tbls[6], 1);
    expect(t6Row0[0].join(' ')).toBe('姓名/Name: ABED ALFATTAH SAAD ALDINE');
    expect(t6Row0[1].join(' ')).toBe('联系电话/Telephone:+96103913302');
    expect(t6Row1[0].join(' ')).toBe('职业/ Occupation: BUSINESS OWNER');
    expect(t6Row1[1].join(' ')).toBe('Email: saadaldine@goedumail.com');
  });

  it('falls back to Mother for Guarantor in China when Father record is absent', async () => {
    const buf = fs.readFileSync(GUANGDONG_TECH_DOCX_PATH);
    const parsed = await parseDocxFormStructure(buf);

    const ctx = createEmptyStudentFillContext('Guangdong Technology College');
    ctx.fullName = 'TEST STUDENT';
    ctx.address = '10 MAIN ST, BEIRUT';
    ctx.profileExt.currentOccupation = 'STUDENT';
    ctx.profileExt.familyMembers = [
      {
        relation: 'FATHER',
        name: '',
        occupation: '',
        organization: '',
        dateOfBirth: '',
        idOrPassportNumber: '',
      },
      {
        relation: 'MOTHER',
        name: 'DIMA ALMIR',
        occupation: 'TEACHER',
        organization: '',
        dateOfBirth: '',
        idOrPassportNumber: '',
        phone: '+96170112233',
        email: 'dima@example.com',
        address: '10 MAIN ST, BEIRUT',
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
    const tbls = extractBalancedTopLevelTables(outXml);

    const t6Row0 = getTableRowCells(tbls[6], 0);
    const t6Row1 = getTableRowCells(tbls[6], 1);
    expect(t6Row0[0].join(' ')).toBe('姓名/Name: DIMA ALMIR');
    expect(t6Row0[1].join(' ')).toBe('联系电话/Telephone:+96170112233');
    expect(t6Row1[0].join(' ')).toBe('职业/ Occupation: TEACHER');
    expect(t6Row1[1].join(' ')).toBe('Email: dima@example.com');
  });
});
