import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { eq, lt } from 'drizzle-orm';
import type { Response } from 'express';
import { createPool, db, isTransientDbError } from '../db/index.ts';
import { scanJobs } from '../db/schema.ts';
import type {
  DocumentType,
  ScanEngineRoute,
  ScanEngineStats,
  ScanJobResult,
  ScanSSEEvent,
  UploadedScanDocRef,
} from '../types/crm.ts';
import { runFieldResolutionEngine } from './fieldResolutionEngine.ts';
import {
  createMultimodalExtractor,
  type DocumentInputPayload,
  type IMultimodalExtractor,
} from './llmProvider.ts';
import { fileStorage, type IFileStorage } from './storage.ts';

export interface JobFileProgress {
  fileName: string;
  progress: number;
  stage: string;
  detectedType?: DocumentType;
}

export interface JobLiveFinding {
  key: string;
  label: string;
  value: string;
  source: string;
  isFallback: boolean;
}

export interface PersistedScanInputDoc {
  tempId: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  requestedType: DocumentType;
  storageKey: string;
  previewUrl: string;
}

export interface PersistedScanJobRecord {
  jobId: string;
  ownerUid: string;
  status: 'queued' | 'processing' | 'completed' | 'failed';
  createdAt: number;
  updatedAt: number;
  activePassMessage: string;
  fileProgress: Record<string, JobFileProgress>;
  liveFindings: JobLiveFinding[];
  inputDocs: PersistedScanInputDoc[];
  engineStats?: ScanEngineStats;
  result?: ScanJobResult;
  error?: string;
  workerInstanceId: string;
  workerPid: number;
}

export interface ScanJobState {
  jobId: string;
  ownerUid: string;
  status: 'queued' | 'processing' | 'completed' | 'failed';
  createdAt: number;
  updatedAt: number;
  events: ScanSSEEvent[];
  subscribers: Set<Response>;
  heartbeats: Map<Response, ReturnType<typeof setInterval>>;
  activePassMessage: string;
  fileProgress: Record<string, JobFileProgress>;
  liveFindings: JobLiveFinding[];
  inputDocs: PersistedScanInputDoc[];
  engineStats: ScanEngineStats;
  result?: ScanJobResult;
  error?: string;
  workerInstanceId: string;
  workerPid: number;
  lastPersistedAt: number;
}

export interface ScanQueueManagerOptions {
  jobDir?: string;
  storage?: IFileStorage;
  extractorFactory?: () => IMultimodalExtractor;
  enableDb?: boolean;
  retentionMs?: number;
  dbPersistFn?: (record: PersistedScanJobRecord) => Promise<void>;
}

const VALID_JOB_ID_RE = /^[0-9a-fA-F-]{8,80}$/;
const PG_SCHEMA_ERROR_CODES = new Set(['42P01', '42703']);

/**
 * Strips NUL bytes (\u0000) and lone UTF-16 surrogates that PostgreSQL TEXT/JSONB
 * columns strictly reject (SQLSTATE 22P05 / 22021).
 */
export function sanitizePgText(input: string): string {
  if (!input) return '';
  let out = '';
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code === 0) continue;
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < input.length ? input.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += input[i] + input[i + 1];
        i += 1;
      }
      continue;
    }
    if (code >= 0xdc00 && code <= 0xdfff) {
      continue;
    }
    out += input[i];
  }
  return out;
}

export function sanitizePgJsonValue(value: unknown, seen = new WeakSet<object>()): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return sanitizePgText(value);
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'function' || typeof value === 'symbol') return null;
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value.toISOString() : null;
  }
  if (typeof value === 'object') {
    if (seen.has(value)) return null;
    seen.add(value);
    if (Array.isArray(value)) {
      const arr = value.map((item) => sanitizePgJsonValue(item, seen));
      seen.delete(value);
      return arr;
    }
    const cleanObj: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined || typeof v === 'function' || typeof v === 'symbol') {
        continue;
      }
      cleanObj[sanitizePgText(k)] = sanitizePgJsonValue(v, seen);
    }
    seen.delete(value);
    return cleanObj;
  }
  return null;
}

