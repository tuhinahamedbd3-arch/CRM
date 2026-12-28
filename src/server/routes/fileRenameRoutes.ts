import path from 'node:path';
import { and, asc, desc, eq, isNull } from 'drizzle-orm';
import type { Express, RequestHandler } from 'express';
import JSZip from 'jszip';
import multer from 'multer';
import { db } from '../../db/index.ts';
import { applications, studentDocuments, students } from '../../db/schema.ts';
import {
  analyzeFilesForGuetRename,
  buildGuetRenamedZipBuffer,
  type GuetAnalyzeInputFile,
} from '../guetFileRenameEngine.ts';
import {
  analyzeFilesForNormalRename,
  buildNormalRenamedZipBuffer,
  type NormalAnalyzeInputFile,
} from '../normalFileRenameEngine.ts';
import { fileStorage, guetTempStorage } from '../storage.ts';
import {
  VALID_GUET_SLOT_KEYS,
  buildGuetRenamedFilename,
  sanitizePassportForFilename,
  toUtf8ContentDisposition,
  type GuetSlotAssignment,
} from '../../utils/guetFileRename.ts';
import {
  VALID_NORMAL_SLOT_KEYS,
  assignNormalRenamedFilenames,
  extractNormalFileExtension,
  type NormalDocSlotKey,
  type NormalSlotAssignment,
} from '../../utils/normalFileRename.ts';

export interface FileRenameRoutesDeps {
  requireAuth: RequestHandler;
  scanLimiter: RequestHandler;
  guetUpload: multer.Multer;
  normalUpload: multer.Multer;
  allowedExtensions: Set<string>;
  allowedMimes: Set<string>;
  normalVideoExtensions: Set<string>;
  scanFileForViruses: (buffer: Buffer, fileName: string) => Promise<{ clean: boolean; reason?: string }>;
  writeAuditLog: (params: {
    actorUid: string;
    actorEmail: string;
    action: string;
    entityType: string;
    entityId: string;
    details?: string;
  }) => Promise<void>;
}

