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

const HDU_DOCX_PATH = path.resolve(
  process.cwd(),
  'src/tests/fixtures/docx/hdu.docx'
);

function getTableRowParagraphs(docXml: string, rowIdx: number): string[][] {
  const trs = Array.from(docXml.matchAll(/<w:tr\b[\s\S]*?<\/w:tr>/g)).map((m) => m[0]);
  const tr = trs[rowIdx] || '';
  return Array.from(tr.matchAll(/<w:tc\b[\s\S]*?<\/w:tc>/g)).map((tc) =>
    Array.from(tc[0].matchAll(/<w:p\b[\s\S]*?<\/w:p>/g)).map((p) =>
      p[0]
        .replace(/<[^>]+>/g, '')
        .replace(/\s+/g, ' ')
        .trim()
    )
  );
}

describe('HDU .docx Offline Form Autofill', () => {
  it('splits Date of Expiry and Date of Birth into DD/MM/YY slots, populates both signature todayDate fields, and fits narrow Major & Program values on one line', async () => {
    const buf = fs.readFileSync(HDU_DOCX_PATH);
    const parsed = await parseDocxFormStructure(buf);

    const byLoc = new Map(parsed.suggestedSlots.map((s) => [s.docxLocator, s.mappedFieldKey]));
    expect(byLoc.get('t:0:r:4:c:3:p:1:hl:0')).toBe('passportExpiryDay');
    expect(byLoc.get('t:0:r:4:c:3:p:1:hl:1')).toBe('passportExpiryMonth');
    expect(byLoc.get('t:0:r:4:c:3:p:1:hl:2')).toBe('passportExpiryYear');
    expect(byLoc.get('t:0:r:5:c:1:p:1:hl:0')).toBe('dobDay');
    expect(byLoc.get('t:0:r:5:c:1:p:1:hl:1')).toBe('dobMonth');
    expect(byLoc.get('t:0:r:5:c:1:p:1:hl:2')).toBe('dobYear');

    // Unhighlighted "年 月 日" line must stay skipped so DD/MM/YY stays on 1 clean line
    expect(parsed.suggestedSlots.some((s) => s.docxLocator === 't:0:r:4:c:3:p:0')).toBe(false);
    expect(parsed.suggestedSlots.some((s) => s.docxLocator === 't:0:r:5:c:1:p:0')).toBe(false);

    // Bottom signature dates must both map to todayDate
    expect(byLoc.get('t:0:r:26:c:0:p:4')).toBe('todayDate');
    expect(byLoc.get('t:0:r:27:c:0:p:7')).toBe('todayDate');

    const ctx = createEmptyStudentFillContext('Hangzhou Dianzi University');
    ctx.fullName = 'RABIZADEH SARA';
    ctx.surname = 'RABIZADEH';
    ctx.givenName = 'SARA';
    ctx.passportNumber = 'R73706971';
    ctx.passportExpiryDate = '2030-08-23';
    ctx.dateOfBirth = '2003-11-11';
    ctx.nationality = 'IRANIAN';
    ctx.placeOfBirth = 'SARI';
    ctx.targetMajor = 'Chinese Language 1y';

    const values = await resolveOfflineFormValuesForStudent(parsed.suggestedSlots, ctx);
    const r8c3Slot = parsed.suggestedSlots.find((s) => s.docxLocator === 't:0:r:8:c:3');
    if (r8c3Slot) {
      values[r8c3Slot.id] = 'Chinese Language 1y';
    }

    const out = await renderFilledOfflineFormBuffer({
      fileFormat: 'docx',
      fileBuffer: buf,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      slots: parsed.suggestedSlots,
      valuesBySlotId: values,
    });

    const outZip = await JSZip.loadAsync(out.buffer);
    const outXml = await outZip.file('word/document.xml')!.async('string');
    const today = new Date().toISOString().slice(0, 10);

    // Date of Expiry & Date of Birth split cleanly without repeating YYYY-MM-DD
    const row4 = getTableRowParagraphs(outXml, 4);
    expect(row4[3]).toEqual(['年 月 日', '23 DD 08 MM 2030 YY']);
    expect(outXml).not.toContain('2030-08-23 DD');

    const row5 = getTableRowParagraphs(outXml, 5);
    expect(row5[1]).toEqual(['年 月 日', '11 DD 11 MM 2003 YY']);
    expect(outXml).not.toContain('2003-11-11 DD');

    // Bottom Guarantor & Applicant Signature dates populated with today's date (YYYY-MM-DD)
    const row26 = getTableRowParagraphs(outXml, 26);
    expect(row26[0]?.[0]).toContain('在华事务担保人姓名');
    expect(row26[0]?.[4]).toContain(`日期/Date: ${today}`);

    const row27 = getTableRowParagraphs(outXml, 27);
    expect(row27[0]?.[7]).toContain(`日期/Date: ${today}`);
    expect(outXml).not.toContain('2026-11-25');

    // Narrow Major & Program cell adjusts font size slightly to prevent awkward line wrap of "Chinese Language 1y"
    const row8Xml = Array.from(outXml.matchAll(/<w:tr\b[\s\S]*?<\/w:tr>/g))[8]?.[0] || '';
    const r8c3Xml = Array.from(row8Xml.matchAll(/<w:tc\b[\s\S]*?<\/w:tc>/g))[3]?.[0] || '';
    expect(r8c3Xml).toContain('Chinese Language 1y');
    expect(r8c3Xml).toContain('<w:sz w:val="17"/>');
  });
});