export function sanitizeScanRecordForPg(
  record: PersistedScanJobRecord
): PersistedScanJobRecord {
  const safeCreatedAt = Number.isFinite(record.createdAt) ? record.createdAt : Date.now();
  const safeUpdatedAt = Number.isFinite(record.updatedAt) ? record.updatedAt : Date.now();
  return {
    jobId: sanitizePgText(record.jobId),
    ownerUid: sanitizePgText(record.ownerUid),
    status: record.status,
    createdAt: safeCreatedAt,
    updatedAt: safeUpdatedAt,
    activePassMessage: sanitizePgText(record.activePassMessage || ''),
    fileProgress: (sanitizePgJsonValue(record.fileProgress || {}) || {}) as Record<
      string,
      JobFileProgress
    >,
    liveFindings: (sanitizePgJsonValue(record.liveFindings || []) || []) as JobLiveFinding[],
    inputDocs: (sanitizePgJsonValue(record.inputDocs || []) || []) as PersistedScanInputDoc[],
    engineStats: record.engineStats
      ? (sanitizePgJsonValue(record.engineStats) as ScanEngineStats)
      : undefined,
    result: record.result
      ? (sanitizePgJsonValue(record.result) as ScanJobResult)
      : undefined,
    error: record.error ? sanitizePgText(record.error) : '',
    workerInstanceId: sanitizePgText(record.workerInstanceId || ''),
    workerPid: Number.isInteger(record.workerPid) ? record.workerPid : 0,
  };
}

function getPgErrorCode(err: unknown): string | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const anyErr = err as { code?: string; cause?: unknown };
  if (typeof anyErr.code === 'string') return anyErr.code;
  if (anyErr.cause && anyErr.cause !== err) return getPgErrorCode(anyErr.cause);
  return undefined;
}

