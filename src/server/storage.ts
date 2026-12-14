import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { storedFiles } from '../db/schema.ts';

export interface StoredFileObject {
  storageKey: string;
  sizeBytes: number;
}

export interface IFileStorage {
  putObject(
    buffer: Buffer,
    originalName: string,
    prefix?: string,
    options?: { backgroundDbSync?: boolean }
  ): Promise<StoredFileObject>;
  getObject(storageKey: string): Promise<Buffer>;
  deleteObject(storageKey: string): Promise<void>;
}

export class LocalDiskStorage implements IFileStorage {
  private readonly rootDir: string;

  constructor(baseDir?: string) {
    const configured = baseDir || process.env.LOCAL_STORAGE_DIR || '.crm-storage';
    this.rootDir = path.resolve(process.cwd(), configured);
  }

  public resolveSafePath(storageKey: string): string {
    // Strip path traversal characters and resolve strictly under rootDir
    const normalizedKey = storageKey.replace(/^\/+/, '');
    const resolved = path.resolve(this.rootDir, normalizedKey);
    const rootWithSep = this.rootDir.endsWith(path.sep)
      ? this.rootDir
      : `${this.rootDir}${path.sep}`;
    if (!resolved.startsWith(rootWithSep)) {
      throw new Error('Invalid storage key path');
    }
    return resolved;
  }

  async putObjectAtKey(storageKey: string, buffer: Buffer): Promise<void> {
    const targetPath = this.resolveSafePath(storageKey);
    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.writeFile(targetPath, buffer);
  }

  async putObject(
    buffer: Buffer,
    originalName: string,
    prefix = 'scans',
    _options?: { backgroundDbSync?: boolean }
  ): Promise<StoredFileObject> {
    const safeExt = path
      .extname(originalName)
      .toLowerCase()
      .replace(/[^a-z0-9.]/g, '')
      .slice(0, 10);
    const safePrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '') || 'scans';
    const key = `${safePrefix}/${Date.now()}-${crypto.randomUUID()}${safeExt}`;
    await this.putObjectAtKey(key, buffer);
    return {
      storageKey: key,
      sizeBytes: buffer.byteLength,
    };
  }

  async getObject(storageKey: string): Promise<Buffer> {
    const targetPath = this.resolveSafePath(storageKey);
    return fs.readFile(targetPath);
  }

  async deleteObject(storageKey: string): Promise<void> {
    const targetPath = this.resolveSafePath(storageKey);
    await fs.rm(targetPath, { force: true });
  }

  async pruneOlderThan(prefix: string, maxAgeMs: number): Promise<void> {
    const safePrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '');
    if (!safePrefix) return;
    try {
      const dirPath = this.resolveSafePath(safePrefix);
      const entries = await fs.readdir(dirPath, { withFileTypes: true });
      const cutoff = Date.now() - Math.max(60_000, maxAgeMs);
      await Promise.all(
        entries
          .filter((e) => e.isFile())
          .map(async (e) => {
            const fullPath = path.join(dirPath, e.name);
            try {
              const stat = await fs.stat(fullPath);
              if (stat.mtimeMs < cutoff) {
                await fs.rm(fullPath, { force: true });
              }
            } catch {
              // Ignore per-file stat/rm errors
            }
          })
      );
    } catch {
      // Directory may not exist yet
    }
  }
}

const TRANSIENT_PG_CODES = new Set([
  '08000',
  '08003',
  '08006',
  '57P01',
  '57P02',
  '57P03',
  '53300',
  '40001',
]);

function isTransientDbError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const anyErr = err as { code?: string; message?: string; cause?: unknown };
  if (anyErr.code && TRANSIENT_PG_CODES.has(anyErr.code)) return true;
  const msg = String(anyErr.message || '').toLowerCase();
  if (
    msg.includes('connection terminated') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('epipe') ||
    msg.includes('timeout exceeded') ||
    msg.includes('too many clients') ||
    msg.includes('cannot acquire')
  ) {
    return true;
  }
  if (anyErr.cause && anyErr.cause !== err) {
    return isTransientDbError(anyErr.cause);
  }
  return false;
}

