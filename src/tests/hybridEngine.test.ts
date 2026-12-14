import { describe, expect, it } from 'vitest';
import { runFieldResolutionEngine } from '../server/fieldResolutionEngine.ts';
import type { DocumentInputPayload, IMultimodalExtractor } from '../server/llmProvider.ts';
import type { DocumentType, ScanEngineRoute, ScanEngineStats } from '../types/crm.ts';

function makeDoc(fileName: string, requestedType: DocumentType = 'Auto-detect'): DocumentInputPayload {
  return {
    tempId: `tmp-${fileName}`,
    fileName,
    mimeType: 'image/jpeg',
    buffer: Buffer.from('fake-image-bytes'),
    requestedType,
  };
}

describe('Hybrid 4-Engine Resolution Strategy', () => {
  it('routes Passport/Transcript to deep_vision, batches >=2 supporting docs into batch_4 chunks of 4, falls back missed docs to fast_lite, and records dual_rescue during gap fill', async () => {
    const batchCalls: string[][] = [];
    const singleCalls: string[] = [];
    const gapCalls: string[] = [];

    const extractor: IMultimodalExtractor = {
      async classifyDocument() {
        return 'Other';
      },
      async extractPrimaryDocument(doc, resolvedType) {
        singleCalls.push(`${doc.fileName}:${resolvedType}`);
        if (resolvedType === 'Passport') {
          return {
            passportNumber: 'A12345678',
            surname: 'RAHMAN',
            givenName: 'TARIQ',
            nationality: 'BANGLADESH',
            placeOfBirth: 'DHAKA',
            dateOfBirth: '2004-05-10',
            passportIssueDate: '2022-01-15',
            passportExpiryDate: '2032-01-14',
          };
        }
        if (resolvedType === 'Transcript') {
          return {
            institutionName: 'DHAKA COLLEGE',
            educationLevel: 'senior_high',
            studyStartDate: '2021-07-01',
            graduationOrEndDate: '2023-06-30',
          };
        }
        if (doc.fileName === '6.RecommenderNote.jpg') {
          return {
            docCategory: 'recommendation',
            summary: 'Strong applicant in sciences.',
          };
        }
        return {};
      },
      async extractLightDocumentBatch(items) {
        batchCalls.push(items.map((i) => i.doc.fileName));
        // Deliberately omit 6.RecommenderNote.jpg so engine exercises per-file fast_lite fallback
        return {
          '4.MedicalReport.jpg': {
            detectedType: 'Other',
            docCategory: 'medical',
            issueDate: '2026-08-01',
          },
          '5.PoliceClearance.jpg': {
            detectedType: 'Other',
            docCategory: 'non_criminal',
            issueDate: '2026-08-05',
          },
          '7.BankStatement.jpg': {
            detectedType: 'Bank Certificate',
            docCategory: 'bank_certificate',
            summary: 'Balance verified',
          },
          '8.BirthCert.jpg': {
            detectedType: 'Birth Certificate',
            docCategory: 'birth_certificate',
            fatherName: 'KARIM RAHMAN',
          },
        };
      },
      async extractGapFields(doc) {
        gapCalls.push(doc.fileName);
        return [];
      },
    };

    const routesByFile: Record<string, ScanEngineRoute | undefined> = {};
    let latestStats: ScanEngineStats | undefined;

    const docs: DocumentInputPayload[] = [
      makeDoc('1.Passport.jpg'),
      makeDoc('2.HighSchoolTranscript.jpg'),
      makeDoc('4.MedicalReport.jpg'),
      makeDoc('5.PoliceClearance.jpg'),
      makeDoc('6.RecommenderNote.jpg', 'Other'),
      makeDoc('7.BankStatement.jpg'),
      makeDoc('8.BirthCert.jpg'),
    ];

    const out = await runFieldResolutionEngine(docs, extractor, {
      referenceDateIso: '2026-09-01',
      onFileCompleted: (doc, _type, _extracted, route) => {
        routesByFile[doc.fileName] = route;
      },
      onEngineActivity: (stats) => {
        latestStats = stats;
      },
    });

    // Supporting docs batched in chunks of <= 4 (5 light docs -> chunk of 4 + chunk of 1)
    expect(batchCalls.length).toBe(2);
    expect(batchCalls[0].length).toBe(4);
    expect(batchCalls[1].length).toBe(1);

    // Core docs routed to deep_vision; batched docs to batch_4; missed batch doc fell back to fast_lite
    expect(routesByFile['1.Passport.jpg']).toBe('deep_vision');
    expect(routesByFile['2.HighSchoolTranscript.jpg']).toBe('deep_vision');
    expect(routesByFile['4.MedicalReport.jpg']).toBe('batch_4');
    expect(routesByFile['5.PoliceClearance.jpg']).toBe('batch_4');
    expect(routesByFile['7.BankStatement.jpg']).toBe('batch_4');
    expect(routesByFile['8.BirthCert.jpg']).toBe('batch_4');
    expect(routesByFile['6.RecommenderNote.jpg']).toBe('fast_lite');

    // Dual/rescue triggered in gap-filling pass since phone/email/motherName were unresolved
    expect(gapCalls.length).toBeGreaterThan(0);

    expect(out.engineStats).toEqual({
      deepVision: 2,
      batch4: 4,
      fastLite: 1,
      dualRescue: gapCalls.length,
    });
    expect(latestStats).toEqual(out.engineStats);
    expect(singleCalls).toContain('6.RecommenderNote.jpg:Other');
    expect(out.fields.fatherName.value).toBe('KARIM RAHMAN');
    expect(out.documentValidityAlerts.length).toBe(2);
  });
});