function formatDbErrorSummary(err: unknown): string {
  if (!err || typeof err !== 'object') return String(err);
  const anyErr = err as { code?: string; message?: string; cause?: unknown };
  const cause =
    anyErr.cause && anyErr.cause !== err && typeof anyErr.cause === 'object'
      ? (anyErr.cause as { code?: string; message?: string })
      : null;
  const code = cause?.code || anyErr.code;
  const msg = cause?.message || anyErr.message || String(err);
  return code ? `[${code}] ${msg}` : msg;
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export class ScanQueueManager {
  private readonly jobs = new Map<string, ScanJobState>();
  private readonly recoveringJobs = new Set<string>();
  private readonly dbWriteStates = new Map<
    string,
    {
      inFlight: Promise<void> | null;
      pendingRecord: PersistedScanJobRecord | null;
      pendingForce: boolean;
    }
  >();
  private readonly diskWriteStates = new Map<
    string,
    {
      inFlight: Promise<void> | null;
      pendingJson: string | null;
    }
  >();
  private readonly instanceId = crypto.randomUUID();
  private readonly jobDir: string;
  private readonly storage: IFileStorage;
  private readonly extractorFactory: () => IMultimodalExtractor;
  private readonly enableDb: boolean;
  private readonly retentionMs: number;
  private readonly dbPersistFn?: (record: PersistedScanJobRecord) => Promise<void>;
  private tableEnsurePromise: Promise<void> | null = null;

  constructor(options: ScanQueueManagerOptions = {}) {
    const baseDir =
      options.jobDir ||
      path.join(process.env.LOCAL_STORAGE_DIR || '.crm-storage', 'scan-jobs');
    this.jobDir = path.resolve(process.cwd(), baseDir);
    this.storage = options.storage || fileStorage;
    this.extractorFactory = options.extractorFactory || createMultimodalExtractor;
    this.enableDb = options.enableDb ?? process.env.VITEST !== 'true';
    this.retentionMs = options.retentionMs ?? 2 * 60 * 60 * 1000;
    this.dbPersistFn = options.dbPersistFn;
  }

  private isDbConfigured(): boolean {
    if (this.dbPersistFn) return this.enableDb;
    return Boolean(
      this.enableDb && process.env.SQL_HOST && process.env.SQL_DB_NAME
    );
  }

  private resolveSafeJobPath(jobId: string): string | null {
    if (!VALID_JOB_ID_RE.test(jobId)) return null;
    const resolved = path.resolve(this.jobDir, `${jobId}.json`);
    const dirWithSep = this.jobDir.endsWith(path.sep)
      ? this.jobDir
      : `${this.jobDir}${path.sep}`;
    if (!resolved.startsWith(dirWithSep)) return null;
    return resolved;
  }

  private async ensureScanJobsTable(): Promise<void> {
    if (this.dbPersistFn) return;
    if (!this.isDbConfigured()) return;
    if (!this.tableEnsurePromise) {
      this.tableEnsurePromise = (async () => {
        const pool = createPool();
        const colsRes = await pool.query<{ column_name: string }>(
          `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'scan_jobs'`
        );
        const existingCols = new Set(colsRes.rows.map((r) => r.column_name));
        const requiredCols = [
          'job_id',
          'owner_uid',
          'status',
          'active_pass_message',
          'file_progress_json',
          'live_findings_json',
          'input_docs_json',
          'result_json',
          'error',
          'worker_instance_id',
          'worker_pid',
          'created_at',
          'updated_at',
        ];
        if (requiredCols.every((col) => existingCols.has(col))) {
          return;
        }

        let adminPool: import('pg').Pool | null = null;
        let ddlPool = pool;
        if (process.env.SQL_ADMIN_USER && process.env.SQL_ADMIN_PASSWORD) {
          const { Pool } = await import('pg');
          adminPool = new Pool({
            host: process.env.SQL_HOST,
            user: process.env.SQL_ADMIN_USER,
            password: process.env.SQL_ADMIN_PASSWORD,
            database: process.env.SQL_DB_NAME,
            max: 2,
            connectionTimeoutMillis: 15000,
          });
          ddlPool = adminPool;
        }

        try {
          if (existingCols.size === 0) {
            await ddlPool.query(
              `CREATE TABLE IF NOT EXISTS scan_jobs (
                job_id TEXT PRIMARY KEY,
                owner_uid TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'queued',
                active_pass_message TEXT NOT NULL DEFAULT '',
                file_progress_json JSONB NOT NULL,
                live_findings_json JSONB NOT NULL,
                input_docs_json JSONB NOT NULL,
                result_json JSONB,
                error TEXT NOT NULL DEFAULT '',
                worker_instance_id TEXT NOT NULL DEFAULT '',
                worker_pid INTEGER NOT NULL DEFAULT 0,
                created_at TIMESTAMP DEFAULT NOW() NOT NULL,
                updated_at TIMESTAMP DEFAULT NOW() NOT NULL
              )`
            );
            return;
          }

          const alterStatements: string[] = [];
          if (!existingCols.has('active_pass_message')) {
            alterStatements.push(`ADD COLUMN IF NOT EXISTS active_pass_message TEXT NOT NULL DEFAULT ''`);
          }
          if (!existingCols.has('file_progress_json')) {
            alterStatements.push(`ADD COLUMN IF NOT EXISTS file_progress_json JSONB NOT NULL DEFAULT '{}'::jsonb`);
          }
          if (!existingCols.has('live_findings_json')) {
            alterStatements.push(`ADD COLUMN IF NOT EXISTS live_findings_json JSONB NOT NULL DEFAULT '[]'::jsonb`);
          }
          if (!existingCols.has('input_docs_json')) {
            alterStatements.push(`ADD COLUMN IF NOT EXISTS input_docs_json JSONB NOT NULL DEFAULT '[]'::jsonb`);
          }
          if (!existingCols.has('result_json')) {
            alterStatements.push(`ADD COLUMN IF NOT EXISTS result_json JSONB`);
          }
          if (!existingCols.has('error')) {
            alterStatements.push(`ADD COLUMN IF NOT EXISTS error TEXT NOT NULL DEFAULT ''`);
          }
          if (!existingCols.has('worker_instance_id')) {
            alterStatements.push(`ADD COLUMN IF NOT EXISTS worker_instance_id TEXT NOT NULL DEFAULT ''`);
          }
          if (!existingCols.has('worker_pid')) {
            alterStatements.push(`ADD COLUMN IF NOT EXISTS worker_pid INTEGER NOT NULL DEFAULT 0`);
          }
          if (!existingCols.has('created_at')) {
            alterStatements.push(`ADD COLUMN IF NOT EXISTS created_at TIMESTAMP DEFAULT NOW() NOT NULL`);
          }
          if (!existingCols.has('updated_at')) {
            alterStatements.push(`ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT NOW() NOT NULL`);
          }
          if (alterStatements.length > 0) {
            await ddlPool.query(`ALTER TABLE scan_jobs ${alterStatements.join(', ')}`);
          }
        } finally {
          if (adminPool) {
            await adminPool.end().catch(() => {});
          }
        }
      })().catch((err) => {
        this.tableEnsurePromise = null;
        throw err;
      });
    }
    await this.tableEnsurePromise;
  }

  private toRecord(job: ScanJobState): PersistedScanJobRecord {
    return {
      jobId: job.jobId,
      ownerUid: job.ownerUid,
      status: job.status,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
      activePassMessage: job.activePassMessage,
      fileProgress: { ...job.fileProgress },
      liveFindings: [...job.liveFindings],
      inputDocs: [...job.inputDocs],
      engineStats: { ...job.engineStats },
      result: job.result,
      error: job.error,
      workerInstanceId: job.workerInstanceId,
      workerPid: job.workerPid,
    };
  }

  private async writeRecordToDbWithRetry(
    rawRecord: PersistedScanJobRecord,
    force: boolean
  ): Promise<void> {
    if (!this.isDbConfigured()) return;
    const record = sanitizeScanRecordForPg(rawRecord);
    const isTerminal = record.status === 'completed' || record.status === 'failed';
    const maxAttempts = force || isTerminal ? 4 : 2;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        await this.ensureScanJobsTable();
        if (this.dbPersistFn) {
          await this.dbPersistFn(record);
        } else {
          await db
            .insert(scanJobs)
            .values({
              jobId: record.jobId,
              ownerUid: record.ownerUid,
              status: record.status,
              activePassMessage: record.activePassMessage,
              fileProgressJson: record.fileProgress,
              liveFindingsJson: record.liveFindings,
              inputDocsJson: record.inputDocs,
              resultJson: record.result ?? null,
              error: record.error || '',
              workerInstanceId: record.workerInstanceId,
              workerPid: record.workerPid,
              createdAt: new Date(record.createdAt),
              updatedAt: new Date(record.updatedAt),
            })
            .onConflictDoUpdate({
              target: scanJobs.jobId,
              set: {
                status: record.status,
                activePassMessage: record.activePassMessage,
                fileProgressJson: record.fileProgress,
                liveFindingsJson: record.liveFindings,
                resultJson: record.result ?? null,
                error: record.error || '',
                workerInstanceId: record.workerInstanceId,
                workerPid: record.workerPid,
                updatedAt: new Date(record.updatedAt),
              },
            });
        }
        return;
      } catch (err) {
        const code = getPgErrorCode(err);
        if (code && PG_SCHEMA_ERROR_CODES.has(code) && attempt < maxAttempts) {
          this.tableEnsurePromise = null;
          continue;
        }
        if (isTransientDbError(err)) {
          if (attempt < maxAttempts) {
            await new Promise((r) => setTimeout(r, 500 * attempt));
            continue;
          }
          // Non-terminal progress heartbeats already succeeded on local disk and will
          // be superseded by the next update/terminal write, so avoid noisy transient logs.
          if (!force && !isTerminal) {
            return;
          }
        }
        console.warn(
          `Scan job DB persist warning (${record.jobId}): ${formatDbErrorSummary(err)}`
        );
        return;
      }
    }
  }

  private enqueueDbPersist(record: PersistedScanJobRecord, force: boolean): Promise<void> {
    if (!this.isDbConfigured()) return Promise.resolve();

    let state = this.dbWriteStates.get(record.jobId);
    if (!state) {
      state = { inFlight: null, pendingRecord: null, pendingForce: false };
      this.dbWriteStates.set(record.jobId, state);
    }

    state.pendingRecord = record;
    state.pendingForce = state.pendingForce || force;

    if (!state.inFlight) {
      const currentState = state;
      currentState.inFlight = (async () => {
        try {
          while (currentState.pendingRecord) {
            const nextRecord = currentState.pendingRecord;
            const nextForce = currentState.pendingForce;
            currentState.pendingRecord = null;
            currentState.pendingForce = false;
            await this.writeRecordToDbWithRetry(nextRecord, nextForce);
          }
        } finally {
          currentState.inFlight = null;
          if (!currentState.pendingRecord) {
            this.dbWriteStates.delete(record.jobId);
          }
        }
      })();
    }

    return state.inFlight ?? Promise.resolve();
  }

  private enqueueDiskPersist(jobId: string, jsonPayload: string): Promise<void> {
    const target = this.resolveSafeJobPath(jobId);
    if (!target) return Promise.resolve();

    let state = this.diskWriteStates.get(jobId);
    if (!state) {
      state = { inFlight: null, pendingJson: null };
      this.diskWriteStates.set(jobId, state);
    }
    state.pendingJson = jsonPayload;

    if (!state.inFlight) {
      const currentState = state;
      currentState.inFlight = (async () => {
        try {
          await fs.mkdir(this.jobDir, { recursive: true });
          while (currentState.pendingJson !== null) {
            const payload = currentState.pendingJson;
            currentState.pendingJson = null;
            const tmp = `${target}.${crypto.randomUUID().slice(0, 8)}.tmp`;
            await fs.writeFile(tmp, payload, 'utf8');
            await fs.rename(tmp, target);
          }
        } catch (err) {
          console.warn(`Scan job disk persist warning (${jobId}):`, err);
        } finally {
          currentState.inFlight = null;
          if (currentState.pendingJson === null) {
            this.diskWriteStates.delete(jobId);
          }
        }
      })();
    }

    return state.inFlight ?? Promise.resolve();
  }

  private async persistJob(
    job: ScanJobState,
    options: {
      force?: boolean;
      patch?: Partial<Pick<PersistedScanJobRecord, 'status' | 'result' | 'error'>>;
    } = {}
  ): Promise<void> {
    const now = Date.now();
    if (!options.force && now - job.lastPersistedAt < 1000) {
      return;
    }
    job.updatedAt = now;
    job.lastPersistedAt = now;
    const record: PersistedScanJobRecord = {
      ...this.toRecord(job),
      ...(options.patch || {}),
    };

    const diskWrite = this.enqueueDiskPersist(job.jobId, JSON.stringify(record));
    const dbWrite = this.enqueueDbPersist(record, Boolean(options.force));

    if (options.force) {
      await Promise.allSettled([diskWrite, dbWrite]);
    } else {
      void Promise.allSettled([diskWrite, dbWrite]);
    }
  }

  private async loadPersistedJob(
    jobId: string
  ): Promise<PersistedScanJobRecord | undefined> {
    if (!VALID_JOB_ID_RE.test(jobId)) return undefined;

    const readDisk = async (): Promise<PersistedScanJobRecord | undefined> => {
      const target = this.resolveSafeJobPath(jobId);
      if (!target) return undefined;
      try {
        const raw = await fs.readFile(target, 'utf8');
        const parsed = JSON.parse(raw) as PersistedScanJobRecord;
        if (parsed && parsed.jobId === jobId) return parsed;
      } catch {
        // Not on local disk
      }
      return undefined;
    };

    const readDb = async (): Promise<PersistedScanJobRecord | undefined> => {
      if (!this.isDbConfigured()) return undefined;
      try {
        await this.ensureScanJobsTable();
        const rows = await db
          .select()
          .from(scanJobs)
          .where(eq(scanJobs.jobId, jobId))
          .limit(1);
        const row = rows[0];
        if (!row) return undefined;
        const status =
          row.status === 'completed' ||
          row.status === 'failed' ||
          row.status === 'processing'
            ? row.status
            : 'queued';
        return {
          jobId: row.jobId,
          ownerUid: row.ownerUid,
          status,
          createdAt: row.createdAt ? row.createdAt.getTime() : Date.now(),
          updatedAt: row.updatedAt ? row.updatedAt.getTime() : Date.now(),
          activePassMessage: row.activePassMessage || '',
          fileProgress: (row.fileProgressJson || {}) as Record<string, JobFileProgress>,
          liveFindings: Array.isArray(row.liveFindingsJson)
            ? (row.liveFindingsJson as JobLiveFinding[])
            : [],
          inputDocs: Array.isArray(row.inputDocsJson)
            ? (row.inputDocsJson as PersistedScanInputDoc[])
            : [],
          result: (row.resultJson as ScanJobResult | null) || undefined,
          error: row.error || undefined,
          workerInstanceId: row.workerInstanceId || '',
          workerPid: Number(row.workerPid) || 0,
        };
      } catch {
        return undefined;
      }
    };

    const [diskRec, dbRec] = await Promise.all([readDisk(), readDb()]);
    if (!diskRec) return dbRec;
    if (!dbRec) return diskRec;

    const rank = (s: PersistedScanJobRecord['status']) =>
      s === 'completed' || s === 'failed' ? 2 : s === 'processing' ? 1 : 0;
    if (rank(dbRec.status) !== rank(diskRec.status)) {
      return rank(dbRec.status) > rank(diskRec.status) ? dbRec : diskRec;
    }
    return dbRec.updatedAt >= diskRec.updatedAt ? dbRec : diskRec;
  }

  private async pruneExpiredJobs(): Promise<void> {
    const cutoff = Date.now() - this.retentionMs;
    for (const [id, j] of this.jobs.entries()) {
      if (j.createdAt < cutoff && j.subscribers.size === 0) {
        this.jobs.delete(id);
      }
    }
    try {
      const entries = await fs.readdir(this.jobDir, { withFileTypes: true });
      await Promise.all(
        entries
          .filter((e) => e.isFile() && e.name.endsWith('.json'))
          .map(async (e) => {
            const fullPath = path.join(this.jobDir, e.name);
            try {
              const stat = await fs.stat(fullPath);
              if (stat.mtimeMs < cutoff) {
                await fs.rm(fullPath, { force: true });
              }
            } catch {
              // Ignore per-file errors
            }
          })
      );
    } catch {
      // Directory may not exist yet
    }
    if (this.isDbConfigured()) {
      try {
        await this.ensureScanJobsTable();
        await db.delete(scanJobs).where(lt(scanJobs.createdAt, new Date(cutoff)));
      } catch {
        // Ignore cleanup failures
      }
    }
  }

  async enqueueJob(
    ownerUid: string,
    docs: Array<DocumentInputPayload & { storageKey: string; previewUrl: string }>
  ): Promise<string> {
    const jobId = crypto.randomUUID();
    const initialProgress: Record<string, JobFileProgress> = {};
    const inputDocs: PersistedScanInputDoc[] = [];

    for (const d of docs) {
      initialProgress[d.fileName] = {
        fileName: d.fileName,
        progress: 25,
        stage: 'Queued for parallel AI vision scan',
      };
      inputDocs.push({
        tempId: d.tempId,
        fileName: d.fileName,
        mimeType: d.mimeType,
        fileSizeBytes: d.buffer.byteLength,
        requestedType: d.requestedType,
        storageKey: d.storageKey,
        previewUrl: d.previewUrl,
      });
    }

    const now = Date.now();
    const state: ScanJobState = {
      jobId,
      ownerUid,
      status: 'queued',
      createdAt: now,
      updatedAt: now,
      events: [],
      subscribers: new Set(),
      heartbeats: new Map(),
      activePassMessage: `Processing ${docs.length} document(s) concurrently...`,
      fileProgress: initialProgress,
      liveFindings: [],
      inputDocs,
      engineStats: { fastLite: 0, deepVision: 0, batch4: 0, dualRescue: 0 },
      workerInstanceId: this.instanceId,
      workerPid: process.pid,
      lastPersistedAt: 0,
    };
    this.jobs.set(jobId, state);

    await this.persistJob(state, { force: true });

    // Run asynchronously inside worker tick so POST /api/scan returns immediately with jobId
    setImmediate(() => {
      void this.processJob(state, docs);
    });

    void this.pruneExpiredJobs();

    return jobId;
  }

  getJob(jobId: string): ScanJobState | undefined {
    return this.jobs.get(jobId);
  }

  async getOrRecoverJob(
    jobId: string,
    ownerUid: string
  ): Promise<ScanJobState | undefined> {
    if (!VALID_JOB_ID_RE.test(jobId)) return undefined;

    const existing = this.jobs.get(jobId);
    if (existing) {
      return existing.ownerUid === ownerUid ? existing : undefined;
    }

    const persisted = await this.loadPersistedJob(jobId);
    if (!persisted || persisted.ownerUid !== ownerUid) {
      return undefined;
    }

    // Re-check in case another concurrent request hydrated it while we were awaiting I/O
    const raced = this.jobs.get(jobId);
    if (raced) {
      return raced.ownerUid === ownerUid ? raced : undefined;
    }

    const hydratedEvents: ScanSSEEvent[] = [];
    if (persisted.status === 'completed' && persisted.result) {
      hydratedEvents.push({
        type: 'job_completed',
        jobId: persisted.jobId,
        timestamp: persisted.updatedAt,
        result: persisted.result,
      });
    } else if (persisted.status === 'failed') {
      hydratedEvents.push({
        type: 'job_failed',
        jobId: persisted.jobId,
        timestamp: persisted.updatedAt,
        error: persisted.error || 'Document scan failed.',
      });
    } else if (persisted.activePassMessage) {
      hydratedEvents.push({
        type: 'pass_started',
        jobId: persisted.jobId,
        timestamp: persisted.updatedAt,
        pass: 'primary',
        message: persisted.activePassMessage,
      });
    }

    const state: ScanJobState = {
      jobId: persisted.jobId,
      ownerUid: persisted.ownerUid,
      status: persisted.status,
      createdAt: persisted.createdAt,
      updatedAt: persisted.updatedAt,
      events: hydratedEvents,
      subscribers: new Set(),
      heartbeats: new Map(),
      activePassMessage: persisted.activePassMessage,
      fileProgress: persisted.fileProgress || {},
      liveFindings: persisted.liveFindings || [],
      inputDocs: persisted.inputDocs || [],
      engineStats: persisted.engineStats || {
        fastLite: 0,
        deepVision: 0,
        batch4: 0,
        dualRescue: 0,
      },
      result: persisted.result,
      error: persisted.error,
      workerInstanceId: persisted.workerInstanceId,
      workerPid: persisted.workerPid,
      lastPersistedAt: persisted.updatedAt,
    };

    if (persisted.status === 'completed' || persisted.status === 'failed') {
      this.jobs.set(jobId, state);
      return state;
    }

    // Check if another healthy worker on another instance is actively updating this job right now
    const anotherInstanceOwnsIt =
      persisted.workerInstanceId && persisted.workerInstanceId !== this.instanceId;
    const recentlyUpdated = Date.now() - persisted.updatedAt < 8_000;
    const sameHostPidStillRunning =
      persisted.workerPid > 0 && isPidAlive(persisted.workerPid);
    if (anotherInstanceOwnsIt && recentlyUpdated && sameHostPidStillRunning) {
      return state;
    }

    // Previous process died/restarted while scanning -> auto-recover transparently
    this.jobs.set(jobId, state);
    if (!this.recoveringJobs.has(jobId)) {
      this.recoveringJobs.add(jobId);
      state.status = 'processing';
      state.workerInstanceId = this.instanceId;
      state.workerPid = process.pid;
      state.activePassMessage = 'Resuming parallel AI scan cleanly...';
      for (const fp of Object.values(state.fileProgress)) {
        if (fp.progress < 100) {
          fp.progress = Math.max(25, Math.min(fp.progress, 45));
          fp.stage = 'Resuming parallel AI scan...';
        }
      }

      setImmediate(() => {
        void this.resumeInterruptedJob(state).finally(() => {
          this.recoveringJobs.delete(jobId);
        });
      });
    }

    return state;
  }

  private async resumeInterruptedJob(job: ScanJobState): Promise<void> {
    if (!job.inputDocs || job.inputDocs.length === 0) {
      job.status = 'failed';
      job.error = 'Uploaded scan document references were unavailable after restart.';
      await this.persistJob(job, { force: true });
      this.emit(job, {
        type: 'job_failed',
        jobId: job.jobId,
        timestamp: Date.now(),
        error: job.error,
      });
      return;
    }

    try {
      await this.persistJob(job, { force: true });
      const rehydratedDocs = await Promise.all(
        job.inputDocs.map(async (d) => {
          const buffer = await this.storage.getObject(d.storageKey);
          return {
            tempId: d.tempId,
            fileName: d.fileName,
            mimeType: d.mimeType,
            buffer,
            requestedType: d.requestedType,
            storageKey: d.storageKey,
            previewUrl: d.previewUrl,
          };
        })
      );
      await this.processJob(job, rehydratedDocs);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to resume interrupted scan.';
      job.status = 'failed';
      job.error = msg;
      await this.persistJob(job, { force: true });
      this.emit(job, {
        type: 'job_failed',
        jobId: job.jobId,
        timestamp: Date.now(),
        error: msg,
      });
    }
  }

  private cleanupSubscriber(job: ScanJobState, res: Response): void {
    const timer = job.heartbeats.get(res);
    if (timer) {
      clearInterval(timer);
      job.heartbeats.delete(res);
    }
    job.subscribers.delete(res);
  }

  async subscribeSSE(
    jobId: string,
    ownerUid: string,
    res: Response
  ): Promise<boolean> {
    const job = await this.getOrRecoverJob(jobId, ownerUid);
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
    if (event.engineStats) {
      job.engineStats = { ...event.engineStats };
    }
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

    if (!isTerminal) {
      void this.persistJob(job);
    }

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
    job.workerInstanceId = this.instanceId;
    job.workerPid = process.pid;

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
        progress: Math.max(job.fileProgress[doc.fileName]?.progress ?? 0, 40),
        stage: 'Scanning in parallel...',
      });
    }

    // Periodic heartbeat persistence during long AI scans so worker liveness & timestamps stay fresh
    const persistHeartbeat = setInterval(() => {
      if (job.status === 'processing') {
        void this.persistJob(job, { force: true });
      }
    }, 3000);

    try {
      const extractor = this.extractorFactory();
      const engineResult = await runFieldResolutionEngine(docs, extractor, {
        onPassStarted: (pass, message) => {
          this.emit(job, {
            type: 'pass_started',
            jobId: job.jobId,
            timestamp: Date.now(),
            pass,
            message,
            engineStats: { ...job.engineStats },
          });
        },
        onEngineActivity: (stats, latestRoute) => {
          job.engineStats = { ...stats };
          if (latestRoute === 'dual_rescue') {
            this.emit(job, {
              type: 'pass_started',
              jobId: job.jobId,
              timestamp: Date.now(),
              pass: 'fallback',
              message: job.activePassMessage || 'Dual-Model / Gap-Rescue engine active...',
              engineRoute: latestRoute,
              engineStats: { ...stats },
            });
          }
        },
        onFileCompleted: (doc, detectedType, _extracted, engineRoute?: ScanEngineRoute) => {
          this.emit(job, {
            type: 'file_progress',
            jobId: job.jobId,
            timestamp: Date.now(),
            tempId: doc.tempId,
            fileName: doc.fileName,
            detectedType,
            engineRoute,
            engineStats: { ...job.engineStats },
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
      if (engineResult.engineStats) {
        job.engineStats = { ...engineResult.engineStats };
      }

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
        crossDocWarnings: engineResult.crossDocWarnings,
        englishProficiency: engineResult.englishProficiency,
        cscaScoreReport: engineResult.cscaScoreReport,
        studentInChina: engineResult.studentInChina,
        chineseStudyCertificate: engineResult.chineseStudyCertificate,
        chineseVisa: engineResult.chineseVisa,
        scholaroInfo: engineResult.scholaroInfo,
        portfolioProfile: engineResult.portfolioProfile,
      };

      await this.persistJob(job, {
        force: true,
        patch: { status: 'completed', result: finalResult },
      });
      job.result = finalResult;
      job.status = 'completed';

      this.emit(job, {
        type: 'job_completed',
        jobId: job.jobId,
        timestamp: Date.now(),
        engineStats: { ...job.engineStats },
        result: finalResult,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Scan pipeline failed.';
      await this.persistJob(job, {
        force: true,
        patch: { status: 'failed', error: msg },
      });
      job.status = 'failed';
      job.error = msg;
      this.emit(job, {
        type: 'job_failed',
        jobId: job.jobId,
        timestamp: Date.now(),
        error: msg,
      });
    } finally {
      clearInterval(persistHeartbeat);
    }
  }
}

export const scanQueue = new ScanQueueManager();
