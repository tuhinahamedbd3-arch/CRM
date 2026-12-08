import crypto from 'node:crypto';
import type { Response } from 'express';
import type {
  DocumentType,
  ScanJobResult,
  ScanSSEEvent,
  UploadedScanDocRef,
} from '../types/crm.ts';
import { runFieldResolutionEngine } from './fieldResolutionEngine.ts';
import {
  createMultimodalExtractor,
  type DocumentInputPayload,
} from './llmProvider.ts';

interface JobFileProgress {
  fileName: string;
  progress: number;
  stage: string;
  detectedType?: DocumentType;
}

interface JobLiveFinding {
  key: string;
  label: string;
  value: string;
  source: string;
  isFallback: boolean;
}

interface ScanJobState {
  jobId: string;
  ownerUid: string;
  status: 'queued' | 'processing' | 'completed' | 'failed';
  createdAt: number;
  events: ScanSSEEvent[];
  subscribers: Set<Response>;
  heartbeats: Map<Response, ReturnType<typeof setInterval>>;
  activePassMessage: string;
  fileProgress: Record<string, JobFileProgress>;
  liveFindings: JobLiveFinding[];
  result?: ScanJobResult;
  error?: string;
}

class ScanQueueManager {
  private readonly jobs = new Map<string, ScanJobState>();

  enqueueJob(
    ownerUid: string,
    docs: Array<DocumentInputPayload & { storageKey: string; previewUrl: string }>
  ): string {
    const jobId = crypto.randomUUID();
    const initialProgress: Record<string, JobFileProgress> = {};
    for (const d of docs) {
      initialProgress[d.fileName] = {
        fileName: d.fileName,
        progress: 25,
        stage: 'Queued for parallel AI vision scan',
      };
    }

    const state: ScanJobState = {
      jobId,
      ownerUid,
      status: 'queued',
      createdAt: Date.now(),
      events: [],
      subscribers: new Set(),
      heartbeats: new Map(),
      activePassMessage: `Processing ${docs.length} document(s) concurrently...`,
      fileProgress: initialProgress,
      liveFindings: [],
    };
    this.jobs.set(jobId, state);

    // Run asynchronously inside worker tick so POST /api/scan returns immediately with jobId
    setImmediate(() => {
      void this.processJob(state, docs);
    });

    // Clean jobs older than 45 minutes
    const cutoff = Date.now() - 45 * 60 * 1000;
    for (const [id, j] of this.jobs.entries()) {
      if (j.createdAt < cutoff) {
        this.jobs.delete(id);
      }
    }

    return jobId;
  }

  getJob(jobId: string): ScanJobState | undefined {
    return this.jobs.get(jobId);
  }

  private cleanupSubscriber(job: ScanJobState, res: Response): void {
    const timer = job.heartbeats.get(res);
    if (timer) {
      clearInterval(timer);
      job.heartbeats.delete(res);
    }
    job.subscribers.delete(res);
  }

  subscribeSSE(jobId: string, ownerUid: string, res: Response): boolean {
    const job = this.jobs.get(jobId);
    if (!job || job.ownerUid !== ownerUid) return false;

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    // Replay buffered events so fast jobs never miss progress on subscribe
    for (const evt of job.events) {
      res.write(`data: ${JSON.stringify(evt)}\n\n`);
    }

    if (job.status === 'completed' || job.status === 'failed') {
      res.end();
      return true;
    }

    job.subscribers.add(res);

    // 4-second keepalive heartbeat prevents Cloud Run / Envoy / browser idle stream disconnects
    const heartbeat = setInterval(() => {
      try {
        if (!res.writableEnded) {
          res.write(': keepalive\n\n');
        }
      } catch {
        this.cleanupSubscriber(job, res);
      }
    }, 4000);
    job.heartbeats.set(res, heartbeat);

    res.on('close', () => {
      this.cleanupSubscriber(job, res);
    });
    return true;
  }

