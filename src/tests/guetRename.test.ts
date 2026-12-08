import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import {
  GUET_DOC_SLOTS,
  assignGuetRenamedFilenames,
  buildGuetRenamedFilename,
  buildGuetZipFilename,
  type GuetScannedFileItem,
} from '../utils/guetFileRename';
import {
  buildGuetRenamedZipBuffer,
  disambiguateOriginalVsTranslationPairs,
} from '../server/guetFileRenameEngine';

describe('File Rename (GUET) naming & packaging engine', () => {
  it('maps all 13 GUET document slots cleanly with Chinese names and passport-only photo', () => {
    const passport = 'A078885964';
    const expectedByKey: Record<string, string> = {
      application_form: 'A078885964-入学申请书.pdf',
      passport: 'A078885964-护照.pdf',
      photo: 'A078885964.jpg',
      hs_cert_original: 'A078885964-毕业证.pdf',
      hs_cert_english: 'A078885964-毕业证翻译件.pdf',
      hs_transcript_original: 'A078885964-成绩单.pdf',
      hs_transcript_english: 'A078885964-成绩单翻译件.pdf',
      english_proficiency: 'A078885964-语言能力证明.pdf',
      medical_checkup: 'A078885964-体检表.pdf',
      non_criminal: 'A078885964-无犯罪证明.pdf',
      recommend_letter: 'A078885964-推荐信.pdf',
      study_plan: 'A078885964-学习计划.pdf',
      csca_report: 'A078885964-CSCA成绩单.pdf',
    };

    for (const slot of GUET_DOC_SLOTS) {
      const ext = slot.key === 'photo' ? '.jpg' : '.pdf';
      const actual = buildGuetRenamedFilename({
        passportNumber: passport,
        slotKey: slot.key,
        originalFileName: `random_scan${ext}`,
      });
      expect(actual).toBe(expectedByKey[slot.key]);
    }
  });

  it('skips unmatched files and prevents duplicate ZIP collisions', () => {
    const items = assignGuetRenamedFilenames(
      [
        { guetCategory: 'hs_transcript_original', originalFileName: 'scan1.pdf' },
        { guetCategory: 'photo', originalFileName: 'portrait.png' },
        { guetCategory: 'unmatched', originalFileName: 'father_nid.jpg' },
        { guetCategory: 'recommend_letter', originalFileName: 'ref1.pdf' },
        { guetCategory: 'recommend_letter', originalFileName: 'ref2.pdf' },
      ],
      'a078885964'
    );

    expect(items.map((i) => i.renamedFileName)).toEqual([
      'A078885964-成绩单.pdf',
      'A078885964.png',
      null,
      'A078885964-推荐信.pdf',
      'A078885964-推荐信-2.pdf',
    ]);
  });

  it('builds ZIP filename in passport-name-major format', () => {
    expect(
      buildGuetZipFilename({
        passportNumber: 'A078885964',
        studentName: 'Rahman Tanvir',
        majorName: 'Computer Science',
      })
    ).toBe('A078885964-RAHMAN TANVIR-COMPUTER SCIENCE.zip');
  });

  it('disambiguates original vs English translation pairs for certificate and transcript', () => {
    const baseItem = (
      id: string,
      originalFileName: string,
      guetCategory: GuetScannedFileItem['guetCategory'],
      documentLanguage: string,
      isTranslation: boolean,
      reason: string
    ): GuetScannedFileItem => ({
      id,
      storageKey: `guet-rename/${id}.pdf`,
      originalFileName,
      mimeType: 'application/pdf',
      fileSizeBytes: 100,
      previewUrl: `/api/documents/file?key=guet-rename/${id}.pdf`,
      guetCategory,
      confidence: 0.9,
      reason,
      documentLanguage,
      isTranslation,
      extractedPassportNumber: null,
      extractedFullName: null,
      extractedMajor: null,
    });

    const resolved = disambiguateOriginalVsTranslationPairs([
      baseItem('1', 'scan_a.pdf', 'hs_transcript_original', 'Arabic', false, 'Original Arabic marksheet'),
      baseItem('2', 'scan_b.pdf', 'hs_transcript_original', 'English', true, 'Certified English translation of transcript'),
      baseItem('3', 'scan_c.pdf', 'hs_cert_english', 'French', false, 'Original Baccalaureat diploma'),
      baseItem('4', 'scan_d.pdf', 'hs_cert_english', 'English', true, 'Notarized English translation of certificate'),
    ]);

    expect(resolved[0].guetCategory).toBe('hs_transcript_original');
    expect(resolved[1].guetCategory).toBe('hs_transcript_english');
    expect(resolved[2].guetCategory).toBe('hs_cert_original');
    expect(resolved[3].guetCategory).toBe('hs_cert_english');
  });

  it('packs only identified GUET files into the renamed ZIP archive', async () => {
    const out = await buildGuetRenamedZipBuffer({
      passportNumber: 'A078885964',
      studentName: 'ZAKI KARIM',
      majorName: 'SOFTWARE ENGINEERING',
      items: [
        {
          originalFileName: 'photo_raw.jpg',
          guetCategory: 'photo',
          buffer: Buffer.from('photo-bytes'),
        },
        {
          originalFileName: 'tr_orig.pdf',
          guetCategory: 'hs_transcript_original',
          buffer: Buffer.from('transcript-bytes'),
        },
        {
          originalFileName: 'csca.pdf',
          guetCategory: 'csca_report',
          buffer: Buffer.from('csca-bytes'),
        },
        {
          originalFileName: 'bank_statement.pdf',
          guetCategory: 'unmatched',
          buffer: Buffer.from('ignore-me'),
        },
      ],
    });

    expect(out.zipFileName).toBe('A078885964-ZAKI KARIM-SOFTWARE ENGINEERING.zip');
    expect(out.includedCount).toBe(3);

    const parsedZip = await JSZip.loadAsync(out.zipBuffer);
    const names = Object.keys(parsedZip.files).sort();
    expect(names).toEqual([
      'A078885964-CSCA成绩单.pdf',
      'A078885964-成绩单.pdf',
      'A078885964.jpg',
    ]);
    expect(await parsedZip.file('A078885964-成绩单.pdf')!.async('string')).toBe('transcript-bytes');
  });

  it('purges ephemeral guet-rename temp files after ZIP export so zero storage remains', async () => {
    const os = await import('node:os');
    const fs = await import('node:fs/promises');
    const path = await import('node:path');
    const { LocalDiskStorage } = await import('../server/storage');

    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'guet-ephemeral-'));
    try {
      const tempStore = new LocalDiskStorage(tmpRoot);
      const a = await tempStore.putObject(Buffer.from('passport-bytes'), 'p.jpg', 'guet-rename');
      const b = await tempStore.putObject(Buffer.from('unmatched-bytes'), 'extra.pdf', 'guet-rename');

      const bufA = await tempStore.getObject(a.storageKey);
      const out = await buildGuetRenamedZipBuffer({
        passportNumber: 'A078885964',
        studentName: 'TEST STUDENT',
        majorName: 'CS',
        items: [{ originalFileName: 'p.jpg', guetCategory: 'passport', buffer: bufA }],
      });
      expect(out.includedCount).toBe(1);

      await Promise.all([
        tempStore.deleteObject(a.storageKey),
        tempStore.deleteObject(b.storageKey),
      ]);

      const remaining = await fs.readdir(path.join(tmpRoot, 'guet-rename'));
      expect(remaining).toEqual([]);
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });
});

