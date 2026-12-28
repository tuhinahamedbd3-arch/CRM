import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import {
  NORMAL_DOC_SLOTS,
  assignNormalRenamedFilenames,
  buildNormalZipFilename,
  type NormalScannedFileItem,
} from '../utils/normalFileRename';
import {
  buildNormalRenamedZipBuffer,
  disambiguateNormalPairs,
} from '../server/normalFileRenameEngine';

describe('Normal File Rename (numbered 1-17) engine', () => {
  it('supports all 32 exact numbered document target names requested', () => {
    const targets = NORMAL_DOC_SLOTS.map((s) => s.targetName);
    expect(targets).toEqual([
      '1.Passport',
      '2.Bachelor Degree Certificate',
      '2.Bachelor Degree Translated Certificate',
      '2. High School Certificate',
      '3. Bachelor Degree Transcript',
      '3.Bachelor Degree Translated Transcript',
      '3. High School Transcript',
      '4.English Proficiency Certificate',
      '4.HSK',
      '5.Medical Report',
      '5.Medical Report-1',
      '5.Medical Report-2',
      '6.Non Criminal Certificate',
      '7.Bank Statement',
      '8.Photo',
      '9.Recommendation Letter-1',
      '9.Recommendation Letter-2',
      '10.Research Proposal',
      '11.Work Certificate',
      '12.Publication(If Any)',
      '13.Resume',
      '13.Application Form',
      '13.CV',
      '14.Award Certificate',
      '15.Father’s ID',
      '15.Mother’s ID',
      '15.Student ID',
      '16.Salary Certificate (If Any)',
      'Bank Transections',
      'Introduction Video',
      '16. Birth Certificate',
      '17. Family Record',
    ]);
  });

  it('auto-numbers multiple medical reports & recommendation letters and keeps extensions intact', () => {
    const out = assignNormalRenamedFilenames([
      { normalCategory: 'passport', originalFileName: 'IMG_123.pdf' },
      { normalCategory: 'medical_report', originalFileName: 'med_a.pdf' },
      { normalCategory: 'medical_report', originalFileName: 'med_b.jpg' },
      { normalCategory: 'medical_report', originalFileName: 'med_c.png' },
      { normalCategory: 'recommendation_letter_1', originalFileName: 'prof1.pdf' },
      { normalCategory: 'recommendation_letter_1', originalFileName: 'prof2.docx' },
      { normalCategory: 'introduction_video', originalFileName: 'self_intro.mp4' },
      { normalCategory: 'father_id', originalFileName: 'nid_dad.jpg' },
      { normalCategory: 'birth_certificate', originalFileName: 'bc.pdf' },
      { normalCategory: 'family_record', originalFileName: 'family.pdf' },
      { normalCategory: 'unmatched', originalFileName: 'random.txt' },
    ]);

    expect(out.map((i) => i.renamedFileName)).toEqual([
      '1.Passport.pdf',
      '5.Medical Report.pdf',
      '5.Medical Report-1.jpg',
      '5.Medical Report-2.png',
      '9.Recommendation Letter-1.pdf',
      '9.Recommendation Letter-2.docx',
      'Introduction Video.mp4',
      '15.Father’s ID.jpg',
      '16. Birth Certificate.pdf',
      '17. Family Record.pdf',
      null,
    ]);
  });

  it('disambiguates Bachelor original vs translated certificate & transcript and pairs recommendation letters', () => {
    const makeItem = (
      id: string,
      originalFileName: string,
      normalCategory: NormalScannedFileItem['normalCategory'],
      documentLanguage: string,
      isTranslation: boolean,
      reason: string
    ): NormalScannedFileItem => ({
      id,
      storageKey: `normal-rename/${id}.pdf`,
      originalFileName,
      mimeType: 'application/pdf',
      fileSizeBytes: 120,
      previewUrl: `/api/documents/file?key=normal-rename/${id}.pdf`,
      normalCategory,
      confidence: 0.9,
      reason,
      documentLanguage,
      isTranslation,
      extractedFullName: null,
    });

    const resolved = disambiguateNormalPairs([
      makeItem('1', 'deg_ar.pdf', 'bachelor_cert', 'Arabic', false, 'Original Bachelor diploma'),
      makeItem('2', 'deg_en.pdf', 'bachelor_cert', 'English', true, 'Certified English translation'),
      makeItem('3', 'rec_a.pdf', 'recommendation_letter_1', 'English', false, 'First referee'),
      makeItem('4', 'rec_b.pdf', 'recommendation_letter_1', 'English', false, 'Second referee'),
    ]);

    expect(resolved[0].normalCategory).toBe('bachelor_cert');
    expect(resolved[1].normalCategory).toBe('bachelor_cert_translated');
    expect(resolved[2].normalCategory).toBe('recommendation_letter_1');
    expect(resolved[3].normalCategory).toBe('recommendation_letter_2');
  });

  it('packs all renamed files inside ONE folder inside the downloaded ZIP', async () => {
    expect(buildNormalZipFilename('  TANVIR AHMED  ')).toBe('TANVIR AHMED.zip');

    const res = await buildNormalRenamedZipBuffer({
      folderName: 'TANVIR AHMED',
      items: [
        { originalFileName: 'scan1.pdf', normalCategory: 'passport', buffer: Buffer.from('p') },
        { originalFileName: 'pic.png', normalCategory: 'photo', buffer: Buffer.from('img') },
        { originalFileName: 'tx.pdf', normalCategory: 'bank_transactions', buffer: Buffer.from('tx') },
        { originalFileName: 'intro.mp4', normalCategory: 'introduction_video', buffer: Buffer.from('vid') },
      ],
    });

    expect(res.zipFileName).toBe('TANVIR AHMED.zip');
    expect(res.folderName).toBe('TANVIR AHMED');
    expect(res.includedCount).toBe(4);

    const parsedZip = await JSZip.loadAsync(res.zipBuffer);
    const fileKeys = Object.entries(parsedZip.files)
      .filter(([, f]) => !f.dir)
      .map(([name]) => name)
      .sort();

    expect(fileKeys).toEqual([
      'TANVIR AHMED/1.Passport.pdf',
      'TANVIR AHMED/8.Photo.png',
      'TANVIR AHMED/Bank Transections.pdf',
      'TANVIR AHMED/Introduction Video.mp4',
    ]);
  });
});