  private emit(job: ScanJobState, event: ScanSSEEvent): void {
    if (event.type === 'pass_started' && event.message) {
      job.activePassMessage = event.message;
    } else if (event.type === 'file_progress' && event.fileName) {
      job.fileProgress[event.fileName] = {
        fileName: event.fileName,
        progress: event.progress ?? 50,
        stage: event.stage || 'Scanning...',
        detectedType: event.detectedType,
      };
    } else if (event.type === 'field_found' && event.fieldKey) {
      job.liveFindings = [
        {
          key: event.fieldKey,
          label: event.fieldLabel || event.fieldKey,
          value: event.fieldValue || '',
          source: event.sourceDocument || '',
          isFallback: event.sourceType === 'fallback',
        },
        ...job.liveFindings.filter((f) => f.key !== event.fieldKey),
      ].slice(0, 30);
    }

    job.events.push(event);
    const payload = `data: ${JSON.stringify(event)}\n\n`;
    const isTerminal = event.type === 'job_completed' || event.type === 'job_failed';

    for (const sub of Array.from(job.subscribers)) {
      try {
        if (!sub.writableEnded) {
          sub.write(payload);
        }
        if (isTerminal) {
          if (!sub.writableEnded) sub.end();
          this.cleanupSubscriber(job, sub);
        }
      } catch {
        this.cleanupSubscriber(job, sub);
      }
    }
  }

  private async processJob(
    job: ScanJobState,
    docs: Array<DocumentInputPayload & { storageKey: string; previewUrl: string }>
  ): Promise<void> {
    const startedAt = Date.now();
    job.status = 'processing';

    this.emit(job, {
      type: 'job_started',
      jobId: job.jobId,
      timestamp: Date.now(),
      message: `Processing ${docs.length} document(s) concurrently...`,
    });

    for (const doc of docs) {
      this.emit(job, {
        type: 'file_progress',
        jobId: job.jobId,
        timestamp: Date.now(),
        tempId: doc.tempId,
        fileName: doc.fileName,
        progress: 40,
        stage: 'Queued for parallel AI vision scan',
      });
    }

    try {
      const extractor = createMultimodalExtractor();
      const engineResult = await runFieldResolutionEngine(docs, extractor, {
        onPassStarted: (pass, message) => {
          this.emit(job, {
            type: 'pass_started',
            jobId: job.jobId,
            timestamp: Date.now(),
            pass,
            message,
          });
        },
        onFileCompleted: (doc, detectedType) => {
          this.emit(job, {
            type: 'file_progress',
            jobId: job.jobId,
            timestamp: Date.now(),
            tempId: doc.tempId,
            fileName: doc.fileName,
            detectedType,
            progress: 100,
            stage: `Extracted (${detectedType})`,
          });
        },
        onFieldFound: (field) => {
          this.emit(job, {
            type: 'field_found',
            jobId: job.jobId,
            timestamp: Date.now(),
            fieldKey: field.key,
            fieldLabel: field.label,
            fieldValue: field.value || '',
            sourceDocument: field.source_document,
            sourceType: field.source_type,
          });
        },
      });

      const docRefs: UploadedScanDocRef[] = docs.map((d) => ({
        tempId: d.tempId,
        fileName: d.fileName,
        mimeType: d.mimeType,
        fileSizeBytes: d.buffer.byteLength,
        requestedType: d.requestedType,
        detectedType:
          (engineResult.detectedTypesByTempId[d.tempId] as DocumentType) || d.requestedType,
        storageKey: d.storageKey,
        previewUrl: d.previewUrl,
      }));

      const finalResult: ScanJobResult = {
        jobId: job.jobId,
        elapsedMs: Date.now() - startedAt,
        documents: docRefs,
        fields: engineResult.fields,
        otherMetadata: engineResult.otherMetadata,
        documentValidityAlerts: engineResult.documentValidityAlerts,
        englishProficiency: engineResult.englishProficiency,
        cscaScoreReport: engineResult.cscaScoreReport,
        studentInChina: engineResult.studentInChina,
        chineseStudyCertificate: engineResult.chineseStudyCertificate,
        chineseVisa: engineResult.chineseVisa,
        scholaroInfo: engineResult.scholaroInfo,
        portfolioProfile: engineResult.portfolioProfile,
      };

      job.result = finalResult;
      job.status = 'completed';

      this.emit(job, {
        type: 'job_completed',
        jobId: job.jobId,
        timestamp: Date.now(),
        result: finalResult,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Scan pipeline failed.';
      job.status = 'failed';
      job.error = msg;
      this.emit(job, {
        type: 'job_failed',
        jobId: job.jobId,
        timestamp: Date.now(),
        error: msg,
      });
    }
  }
}

export const scanQueue = new ScanQueueManager();