export function registerFileRenameRoutes(app: Express, deps: FileRenameRoutesDeps) {
  const {
    requireAuth,
    scanLimiter,
    guetUpload,
    normalUpload,
    allowedExtensions: ALLOWED_EXTENSIONS,
    allowedMimes: ALLOWED_MIMES,
    normalVideoExtensions: NORMAL_VIDEO_EXTENSIONS,
    scanFileForViruses,
    writeAuditLog,
  } = deps;

  // --- FILE RENAME (GUET) ---
  app.post(
    '/api/guet-rename/analyze',
    requireAuth,
    scanLimiter,
    (req, res, next) => {
      guetUpload.array('files', 35)(req, res, (err: unknown) => {
        if (err) {
          const msg =
            err instanceof multer.MulterError
              ? err.code === 'LIMIT_FILE_SIZE'
                ? 'One of the uploaded files exceeds the 40 MB size limit.'
                : err.code === 'LIMIT_FILE_COUNT'
                ? 'Maximum 35 files can be uploaded in a single batch.'
                : err.message
              : err instanceof Error
              ? err.message
              : 'File upload error.';
          return res.status(400).json({ error: msg });
        }
        next();
      });
    },
    async (req, res) => {
      try {
        const uploaded = (req.files as Express.Multer.File[] | undefined) || [];
        if (uploaded.length === 0) {
          return res.status(400).json({
            error: 'Upload at least one student document (PDF, JPG, PNG, DOCX, or ZIP).',
          });
        }

        const inferMimeFromExt = (ext: string): string => {
          if (ext === '.pdf') return 'application/pdf';
          if (ext === '.png') return 'image/png';
          if (ext === '.webp') return 'image/webp';
          if (ext === '.docx') {
            return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
          }
          if (ext === '.doc') return 'application/msword';
          if (ext === '.txt') return 'text/plain';
          return 'image/jpeg';
        };

        const rawDocs: Array<{ fileName: string; mimeType: string; buffer: Buffer }> = [];

        for (const f of uploaded) {
          const ext = path.extname(f.originalname).toLowerCase();
          const isZip =
            ext === '.zip' ||
            f.mimetype === 'application/zip' ||
            f.mimetype === 'application/x-zip-compressed';

          if (isZip) {
            const zip = await JSZip.loadAsync(f.buffer);
            for (const entry of Object.values(zip.files)) {
              if (entry.dir) continue;
              const baseName = path.basename(entry.name);
              if (
                !baseName ||
                baseName.startsWith('._') ||
                entry.name.includes('__MACOSX') ||
                baseName === '.DS_Store'
              ) {
                continue;
              }
              const innerExt = path.extname(baseName).toLowerCase();
              if (!ALLOWED_EXTENSIONS.has(innerExt)) continue;
              const innerBuf = await entry.async('nodebuffer');
              if (innerBuf.byteLength > 25 * 1024 * 1024) continue;
              const av = await scanFileForViruses(innerBuf, baseName);
              if (!av.clean) continue;
              rawDocs.push({
                fileName: baseName,
                mimeType: inferMimeFromExt(innerExt),
                buffer: innerBuf,
              });
            }
            continue;
          }

          if (!ALLOWED_EXTENSIONS.has(ext) && !ALLOWED_MIMES.has(f.mimetype)) {
            return res.status(400).json({
              error: `Unsupported file format for "${f.originalname}". Accepted: PDF, JPG, PNG, WEBP, DOC, DOCX, ZIP.`,
            });
          }
          const avCheck = await scanFileForViruses(f.buffer, f.originalname);
          if (!avCheck.clean) {
            return res.status(400).json({
              error: avCheck.reason || 'File rejected by safety check.',
            });
          }
          rawDocs.push({
            fileName: f.originalname,
            mimeType:
              f.mimetype && f.mimetype !== 'application/octet-stream'
                ? f.mimetype
                : inferMimeFromExt(ext),
            buffer: f.buffer,
          });
        }

        if (rawDocs.length === 0) {
          return res.status(400).json({
            error: 'No valid student document files found inside the uploaded selection.',
          });
        }

        void guetTempStorage.pruneOlderThan('guet-rename', 30 * 60 * 1000);

        const prepared: GuetAnalyzeInputFile[] = await Promise.all(
          rawDocs.slice(0, 35).map(async (doc) => {
            const stored = await guetTempStorage.putObject(doc.buffer, doc.fileName, 'guet-rename');
            return {
              storageKey: stored.storageKey,
              originalFileName: doc.fileName,
              mimeType: doc.mimeType,
              buffer: doc.buffer,
              previewUrl: `/api/documents/file?key=${encodeURIComponent(stored.storageKey)}`,
            };
          })
        );

        const result = await analyzeFilesForGuetRename(prepared);

        await writeAuditLog({
          actorUid: req.staffUser!.uid,
          actorEmail: req.staffUser!.email,
          action: 'GUET_FILES_ANALYZED',
          entityType: 'guet_rename',
          entityId: result.detectedPassportNumber || 'batch',
          details: `Analyzed ${prepared.length} file(s) for GUET Chinese rename`,
        });

        return res.json(result);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to analyze GUET documents.';
        return res.status(500).json({ error: msg });
      }
    }
  );

  app.post('/api/guet-rename/analyze-student', requireAuth, scanLimiter, async (req, res) => {
    try {
      const studentId = Number(req.body?.studentId);
      if (!Number.isInteger(studentId) || studentId <= 0) {
        return res.status(400).json({ error: 'Valid studentId is required.' });
      }

      const [studRows, docRows, appRows] = await Promise.all([
        db
          .select()
          .from(students)
          .where(and(eq(students.id, studentId), isNull(students.deletedAt)))
          .limit(1),
        db
          .select()
          .from(studentDocuments)
          .where(eq(studentDocuments.studentId, studentId))
          .orderBy(asc(studentDocuments.id)),
        db
          .select()
          .from(applications)
          .where(eq(applications.studentId, studentId))
          .orderBy(desc(applications.updatedAt)),
      ]);

      if (!studRows[0]) {
        return res.status(404).json({ error: 'Student portfolio not found.' });
      }
      if (docRows.length === 0) {
        return res.status(400).json({
          error: 'This student has no saved document files yet. Upload files directly to identify and rename.',
        });
      }

      const prepared: GuetAnalyzeInputFile[] = [];
      for (const d of docRows) {
        try {
          const buf = await fileStorage.getObject(d.storageKey);
          prepared.push({
            storageKey: d.storageKey,
            originalFileName: d.fileName,
            mimeType: d.mimeType || 'application/octet-stream',
            buffer: buf,
            previewUrl: `/api/documents/file?key=${encodeURIComponent(d.storageKey)}`,
          });
        } catch {
          // Skip missing file object gracefully
        }
      }

      if (prepared.length === 0) {
        return res.status(404).json({
          error: 'Stored document files for this student could not be loaded.',
        });
      }

      const result = await analyzeFilesForGuetRename(prepared);
      const s = studRows[0];
      const guetApp =
        appRows.find((a) => /guet|guilin\s*university\s*of\s*electronic/i.test(a.universityName)) ||
        appRows[0];

      return res.json({
        items: result.items,
        detectedPassportNumber: s.passportNumber || result.detectedPassportNumber,
        detectedStudentName:
          s.fullName || [s.surname, s.givenName].filter(Boolean).join(' ') || result.detectedStudentName,
        detectedMajor: guetApp?.majorName || result.detectedMajor,
      });
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to analyze student documents for GUET.';
      return res.status(500).json({ error: msg });
    }
  });

  app.post('/api/guet-rename/export-zip', requireAuth, async (req, res) => {
    try {
      const rawPassport = typeof req.body?.passportNumber === 'string' ? req.body.passportNumber : '';
      const cleanPassport = sanitizePassportForFilename(rawPassport);
      if (!cleanPassport) {
        return res.status(400).json({
          error: 'Passport number is required before exporting renamed GUET files.',
        });
      }

      const studentName = typeof req.body?.studentName === 'string' ? req.body.studentName : '';
      const majorName = typeof req.body?.majorName === 'string' ? req.body.majorName : '';
      const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];

      const loadedItems: Array<{
        originalFileName: string;
        guetCategory: GuetSlotAssignment;
        buffer: Buffer;
      }> = [];

      for (const raw of rawItems) {
        if (!raw || typeof raw !== 'object') continue;
        const storageKey = typeof raw.storageKey === 'string' ? raw.storageKey.trim() : '';
        const originalFileName =
          typeof raw.originalFileName === 'string' ? raw.originalFileName.trim() : '';
        const catRaw = typeof raw.guetCategory === 'string' ? raw.guetCategory.trim() : 'unmatched';
        if (!storageKey || !originalFileName) continue;
        if (!storageKey.startsWith('guet-rename/') && !storageKey.startsWith('scans/')) {
          return res.status(400).json({ error: 'Invalid file reference.' });
        }
        const guetCategory: GuetSlotAssignment = VALID_GUET_SLOT_KEYS.has(catRaw)
          ? (catRaw as GuetSlotAssignment)
          : 'unmatched';
        if (guetCategory === 'unmatched') continue;

        const buffer = await fileStorage.getObject(storageKey);
        loadedItems.push({ originalFileName, guetCategory, buffer });
      }

      if (loadedItems.length === 0) {
        return res.status(400).json({
          error: 'No identified GUET documents selected to include in the ZIP.',
        });
      }

      const { zipBuffer, zipFileName, includedCount } = await buildGuetRenamedZipBuffer({
        passportNumber: cleanPassport,
        studentName,
        majorName,
        items: loadedItems,
      });

      // Immediately delete all ephemeral GUET temp files (both matched and unmatched) so zero storage remains
      const extraCleanupKeys = Array.isArray(req.body?.cleanupStorageKeys)
        ? req.body.cleanupStorageKeys.filter((k: unknown): k is string => typeof k === 'string')
        : [];
      const itemKeys = rawItems
        .map((r: unknown) =>
          r && typeof r === 'object' && typeof (r as { storageKey?: unknown }).storageKey === 'string'
            ? (r as { storageKey: string }).storageKey.trim()
            : ''
        )
        .filter(Boolean);
      const tempKeysToPurge = Array.from(
        new Set([...extraCleanupKeys, ...itemKeys].filter((k) => k.startsWith('guet-rename/')))
      );
      if (tempKeysToPurge.length > 0) {
        await Promise.allSettled(
          tempKeysToPurge.map((key) => guetTempStorage.deleteObject(key))
        );
      }

      await writeAuditLog({
        actorUid: req.staffUser!.uid,
        actorEmail: req.staffUser!.email,
        action: 'GUET_FILES_RENAMED_EXPORTED',
        entityType: 'guet_rename',
        entityId: cleanPassport,
        details: `Exported ${includedCount} GUET renamed file(s) in ${zipFileName} and purged ${tempKeysToPurge.length} temp file(s)`,
      });

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', toUtf8ContentDisposition(zipFileName));
      res.setHeader('X-Zip-Filename', encodeURIComponent(zipFileName));
      res.setHeader('Content-Length', String(zipBuffer.byteLength));
      return res.send(zipBuffer);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to build GUET renamed ZIP.';
      return res.status(500).json({ error: msg });
    }
  });

  app.post('/api/guet-rename/cleanup', requireAuth, async (req, res) => {
    try {
      const rawKeys: unknown[] = Array.isArray(req.body?.storageKeys) ? req.body.storageKeys : [];
      const tempKeys: string[] = Array.from(
        new Set<string>(
          rawKeys
            .filter((k): k is string => typeof k === 'string')
            .map((k) => k.trim())
            .filter((k) => k.startsWith('guet-rename/'))
        )
      );
      if (tempKeys.length > 0) {
        await Promise.allSettled(tempKeys.map((key) => guetTempStorage.deleteObject(key)));
      }
      return res.json({ deletedCount: tempKeys.length });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to cleanup temporary GUET files.';
      return res.status(500).json({ error: msg });
    }
  });

  app.post('/api/guet-rename/download-single', requireAuth, async (req, res) => {
    try {
      const rawPassport = typeof req.body?.passportNumber === 'string' ? req.body.passportNumber : '';
      const cleanPassport = sanitizePassportForFilename(rawPassport);
      const storageKey = typeof req.body?.storageKey === 'string' ? req.body.storageKey.trim() : '';
      const originalFileName =
        typeof req.body?.originalFileName === 'string' ? req.body.originalFileName.trim() : '';
      const catRaw = typeof req.body?.guetCategory === 'string' ? req.body.guetCategory.trim() : '';
      const duplicateIndex = Number(req.body?.duplicateIndex) || 1;

      if (!cleanPassport) {
        return res.status(400).json({ error: 'Passport number is required to rename.' });
      }
      if (!storageKey || (!storageKey.startsWith('guet-rename/') && !storageKey.startsWith('scans/'))) {
        return res.status(400).json({ error: 'Invalid file reference.' });
      }
      if (!VALID_GUET_SLOT_KEYS.has(catRaw)) {
        return res.status(400).json({ error: 'File is not assigned to a GUET document category.' });
      }

      const renamedFileName = buildGuetRenamedFilename({
        passportNumber: cleanPassport,
        slotKey: catRaw as GuetSlotAssignment,
        originalFileName,
        duplicateIndex,
      });
      if (!renamedFileName) {
        return res.status(400).json({ error: 'Unable to determine GUET target filename.' });
      }

      const buffer = await fileStorage.getObject(storageKey);
      const ext = path.extname(originalFileName).toLowerCase();
      const mimeMap: Record<string, string> = {
        '.pdf': 'application/pdf',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.png': 'image/png',
        '.webp': 'image/webp',
        '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        '.doc': 'application/msword',
        '.txt': 'text/plain; charset=utf-8',
      };
      res.setHeader('Content-Type', mimeMap[ext] || 'application/octet-stream');
      res.setHeader('Content-Disposition', toUtf8ContentDisposition(renamedFileName));
      res.setHeader('X-Renamed-Filename', encodeURIComponent(renamedFileName));
      return res.send(buffer);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to download renamed file.';
      return res.status(500).json({ error: msg });
    }
  });

  // --- NORMAL NUMBERED FILE RENAME (ZERO DATABASE SAVE) ---
  app.post(
    '/api/normal-rename/analyze',
    requireAuth,
    scanLimiter,
    (req, res, next) => {
      normalUpload.array('files', 40)(req, res, (err: unknown) => {
        if (err) {
          const msg =
            err instanceof multer.MulterError
              ? err.code === 'LIMIT_FILE_SIZE'
                ? 'One of the uploaded files exceeds the 80 MB size limit.'
                : err.code === 'LIMIT_FILE_COUNT'
                ? 'Maximum 40 files can be uploaded in a single batch.'
                : err.message
              : err instanceof Error
              ? err.message
              : 'File upload error.';
          return res.status(400).json({ error: msg });
        }
        next();
      });
    },
    async (req, res) => {
      try {
        const uploaded = (req.files as Express.Multer.File[] | undefined) || [];
        if (uploaded.length === 0) {
          return res.status(400).json({
            error: 'Upload at least one document, video, or ZIP file.',
          });
        }

        const inferNormalMime = (ext: string, fallbackMime = ''): string => {
          if (ext === '.pdf') return 'application/pdf';
          if (ext === '.png') return 'image/png';
          if (ext === '.webp') return 'image/webp';
          if (ext === '.docx') {
            return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
          }
          if (ext === '.doc') return 'application/msword';
          if (ext === '.txt') return 'text/plain';
          if (ext === '.mp4' || ext === '.m4v') return 'video/mp4';
          if (ext === '.mov') return 'video/quicktime';
          if (ext === '.webm') return 'video/webm';
          if (ext === '.mkv') return 'video/x-matroska';
          if (ext === '.avi') return 'video/x-msvideo';
          if (fallbackMime && fallbackMime !== 'application/octet-stream') return fallbackMime;
          return 'image/jpeg';
        };

        const isAllowedNormalFile = (ext: string, mime: string): boolean =>
          ALLOWED_EXTENSIONS.has(ext) ||
          NORMAL_VIDEO_EXTENSIONS.has(ext) ||
          ALLOWED_MIMES.has(mime) ||
          mime.startsWith('video/');

        const rawDocs: Array<{ fileName: string; mimeType: string; buffer: Buffer }> = [];

        for (const f of uploaded) {
          const ext = path.extname(f.originalname).toLowerCase();
          const isZip =
            ext === '.zip' ||
            f.mimetype === 'application/zip' ||
            f.mimetype === 'application/x-zip-compressed';

          if (isZip) {
            const zip = await JSZip.loadAsync(f.buffer);
            for (const entry of Object.values(zip.files)) {
              if (entry.dir) continue;
              const baseName = path.basename(entry.name);
              if (
                !baseName ||
                baseName.startsWith('._') ||
                entry.name.includes('__MACOSX') ||
                baseName === '.DS_Store'
              ) {
                continue;
              }
              const innerExt = path.extname(baseName).toLowerCase();
              if (!ALLOWED_EXTENSIONS.has(innerExt) && !NORMAL_VIDEO_EXTENSIONS.has(innerExt)) {
                continue;
              }
              const innerBuf = await entry.async('nodebuffer');
              if (innerBuf.byteLength > 75 * 1024 * 1024) continue;
              const av = await scanFileForViruses(innerBuf, baseName);
              if (!av.clean) continue;
              rawDocs.push({
                fileName: baseName,
                mimeType: inferNormalMime(innerExt),
                buffer: innerBuf,
              });
            }
            continue;
          }

          if (!isAllowedNormalFile(ext, f.mimetype)) {
            return res.status(400).json({
              error: `Unsupported file format for "${f.originalname}". Accepted: PDF, JPG, PNG, WEBP, DOC, DOCX, TXT, MP4/MOV/WEBM, ZIP.`,
            });
          }
          const avCheck = await scanFileForViruses(f.buffer, f.originalname);
          if (!avCheck.clean) {
            return res.status(400).json({
              error: avCheck.reason || 'File rejected by safety check.',
            });
          }
          rawDocs.push({
            fileName: f.originalname,
            mimeType: inferNormalMime(ext, f.mimetype),
            buffer: f.buffer,
          });
        }

        if (rawDocs.length === 0) {
          return res.status(400).json({
            error: 'No valid document or video files found inside the upload.',
          });
        }

        void guetTempStorage.pruneOlderThan('normal-rename', 30 * 60 * 1000);

        const prepared: NormalAnalyzeInputFile[] = await Promise.all(
          rawDocs.slice(0, 40).map(async (doc) => {
            const stored = await guetTempStorage.putObject(doc.buffer, doc.fileName, 'normal-rename');
            return {
              storageKey: stored.storageKey,
              originalFileName: doc.fileName,
              mimeType: doc.mimeType,
              buffer: doc.buffer,
              previewUrl: `/api/documents/file?key=${encodeURIComponent(stored.storageKey)}`,
            };
          })
        );

        const result = await analyzeFilesForNormalRename(prepared);
        return res.json(result);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to analyze uploaded documents.';
        return res.status(500).json({ error: msg });
      }
    }
  );

  app.post('/api/normal-rename/export-zip', requireAuth, async (req, res) => {
    try {
      const folderName = typeof req.body?.folderName === 'string' ? req.body.folderName : '';
      const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];

      const loadedItems: Array<{
        originalFileName: string;
        normalCategory: NormalSlotAssignment;
        buffer: Buffer;
      }> = [];

      for (const raw of rawItems) {
        if (!raw || typeof raw !== 'object') continue;
        const storageKey = typeof raw.storageKey === 'string' ? raw.storageKey.trim() : '';
        const originalFileName =
          typeof raw.originalFileName === 'string' ? raw.originalFileName.trim() : '';
        const catRaw =
          typeof raw.normalCategory === 'string' ? raw.normalCategory.trim() : 'unmatched';
        if (!storageKey || !originalFileName) continue;
        if (!storageKey.startsWith('normal-rename/')) {
          return res.status(400).json({ error: 'Invalid temporary file reference.' });
        }
        const normalCategory: NormalSlotAssignment = VALID_NORMAL_SLOT_KEYS.has(catRaw)
          ? (catRaw as NormalDocSlotKey)
          : 'unmatched';
        if (normalCategory === 'unmatched') continue;

        const buffer = await fileStorage.getObject(storageKey);
        loadedItems.push({ originalFileName, normalCategory, buffer });
      }

      if (loadedItems.length === 0) {
        return res.status(400).json({
          error: 'No identified documents selected to download.',
        });
      }

      const { zipBuffer, zipFileName } = await buildNormalRenamedZipBuffer({
        folderName,
        items: loadedItems,
      });

      // Immediately purge all ephemeral temp files so zero data remains saved
      const extraCleanupKeys = Array.isArray(req.body?.cleanupStorageKeys)
        ? req.body.cleanupStorageKeys.filter((k: unknown): k is string => typeof k === 'string')
        : [];
      const itemKeys = rawItems
        .map((r: unknown) =>
          r && typeof r === 'object' && typeof (r as { storageKey?: unknown }).storageKey === 'string'
            ? (r as { storageKey: string }).storageKey.trim()
            : ''
        )
        .filter(Boolean);
      const tempKeysToPurge = Array.from(
        new Set([...extraCleanupKeys, ...itemKeys].filter((k) => k.startsWith('normal-rename/')))
      );
      if (tempKeysToPurge.length > 0) {
        await Promise.allSettled(
          tempKeysToPurge.map((key) => guetTempStorage.deleteObject(key))
        );
      }

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', toUtf8ContentDisposition(zipFileName));
      res.setHeader('X-Zip-Filename', encodeURIComponent(zipFileName));
      res.setHeader('Content-Length', String(zipBuffer.byteLength));
      return res.send(zipBuffer);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to build renamed folder ZIP.';
      return res.status(500).json({ error: msg });
    }
  });

  app.post('/api/normal-rename/cleanup', requireAuth, async (req, res) => {
    try {
      const rawKeys: unknown[] = Array.isArray(req.body?.storageKeys) ? req.body.storageKeys : [];
      const tempKeys: string[] = Array.from(
        new Set<string>(
          rawKeys
            .filter((k): k is string => typeof k === 'string')
            .map((k) => k.trim())
            .filter((k) => k.startsWith('normal-rename/'))
        )
      );
      if (tempKeys.length > 0) {
        await Promise.allSettled(tempKeys.map((key) => guetTempStorage.deleteObject(key)));
      }
      return res.json({ deletedCount: tempKeys.length });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to cleanup temporary files.';
      return res.status(500).json({ error: msg });
    }
  });

  app.post('/api/normal-rename/download-single', requireAuth, async (req, res) => {
    try {
      const storageKey = typeof req.body?.storageKey === 'string' ? req.body.storageKey.trim() : '';
      const originalFileName =
        typeof req.body?.originalFileName === 'string' ? req.body.originalFileName.trim() : '';
      const catRaw =
        typeof req.body?.normalCategory === 'string' ? req.body.normalCategory.trim() : '';
      const explicitRenamed =
        typeof req.body?.renamedFileName === 'string' ? req.body.renamedFileName.trim() : '';

      if (!storageKey || !storageKey.startsWith('normal-rename/')) {
        return res.status(400).json({ error: 'Invalid temporary file reference.' });
      }
      if (!VALID_NORMAL_SLOT_KEYS.has(catRaw)) {
        return res.status(400).json({ error: 'File is not assigned to a document category.' });
      }

      const assigned = assignNormalRenamedFilenames([
        {
          normalCategory: catRaw as NormalDocSlotKey,
          originalFileName,
        },
      ]);
      const targetName =
        (explicitRenamed && !/[\\/]/.test(explicitRenamed) ? explicitRenamed : null) ||
        assigned[0]?.renamedFileName;
      if (!targetName) {
        return res.status(400).json({ error: 'Unable to determine renamed filename.' });
      }

      const buffer = await fileStorage.getObject(storageKey);
      const ext = extractNormalFileExtension(originalFileName);
      const mimeMap: Record<string, string> = {
        '.pdf': 'application/pdf',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.png': 'image/png',
        '.webp': 'image/webp',
        '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        '.doc': 'application/msword',
        '.txt': 'text/plain; charset=utf-8',
        '.mp4': 'video/mp4',
        '.m4v': 'video/mp4',
        '.mov': 'video/quicktime',
        '.webm': 'video/webm',
        '.mkv': 'video/x-matroska',
        '.avi': 'video/x-msvideo',
      };
      res.setHeader('Content-Type', mimeMap[ext] || 'application/octet-stream');
      res.setHeader('Content-Disposition', toUtf8ContentDisposition(targetName));
      res.setHeader('X-Renamed-Filename', encodeURIComponent(targetName));
      return res.send(buffer);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to download renamed file.';
      return res.status(500).json({ error: msg });
    }
  });
}
