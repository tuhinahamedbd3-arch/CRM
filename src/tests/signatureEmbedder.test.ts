import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import {
  decodeSignatureBase64,
  embedSignaturesIntoDocxZip,
} from '../server/offlineForm/signatureEmbedder';

const FIXTURES_DIR = path.resolve(process.cwd(), 'src/tests/fixtures/docx');

const TINY_PNG_BASE64 =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FAP5FDvcfRYWgAAAAAElFTkSuQmCC';

describe('Signature Pad DOCX Embedding', () => {
  it('validates PNG/JPEG base64 signatures and rejects invalid or empty payloads', () => {
    expect(decodeSignatureBase64('')).toBeNull();
    expect(decodeSignatureBase64('not-an-image')).toBeNull();
    expect(decodeSignatureBase64('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=')).toBeNull();
    const valid = decodeSignatureBase64(TINY_PNG_BASE64);
    expect(valid).not.toBeNull();
    expect(valid!.length).toBeGreaterThan(10);
  });

  it('places applicant signature cleanly on GUET without touching date or disclaimer text', async () => {
    const sigBuf = decodeSignatureBase64(TINY_PNG_BASE64)!;
    const zip = await JSZip.loadAsync(fs.readFileSync(path.join(FIXTURES_DIR, 'guet_app.docx')));
    const res = await embedSignaturesIntoDocxZip(zip, { applicantSignatureBuffer: sigBuf });

    expect(res.applicantInsertedCount).toBe(1);
    expect(res.sponsorInsertedCount).toBe(0);
    expect(zip.file('word/media/crm_applicant_sig.png')).not.toBeNull();

    const xml = await zip.file('word/document.xml')!.async('string');
    const rels = await zip.file('word/_rels/document.xml.rels')!.async('string');
    const sigRid = rels.match(/Id="([^"]+)"[^>]*Target="media\/crm_applicant_sig\.png"/i)?.[1];
    expect(sigRid).toBeTruthy();
    expect(xml).toContain(`r:embed="${sigRid}"`);
    expect(xml).toContain('The application is invalid without the applicant’s signature');
    expect(xml).toContain('日期/Date');
  });

  it('separates applicant and sponsor/guardian signatures on Tongren, NCWU, Guangdong Tech, HDU, and HZNU forms', async () => {
    const appSig = decodeSignatureBase64(TINY_PNG_BASE64)!;
    const sponsorSig = decodeSignatureBase64(TINY_PNG_BASE64)!;

    const cases: Array<{ file: string; minApp: number; minSponsor: number }> = [
      { file: 'tongren_app.docx', minApp: 1, minSponsor: 1 },
      { file: 'tongren_sponsor.docx', minApp: 0, minSponsor: 1 },
      { file: 'tongren_guardianship.docx', minApp: 0, minSponsor: 1 },
      { file: 'ncwu.docx', minApp: 1, minSponsor: 0 },
      { file: 'guangdong_tech.docx', minApp: 1, minSponsor: 0 },
      { file: 'hdu.docx', minApp: 1, minSponsor: 1 },
      { file: 'hznu_guarantor.docx', minApp: 0, minSponsor: 1 },
    ];

    for (const c of cases) {
      const zip = await JSZip.loadAsync(fs.readFileSync(path.join(FIXTURES_DIR, c.file)));
      const res = await embedSignaturesIntoDocxZip(zip, {
        applicantSignatureBuffer: appSig,
        sponsorSignatureBuffer: sponsorSig,
      });
      expect(res.applicantInsertedCount, `${c.file} applicant`).toBeGreaterThanOrEqual(c.minApp);
      expect(res.sponsorInsertedCount, `${c.file} sponsor`).toBeGreaterThanOrEqual(c.minSponsor);
      const xml = await zip.file('word/document.xml')!.async('string');
      if (c.minApp > 0) expect(xml, `${c.file} keeps ApplicantSignature`).toContain('name="ApplicantSignature"');
      if (c.minSponsor > 0) expect(xml, `${c.file} keeps SponsorSignature`).toContain('name="SponsorSignature"');
    }
  });
});