export class PersistentDbStorage implements IFileStorage {
  private readonly local = new LocalDiskStorage();
  private activeDbWrites = 0;
  private readonly dbWriteWaiters: Array<() => void> = [];
  private readonly maxConcurrentDbWrites = 2;

  private isDbConfigured(): boolean {
    return Boolean(process.env.SQL_HOST && process.env.SQL_DB_NAME);
  }

  private async runWithDbWriteSlot<T>(task: () => Promise<T>): Promise<T> {
    if (this.activeDbWrites >= this.maxConcurrentDbWrites) {
      await new Promise<void>((resolve) => {
        this.dbWriteWaiters.push(resolve);
      });
    }
    this.activeDbWrites += 1;
    try {
      return await task();
    } finally {
      this.activeDbWrites = Math.max(0, this.activeDbWrites - 1);
      const next = this.dbWriteWaiters.shift();
      if (next) next();
    }
  }

  private async writeRowToDb(storageKey: string, buffer: Buffer, sizeBytes: number): Promise<void> {
    const b64 = buffer.toString('base64');
    const maxAttempts = 3;

    await this.runWithDbWriteSlot(async () => {
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        try {
          await db
            .insert(storedFiles)
            .values({
              storageKey,
              dataBase64: b64,
              sizeBytes,
            })
            .onConflictDoUpdate({
              target: storedFiles.storageKey,
              set: {
                dataBase64: b64,
                sizeBytes,
              },
            });
          return;
        } catch (err) {
          if (attempt < maxAttempts && isTransientDbError(err)) {
            await new Promise((r) => setTimeout(r, 400 * attempt));
            continue;
          }
          console.warn('Persistent file DB write warning:', err);
          return;
        }
      }
    });
  }

  async putObject(
    buffer: Buffer,
    originalName: string,
    prefix = 'scans',
    options?: { backgroundDbSync?: boolean }
  ): Promise<StoredFileObject> {
    const stored = await this.local.putObject(buffer, originalName, prefix);
    if (this.isDbConfigured()) {
      const dbWrite = this.writeRowToDb(stored.storageKey, buffer, stored.sizeBytes);
      if (options?.backgroundDbSync) {
        void dbWrite;
      } else {
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
          dbWrite,
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, 4000);
          }),
        ]);
        if (timer) clearTimeout(timer);
      }
    }
    return stored;
  }

  async getObject(storageKey: string): Promise<Buffer> {
    // Validate path safety before checking either cache or DB
    this.local.resolveSafePath(storageKey);

    try {
      return await this.local.getObject(storageKey);
    } catch {
      if (!this.isDbConfigured()) {
        throw new Error('Document file not found.');
      }
      const rows = await db
        .select({ dataBase64: storedFiles.dataBase64 })
        .from(storedFiles)
        .where(eq(storedFiles.storageKey, storageKey))
        .limit(1);
      if (!rows[0]?.dataBase64) {
        throw new Error('Document file not found.');
      }
      const buf = Buffer.from(rows[0].dataBase64, 'base64');
      // Rehydrate local disk cache transparently
      await this.local.putObjectAtKey(storageKey, buf).catch(() => {});
      return buf;
    }
  }

  async deleteObject(storageKey: string): Promise<void> {
    await this.local.deleteObject(storageKey);
    if (this.isDbConfigured()) {
      try {
        await db.delete(storedFiles).where(eq(storedFiles.storageKey, storageKey));
      } catch (err) {
        console.warn('Persistent file DB delete warning:', err);
      }
    }
  }
}

export function createFileStorage(): IFileStorage {
  return new PersistentDbStorage();
}

export const fileStorage: IFileStorage = createFileStorage();
export const guetTempStorage = new LocalDiskStorage();
