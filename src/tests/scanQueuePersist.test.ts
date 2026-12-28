import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { isTransientDbError } from '../db/index.ts';
import type { DocumentInputPayload, IMultimodalExtractor } from '../server/llmProvider.ts';
import {
  ScanQueueManager,
  sanitizePgText,
  sanitizeScanRecordForPg,
  type PersistedScanJobRecord,
} from '../server/scanQueue.ts';
import { LocalDiskStorage } from '../server/storage.ts';

describe('ScanQueue PostgreSQL Persistence & Sanitization', () => {
  it('strips NUL bytes, lone surrogates, and non-finite numbers while preserving valid Unicode', () => {
    expect(sanitizePgText('hello\u0000world\uD800test\uDC00!')).toBe('helloworldtest!');
    expect(sanitizePgText('中文 玛里莎 বাংলা 🎓')).toBe('中文 玛里莎 বাংলা 🎓');

    const dirtyRecord: PersistedScanJobRecord = {
      jobId: '11111111-2222-4333-8444-555555555555',
      ownerUid: 'user\u0000-1',
      status: 'completed',
      createdAt: 1700000000000,
      updatedAt: 1700000001000,
      activePassMessage: 'Done\u0000!',
      fileProgress: {
        'bad\u0000.pdf': {
          fileName: 'bad\u0000.pdf',
          progress: 100,
          stage: 'Extracted\u0000',
        },
      },
      liveFindings: [
        {
          key: 'surname\u0000',
          label: 'Surname',
          value: 'AHM\u0000ED\uD800',
          source: 'passport.pdf\u0000',
          isFallback: false,
        },
      ],
      inputDocs: [],
      result: {
        jobId: '11111111-2222-4333-8444-555555555555',
        elapsedMs: Number.NaN,
        documents: [],
        fields: {},
        otherMetadata: [
          {
            fileName: 'bad\u0000.pdf',
            documentType: 'Other',
            personName: 'line1\u0000line2',
          },
        ],
        documentValidityAlerts: [],
        crossDocWarnings: [],
        scholaroInfo: {
          country: 'BANGLADESH\u0000',
          level: 'Senior High',
          durationYears: 2,
          source: 'scholaro',
          sourceUrl: 'https://scholaro.com',
          note: '',
        },
      },
      error: 'warn\u0000msg',
      workerInstanceId: 'inst\u00001',
      workerPid: 123,
    };

    const clean = sanitizeScanRecordForPg(dirtyRecord);
    expect(clean.ownerUid).toBe('user-1');
    expect(clean.activePassMessage).toBe('Done!');
    expect(clean.fileProgress['bad.pdf']?.stage).toBe('Extracted');
    expect(clean.liveFindings[0].value).toBe('AHMED');
    expect(clean.result?.elapsedMs).toBeNull();
    expect(clean.result?.otherMetadata).toEqual([
      {
        fileName: 'bad.pdf',
        documentType: 'Other',
        personName: 'line1line2',
      },
    ]);
    expect(clean.error).toBe('warnmsg');
    expect(JSON.stringify(clean)).not.toContain('\\u0000');
  });

  it('detects transient Drizzle/Postgres connection errors via cause chain', () => {
    const wrappedTimeout = Object.assign(new Error('Failed query: insert into "scan_jobs"'), {
      cause: new Error('Connection terminated due to connection timeout'),
    });
    expect(isTransientDbError(wrappedTimeout)).toBe(true);

    const wrappedReset = Object.assign(new Error('Failed query'), {
      cause: Object.assign(new Error('read ECONNRESET'), { code: '08006' }),
    });
    expect(isTransientDbError(wrappedReset)).toBe(true);

    const constraintErr = Object.assign(new Error('Failed query'), {
      cause: Object.assign(new Error('duplicate key value'), { code: '23505' }),
    });
    expect(isTransientDbError(constraintErr)).toBe(false);
  });

  it('serializes concurrent DB writes and retries transient connection drops without failing', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-scan-persist-'));
    const storage = new LocalDiskStorage(path.join(tmpRoot, 'files'));
    const jobDir = path.join(tmpRoot, 'jobs');

    let inFlight = 0;
    let maxConcurrent = 0;
    let attempts = 0;
    const savedStatuses: string[] = [];

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    try {
      const storedDoc = await storage.putObject(
        Buffer.from('mock-doc'),
        '1.Passport\u0000.jpg',
        'scans'
      );

      const manager = new ScanQueueManager({
        jobDir,
        storage,
        enableDb: true,
        extractorFactory: () =>
          ({
            async classifyDocument(doc: DocumentInputPayload) {
              return doc.requestedType === 'Auto-detect' ? 'Passport' : doc.requestedType;
            },
            async extractPrimaryDocument() {
              return {
                passportNumber: 'PERSIST\u0000123',
                surname: 'DOE',
                givenName: 'JANE',
              };
            },
            async extractGapFields() {
              return [];
            },
          }) satisfies IMultimodalExtractor,
        dbPersistFn: async (record) => {
          inFlight += 1;
          maxConcurrent = Math.max(maxConcurrent, inFlight);
          attempts += 1;
          try {
            await new Promise((r) => setTimeout(r, 20));
            if (attempts === 1) {
              throw Object.assign(new Error('Failed query: insert into "scan_jobs"'), {
                cause: new Error('Connection terminated unexpectedly'),
              });
            }
            expect(JSON.stringify(record)).not.toContain('\\u0000');
            savedStatuses.push(record.status);
          } finally {
            inFlight -= 1;
          }
        },
      });

      const jobId = await manager.enqueueJob('staff-persist-1', [
        {
          tempId: 't1',
          fileName: '1.Passport\u0000.jpg',
          mimeType: 'image/jpeg',
          buffer: Buffer.from('mock-doc'),
          requestedType: 'Passport',
          storageKey: storedDoc.storageKey,
          previewUrl: '/api/documents/file?key=test',
        },
      ]);

      for (let i = 0; i < 80; i += 1) {
        if (manager.getJob(jobId)?.status === 'completed') break;
        await new Promise((r) => setTimeout(r, 25));
      }
      // Allow any trailing coalesced DB write to settle
      await new Promise((r) => setTimeout(r, 80));

      expect(manager.getJob(jobId)?.status).toBe('completed');
      expect(maxConcurrent).toBe(1);
      expect(savedStatuses[savedStatuses.length - 1]).toBe('completed');
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
