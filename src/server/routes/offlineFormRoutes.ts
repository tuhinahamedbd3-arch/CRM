import crypto from 'node:crypto';
import path from 'node:path';
import { and, asc, desc, eq, ilike, inArray, isNotNull, isNull } from 'drizzle-orm';
import type { Express, RequestHandler } from 'express';
import type multer from 'multer';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  applications,
  majors,
  studentDocuments,
  students,
  universities,
  universityOfflineForms,
} from '../../db/schema.ts';
import { decryptSecret } from '../crypto.ts';
import { buildFallbackAddressFromBirthplace } from '../educationDuration.ts';
import {
  analyzeOfflineFormSlotsWithAI,
  applyPermanentOfflineFormRulesToSlots,
  autoDetectOfflineFormSpotsWithAI,
  createEmptyStudentFillContext,
  CURRENT_DOCX_PARSER_VERSION,
  extractYellowHighlightsFromPdf,
  inspectRequiredFieldsForBundle,
  normalizeUploadedOfflineFormBuffer,
  parseDocxFormStructure,
  parseQuickTextToOfflineFieldValues,
  renderFilledOfflineFormBuffer,
  resolveOfflineFormValuesForStudent,
  runDeepFormAnalysis,
  shouldAutoReanalyzeDocxSlots,
} from '../offlineFormEngine.ts';
import { fileStorage } from '../storage.ts';
import { toUtf8ContentDisposition } from '../../utils/guetFileRename.ts';
import { decodeSignatureBase64 } from '../offlineForm/signatureEmbedder.ts';
import { getRuntimeCrmConfig, saveCrmConfigToDb } from '../runtimeConfig.ts';
import { pickBestStudentPhotoDoc } from '../../utils/docClassifier.ts';
import type {
  OfflineFormSlot,
  PortfolioExtendedProfile,
  UniversityOfflineRuleItem,
} from '../../types/crm.ts';

export interface OfflineFormRoutesDeps {
  requireAuth: RequestHandler;
  requireAdmin: RequestHandler;
  upload: multer.Multer;
  scanFileForViruses: (buffer: Buffer, fileName: string) => Promise<{ clean: boolean; reason?: string }>;
  writeAuditLog: (params: {
    actorUid: string;
    actorEmail: string;
    action: string;
    entityType: string;
    entityId: string;
    details?: string;
  }) => Promise<void>;
  buildPortfolioProfileFromStudent: (
    s: typeof students.$inferSelect,
    decrypted: { address: string; fatherIdOrPassport: string; motherIdOrPassport: string }
  ) => PortfolioExtendedProfile;
  findMatchingOfflineFormsForUniversity: <
    T extends { universityId: number | null; universityName: string }
  >(
    allForms: T[],
    universityId: number | null | undefined,
    universityName: string
  ) => T[];
  permanentlyPurgeOfflineForms: (formIds: number[]) => Promise<number[]>;
}

export function registerOfflineFormRoutes(app: Express, deps: OfflineFormRoutesDeps) {
  const {
    requireAuth,
    requireAdmin,
    upload,
    scanFileForViruses,
    writeAuditLog,
    buildPortfolioProfileFromStudent,
    findMatchingOfflineFormsForUniversity,
    permanentlyPurgeOfflineForms,
  } = deps;

  app.get('/api/offline-forms', requireAuth, async (req, res) => {
    try {
      const [rows, trashRows] = await Promise.all([
        db
          .select()
          .from(universityOfflineForms)
          .where(isNull(universityOfflineForms.deletedAt))
          .orderBy(desc(universityOfflineForms.updatedAt)),
        db
          .select({ id: universityOfflineForms.id })
          .from(universityOfflineForms)
          .where(isNotNull(universityOfflineForms.deletedAt)),
      ]);

      return res.json({
        trashCount: trashRows.length,
        forms: rows.map((f) => ({
          id: f.id,
          universityId: f.universityId,
          universityName: f.universityName,
          majorName: f.majorName || '',
          formTitle: f.formTitle,
          fillPrompt: f.fillPrompt || '',
          fileName: f.fileName,
          mimeType: f.mimeType,
          fileFormat: f.fileFormat,
          storageKey: f.storageKey,
          fileUrl: `/api/documents/file?key=${encodeURIComponent(f.storageKey)}`,
          pageCount: f.pageCount,
          slots: Array.isArray(f.slotsJson) ? f.slotsJson : [],
          createdByUid: f.createdByUid,
          createdAt: f.createdAt.toISOString(),
          updatedAt: f.updatedAt.toISOString(),
        })),
      });
    } catch (err) {
      console.error('GET /api/offline-forms error:', err);
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load offline forms.',
      });
    }
  });


  function buildExactOfflineFormDownloadName(
    formTitle: string,
    fileName: string,
    downloadExt: string
  ): string {
    const cleanExt = downloadExt.replace(/^\.+/, '').trim() || 'docx';
    const stripExt = (raw: string) =>
      raw
        .trim()
        .replace(/\.(?:docx|pdf|doc|png|jpe?g|webp|zip)$/i, '')
        .trim();
    const rawBase = stripExt(formTitle || '') || stripExt(fileName || '') || 'Offline_Form';
    const sanitized = rawBase
      .replace(/[\\/:*?"<>|\x00-\x1F]+/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/[. ]+$/g, '')
      .trim()
      .slice(0, 140);
    return `${sanitized || 'Offline_Form'}.${cleanExt}`;
  }

  app.get('/api/offline-forms/trash', requireAuth, requireAdmin, async (_req, res) => {
    const trashed = await db
      .select()
      .from(universityOfflineForms)
      .where(isNotNull(universityOfflineForms.deletedAt))
      .orderBy(desc(universityOfflineForms.deletedAt));
    const nowMs = Date.now();
    return res.json({
      forms: trashed.map((f) => {
        const deletedMs = f.deletedAt ? f.deletedAt.getTime() : nowMs;
        const elapsedDays = Math.floor((nowMs - deletedMs) / 86400000);
        return {
          id: f.id,
          universityName: f.universityName,
          formTitle: f.formTitle,
          fileName: f.fileName,
          fileFormat: f.fileFormat,
          deletedAt: (f.deletedAt || new Date()).toISOString(),
          daysLeft: Math.max(0, 30 - elapsedDays),
        };
      }),
    });
  });

  app.post('/api/offline-forms/:id/restore', requireAuth, requireAdmin, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid offline form ID.' });
    }
    const found = await db
      .select()
      .from(universityOfflineForms)
      .where(and(eq(universityOfflineForms.id, id), isNotNull(universityOfflineForms.deletedAt)))
      .limit(1);
    if (!found[0]) {
      return res.status(404).json({ error: 'Trashed offline form not found.' });
    }
    await db
      .update(universityOfflineForms)
      .set({ deletedAt: null, deletedByUid: '', updatedAt: new Date() })
      .where(eq(universityOfflineForms.id, id));
    await writeAuditLog({
      actorUid: req.staffUser!.uid,
      actorEmail: req.staffUser!.email,
      action: 'OFFLINE_FORM_RESTORED',
      entityType: 'offline_form',
      entityId: String(id),
      details: `Restored offline form "${found[0].formTitle}" from Trash`,
    });
    return res.json({ ok: true, restoredId: id });
  });

  app.delete('/api/offline-forms/:id/permanent', requireAuth, requireAdmin, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid offline form ID.' });
    }
    const found = await db
      .select()
      .from(universityOfflineForms)
      .where(eq(universityOfflineForms.id, id))
      .limit(1);
    if (!found[0]) {
      return res.status(404).json({ error: 'Offline form not found.' });
    }
    await permanentlyPurgeOfflineForms([id]);
    await writeAuditLog({
      actorUid: req.staffUser!.uid,
      actorEmail: req.staffUser!.email,
      action: 'OFFLINE_FORM_PERMANENT_DELETED',
      entityType: 'offline_form',
      entityId: String(id),
      details: `Permanently purged offline form "${found[0].formTitle}"`,
    });
    return res.json({ ok: true, deletedId: id });
  });

  app.get('/api/offline-forms/:id', requireAuth, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid offline form ID.' });
    }
    const found = await db
      .select()
      .from(universityOfflineForms)
      .where(and(eq(universityOfflineForms.id, id), isNull(universityOfflineForms.deletedAt)))
      .limit(1);
    if (!found[0]) {
      return res.status(404).json({ error: 'Offline form template not found.' });
    }
    const f = found[0];
    let currentSlots = (Array.isArray(f.slotsJson) ? f.slotsJson : []) as OfflineFormSlot[];
    let docxBlocks = undefined;
    if (f.fileFormat === 'docx') {
      try {
        const buf = await fileStorage.getObject(f.storageKey);
        const parsed = await parseDocxFormStructure(buf);
        docxBlocks = parsed.blocks;
        if (
          shouldAutoReanalyzeDocxSlots(currentSlots, f.fillPrompt || undefined, {
            formTitle: f.formTitle,
            universityName: f.universityName,
            fileName: f.fileName,
          })
        ) {
          const detected = await autoDetectOfflineFormSpotsWithAI({
            fileFormat: 'docx',
            fileBuffer: buf,
            mimeType: f.mimeType,
            fileName: f.fileName,
            fillPrompt: f.fillPrompt || undefined,
          });
          if (detected.length > 0) {
            currentSlots = detected;
            await db
              .update(universityOfflineForms)
              .set({ slotsJson: detected, updatedAt: new Date() })
              .where(eq(universityOfflineForms.id, f.id));
          }
        }
      } catch (err) {
        console.warn('Unable to parse DOCX blocks for offline form', id, err);
      }
    }
    return res.json({
      form: {
        id: f.id,
        universityId: f.universityId,
        universityName: f.universityName,
        majorName: f.majorName || '',
        formTitle: f.formTitle,
        fillPrompt: f.fillPrompt || '',
        fileName: f.fileName,
        mimeType: f.mimeType,
        fileFormat: f.fileFormat,
        storageKey: f.storageKey,
        fileUrl: `/api/documents/file?key=${encodeURIComponent(f.storageKey)}`,
        pageCount: f.pageCount,
        slots: currentSlots,
        docxBlocks,
        createdByUid: f.createdByUid,
        createdAt: f.createdAt.toISOString(),
        updatedAt: f.updatedAt.toISOString(),
      },
    });
  });

  const resolveOfflineFormUploadTargets = async (
    universityIdRaw: number,
    universityNameRaw: string,
    majorNameRaw: string
  ): Promise<{ universityId: number | null; universityName: string; majorName: string }> => {
    let universityId: number | null =
      Number.isInteger(universityIdRaw) && universityIdRaw > 0 ? universityIdRaw : null;
    let universityName = universityNameRaw.trim();
    if (universityId && !universityName) {
      const uRow = await db
        .select()
        .from(universities)
        .where(eq(universities.id, universityId))
        .limit(1);
      if (uRow[0]) universityName = uRow[0].name;
    }
    if (!universityName) {
      universityName = 'General University';
    }

    if (!universityId && universityName !== 'General University') {
      const existingUni = await db
        .select()
        .from(universities)
        .where(ilike(universities.name, universityName))
        .limit(1);
      if (existingUni[0]) {
        universityId = existingUni[0].id;
        universityName = existingUni[0].name;
      } else {
        const [newUni] = await db
          .insert(universities)
          .values({ name: universityName, country: 'China' })
          .onConflictDoNothing()
          .returning();
        if (newUni) {
          universityId = newUni.id;
          universityName = newUni.name;
        } else {
          const fallbackUni = await db
            .select()
            .from(universities)
            .where(ilike(universities.name, universityName))
            .limit(1);
          if (fallbackUni[0]) {
            universityId = fallbackUni[0].id;
            universityName = fallbackUni[0].name;
          }
        }
      }
    }

    const majorName = majorNameRaw.trim();
    if (majorName) {
      const existingMaj = await db
        .select()
        .from(majors)
        .where(ilike(majors.name, majorName))
        .limit(1);
      if (!existingMaj[0]) {
        await db
          .insert(majors)
          .values({ name: majorName, degreeLevel: 'Bachelor' })
          .onConflictDoNothing();
      }
    }

    return { universityId, universityName, majorName };
  };

  const processAndSaveOfflineFormFile = async (params: {
    file: Express.Multer.File;
    universityId: number | null;
    universityName: string;
    majorName: string;
    fillPrompt: string;
    formTitle: string;
    actorUid: string;
    actorEmail: string;
  }) => {
    const {
      file,
      universityId,
      universityName,
      majorName,
      fillPrompt,
      formTitle,
      actorUid,
      actorEmail,
    } = params;

    const ext = path.extname(file.originalname).toLowerCase();
    if (!['.doc', '.docx', '.pdf', '.jpg', '.jpeg', '.png', '.webp'].includes(ext)) {
      const err = new Error(
        `Unsupported format for "${file.originalname}". Supported formats: .doc, .docx, .pdf, .jpg, .png, .webp.`
      ) as Error & { statusCode?: number };
      err.statusCode = 400;
      throw err;
    }

    const avCheck = await scanFileForViruses(file.buffer, file.originalname);
    if (!avCheck.clean) {
      const err = new Error(avCheck.reason || 'File rejected by safety check.') as Error & {
        statusCode?: number;
      };
      err.statusCode = 400;
      throw err;
    }

    let normalized;
    try {
      normalized = await normalizeUploadedOfflineFormBuffer({
        fileBuffer: file.buffer,
        fileName: file.originalname,
        mimeType: file.mimetype || 'application/octet-stream',
      });
    } catch (e) {
      const err = new Error(
        e instanceof Error
          ? e.message
          : 'Unsupported Word format. Please Save As .docx and upload again.'
      ) as Error & { statusCode?: number };
      err.statusCode = 400;
      throw err;
    }

    const workingBuffer = normalized.buffer;
    const workingFileName = normalized.fileName;
    const workingMimeType = normalized.mimeType;
    const fileFormat = normalized.fileFormat;

    let pageCount = 1;
    let initialSlots: OfflineFormSlot[] = [];
    let docxBlocks = undefined;

    if (fileFormat === 'pdf') {
      try {
        const pdfDoc = await PDFDocument.load(workingBuffer, { ignoreEncryption: true });
        pageCount = Math.max(1, pdfDoc.getPageCount());
      } catch {
        pageCount = 1;
      }
      if (!fillPrompt) {
        try {
          initialSlots = await extractYellowHighlightsFromPdf(workingBuffer);
        } catch {
          initialSlots = [];
        }
      }
    } else if (fileFormat === 'docx') {
      try {
        const parsedDocx = await parseDocxFormStructure(workingBuffer);
        docxBlocks = parsedDocx.blocks;
        initialSlots = parsedDocx.suggestedSlots;
      } catch (e) {
        const err = new Error(
          e instanceof Error
            ? e.message
            : 'Unable to read Word form structure. Ensure it is a valid .doc or .docx file.'
        ) as Error & { statusCode?: number };
        err.statusCode = 400;
        throw err;
      }
    }

    if (fileFormat === 'docx' || fillPrompt || initialSlots.length === 0) {
      try {
        const aiSlots = await autoDetectOfflineFormSpotsWithAI({
          fileFormat,
          fileBuffer: workingBuffer,
          mimeType: workingMimeType,
          fileName: workingFileName,
          fillPrompt: fillPrompt || undefined,
        });
        if (aiSlots.length > 0) {
          initialSlots = aiSlots;
        }
      } catch (e) {
        console.warn('Offline form AI detection fallback:', e);
      }
    }

    initialSlots = applyPermanentOfflineFormRulesToSlots(
      initialSlots,
      fillPrompt || undefined,
      {
        universityName,
        formTitle,
        fileName: workingFileName,
      }
    );

    const stored = await fileStorage.putObject(workingBuffer, workingFileName, 'offline-forms');

    const [created] = await db
      .insert(universityOfflineForms)
      .values({
        universityId,
        universityName,
        majorName,
        formTitle,
        fillPrompt,
        fileName: workingFileName,
        mimeType: workingMimeType,
        fileFormat,
        storageKey: stored.storageKey,
        pageCount,
        slotsJson: initialSlots,
        createdByUid: actorUid,
      })
      .returning();

    await writeAuditLog({
      actorUid,
      actorEmail,
      action: 'OFFLINE_FORM_UPLOADED',
      entityType: 'offline_form',
      entityId: String(created.id),
      details: `Uploaded offline form "${formTitle}" (${fileFormat.toUpperCase()}) for ${universityName}`,
    });

    return {
      id: created.id,
      universityId: created.universityId,
      universityName: created.universityName,
      majorName: created.majorName || '',
      formTitle: created.formTitle,
      fillPrompt: created.fillPrompt || '',
      fileName: created.fileName,
      mimeType: created.mimeType,
      fileFormat: created.fileFormat,
      storageKey: created.storageKey,
      fileUrl: `/api/documents/file?key=${encodeURIComponent(created.storageKey)}`,
      pageCount: created.pageCount,
      slots: initialSlots,
      docxBlocks,
      createdByUid: created.createdByUid,
      createdAt: created.createdAt.toISOString(),
      updatedAt: created.updatedAt.toISOString(),
    };
  };

  app.post(
    '/api/offline-forms/upload',
    requireAuth,
    requireAdmin,
    upload.single('file'),
    async (req, res) => {
      try {
        const file = req.file;
        if (!file) {
          return res.status(400).json({
            error: 'Upload a University Offline Application Form (.docx, .pdf, .jpg, or .png).',
          });
        }

        const targets = await resolveOfflineFormUploadTargets(
          Number(req.body?.universityId),
          String(req.body?.universityName || ''),
          String(req.body?.majorName || '')
        );
        const fillPrompt = String(req.body?.fillPrompt || '').trim();
        const cleanedBaseName = path.basename(
          file.originalname,
          path.extname(file.originalname)
        ).trim();
        const formTitle =
          String(req.body?.formTitle || '').trim() ||
          cleanedBaseName ||
          `${targets.universityName} Offline Application Form`;

        const form = await processAndSaveOfflineFormFile({
          file,
          universityId: targets.universityId,
          universityName: targets.universityName,
          majorName: targets.majorName,
          fillPrompt,
          formTitle,
          actorUid: req.staffUser!.uid,
          actorEmail: req.staffUser!.email,
        });

        return res.status(201).json({ form });
      } catch (err) {
        const statusCode =
          err && typeof err === 'object' && 'statusCode' in err && Number((err as { statusCode?: number }).statusCode) === 400
            ? 400
            : 500;
        if (statusCode === 500) {
          console.error('POST /api/offline-forms/upload error:', err);
        }
        return res.status(statusCode).json({
          error: err instanceof Error ? err.message : 'Failed to upload offline form.',
        });
      }
    }
  );

  app.post(
    '/api/offline-forms/upload-batch',
    requireAuth,
    requireAdmin,
    upload.array('files', 25),
    async (req, res) => {
      try {
        const files = (Array.isArray(req.files) ? req.files : []) as Express.Multer.File[];
        if (files.length === 0) {
          return res.status(400).json({
            error: 'Upload at least one University Offline Application Form (.doc, .docx, .pdf, or image).',
          });
        }

        const targets = await resolveOfflineFormUploadTargets(
          Number(req.body?.universityId),
          String(req.body?.universityName || ''),
          String(req.body?.majorName || '')
        );
        const fillPrompt = String(req.body?.fillPrompt || '').trim();
        let customTitles: string[] = [];
        if (typeof req.body?.formTitles === 'string' && req.body.formTitles.trim()) {
          try {
            const parsed = JSON.parse(req.body.formTitles);
            if (Array.isArray(parsed)) {
              customTitles = parsed.map((v) => (typeof v === 'string' ? v.trim() : ''));
            }
          } catch {
            customTitles = [];
          }
        }

        const savedForms = [];
        const errors: Array<{ fileName: string; error: string }> = [];

        for (let i = 0; i < files.length; i++) {
          const f = files[i];
          const cleanedBaseName = path.basename(
            f.originalname,
            path.extname(f.originalname)
          ).trim();
          const formTitle =
            customTitles[i] ||
            cleanedBaseName ||
            `${targets.universityName} Form ${i + 1}`;
          try {
            const saved = await processAndSaveOfflineFormFile({
              file: f,
              universityId: targets.universityId,
              universityName: targets.universityName,
              majorName: targets.majorName,
              fillPrompt,
              formTitle,
              actorUid: req.staffUser!.uid,
              actorEmail: req.staffUser!.email,
            });
            savedForms.push(saved);
          } catch (fileErr) {
            errors.push({
              fileName: f.originalname,
              error: fileErr instanceof Error ? fileErr.message : 'Failed to upload file.',
            });
          }
        }

        if (savedForms.length === 0 && errors.length > 0) {
          return res.status(400).json({
            error: errors[0].error,
            forms: [],
            errors,
          });
        }

        return res.status(201).json({
          forms: savedForms,
          errors,
        });
      } catch (err) {
        console.error('POST /api/offline-forms/upload-batch error:', err);
        return res.status(500).json({
          error: err instanceof Error ? err.message : 'Failed to upload university forms.',
        });
      }
    }
  );

  app.post('/api/offline-forms/:id/auto-detect', requireAuth, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid offline form ID.' });
    }
    const found = await db
      .select()
      .from(universityOfflineForms)
      .where(eq(universityOfflineForms.id, id))
      .limit(1);
    if (!found[0]) {
      return res.status(404).json({ error: 'Offline form not found.' });
    }
    const f = found[0];
    try {
      const buf = await fileStorage.getObject(f.storageKey);
      const effectivePrompt =
        typeof req.body?.fillPrompt === 'string'
          ? req.body.fillPrompt.trim() || undefined
          : f.fillPrompt || undefined;
      const detectedSlots = applyPermanentOfflineFormRulesToSlots(
        await autoDetectOfflineFormSpotsWithAI({
          fileFormat: f.fileFormat as 'docx' | 'pdf' | 'image',
          fileBuffer: buf,
          mimeType: f.mimeType,
          fileName: f.fileName,
          fillPrompt: effectivePrompt,
        }),
        effectivePrompt,
        {
          universityName: f.universityName,
          formTitle: f.formTitle,
          fileName: f.fileName,
        }
      );

      await db
        .update(universityOfflineForms)
        .set({ slotsJson: detectedSlots, updatedAt: new Date() })
        .where(eq(universityOfflineForms.id, id));

      await writeAuditLog({
        actorUid: req.staffUser!.uid,
        actorEmail: req.staffUser!.email,
        action: 'OFFLINE_FORM_AUTO_DETECTED',
        entityType: 'offline_form',
        entityId: String(id),
        details: `Re-analyzed "${f.formTitle}" (${detectedSlots.length} field(s))`,
      });

      return res.json({ slots: detectedSlots });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'AI blank spot detection failed.',
      });
    }
  });

  app.post('/api/offline-forms/:id/analyze', requireAuth, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid offline form ID.' });
    }
    const found = await db
      .select()
      .from(universityOfflineForms)
      .where(eq(universityOfflineForms.id, id))
      .limit(1);
    if (!found[0]) {
      return res.status(404).json({ error: 'Offline form not found.' });
    }
    const f = found[0];
    const incomingSlots = Array.isArray(req.body?.slots)
      ? (req.body.slots as OfflineFormSlot[])
      : (f.slotsJson as OfflineFormSlot[]);

    if (!Array.isArray(incomingSlots) || incomingSlots.length === 0) {
      return res.status(400).json({
        error: 'Highlight at least one blank spot/box on the form before analyzing.',
      });
    }

    try {
      const buf = await fileStorage.getObject(f.storageKey);
      let docxPlainText: string | undefined;
      if (f.fileFormat === 'docx') {
        const parsed = await parseDocxFormStructure(buf);
        docxPlainText = parsed.plainTextSummary;
      }

      const analyzedPrompt =
        typeof req.body?.fillPrompt === 'string' ? req.body.fillPrompt : f.fillPrompt || undefined;
      const analyzedSlots = applyPermanentOfflineFormRulesToSlots(
        await analyzeOfflineFormSlotsWithAI({
          fileFormat: f.fileFormat as 'docx' | 'pdf' | 'image',
          fileBuffer: buf,
          mimeType: f.mimeType,
          fileName: f.fileName,
          slots: incomingSlots,
          docxPlainText,
          fillPrompt: analyzedPrompt,
        }),
        analyzedPrompt,
        {
          universityName: f.universityName,
          formTitle: f.formTitle,
          fileName: f.fileName,
        }
      );

      await db
        .update(universityOfflineForms)
        .set({ slotsJson: analyzedSlots, updatedAt: new Date() })
        .where(eq(universityOfflineForms.id, id));

      await writeAuditLog({
        actorUid: req.staffUser!.uid,
        actorEmail: req.staffUser!.email,
        action: 'OFFLINE_FORM_ANALYZED',
        entityType: 'offline_form',
        entityId: String(id),
        details: `Analyzed ${analyzedSlots.length} highlighted field(s) for ${f.universityName}`,
      });

      return res.json({ slots: analyzedSlots });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to analyze highlighted boxes.',
      });
    }
  });

  app.post('/api/offline-forms/:id/deep-analyze', requireAuth, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid offline form ID.' });
    }
    const found = await db
      .select()
      .from(universityOfflineForms)
      .where(eq(universityOfflineForms.id, id))
      .limit(1);
    if (!found[0]) {
      return res.status(404).json({ error: 'Offline form not found.' });
    }
    const f = found[0];
    try {
      const buf = await fileStorage.getObject(f.storageKey);
      let docxPlainText: string | undefined;
      if (f.fileFormat === 'docx') {
        const parsed = await parseDocxFormStructure(buf);
        docxPlainText = parsed.plainTextSummary;
      }

      const rawSlots = Array.isArray(f.slotsJson) ? (f.slotsJson as OfflineFormSlot[]) : [];
      const currentSlots = applyPermanentOfflineFormRulesToSlots(
        rawSlots,
        f.fillPrompt || undefined,
        {
          universityName: f.universityName,
          formTitle: f.formTitle,
          fileName: f.fileName,
        }
      );

      const runtimeCfg = getRuntimeCrmConfig();
      const uniKey = f.universityName.trim().toLowerCase().replace(/\s+/g, ' ');
      const excludedGlobalRuleIds = runtimeCfg.excludedGlobalRulesByUniversity?.[uniKey] || [];

      const analysis = await runDeepFormAnalysis({
        formId: f.id,
        formTitle: f.formTitle,
        universityName: f.universityName,
        fileName: f.fileName,
        fileFormat: f.fileFormat as 'docx' | 'pdf' | 'image',
        fileBuffer: buf,
        mimeType: f.mimeType,
        slots: currentSlots,
        docxPlainText,
        fillPrompt: f.fillPrompt || undefined,
        globalRules: runtimeCfg.offlineFormRules || [],
        universityRules: runtimeCfg.universityOfflineRules || [],
        excludedGlobalRuleIds,
      });

      return res.json({ analysis });
    } catch (err) {
      console.error(`POST /api/offline-forms/${id}/deep-analyze error:`, err);
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Deep form analysis failed.',
      });
    }
  });

  app.post('/api/offline-forms/:id/approve-analysis', requireAuth, requireAdmin, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid offline form ID.' });
    }
    const found = await db
      .select()
      .from(universityOfflineForms)
      .where(eq(universityOfflineForms.id, id))
      .limit(1);
    if (!found[0]) {
      return res.status(404).json({ error: 'Offline form not found.' });
    }
    const f = found[0];

    const bodySchema = z.object({
      slots: z.array(z.any()).optional(),
      approvedRules: z
        .array(
          z.object({
            title: z.string().trim().min(1).max(160),
            summary: z.string().trim().min(1).max(500),
            customPromptRule: z.string().trim().max(1200).optional(),
          })
        )
        .max(20)
        .optional(),
    });

    const parsedBody = bodySchema.safeParse(req.body);
    if (!parsedBody.success) {
      return res.status(400).json({ error: 'Invalid approval payload.' });
    }

    try {
      let updatedSlotsCount = 0;
      if (Array.isArray(parsedBody.data.slots)) {
        const sanitizedSlots = applyPermanentOfflineFormRulesToSlots(
          parsedBody.data.slots as OfflineFormSlot[],
          f.fillPrompt || undefined,
          {
            universityName: f.universityName,
            formTitle: f.formTitle,
            fileName: f.fileName,
          }
        );
        updatedSlotsCount = sanitizedSlots.length;
        await db
          .update(universityOfflineForms)
          .set({ slotsJson: sanitizedSlots, updatedAt: new Date() })
          .where(eq(universityOfflineForms.id, id));
      }

      const incomingRules = parsedBody.data.approvedRules || [];
      let addedRulesCount = 0;
      let updatedConfig = getRuntimeCrmConfig();

      if (incomingRules.length > 0) {
        const uniKey = f.universityName.trim().toLowerCase().replace(/\s+/g, ' ');
        const existingRules = Array.isArray(updatedConfig.universityOfflineRules)
          ? [...updatedConfig.universityOfflineRules]
          : [];
        const existingTitles = new Set(
          existingRules
            .filter((r) => r.universityName.trim().toLowerCase().replace(/\s+/g, ' ') === uniKey)
            .map((r) => r.title.trim().toLowerCase())
        );

        for (let i = 0; i < incomingRules.length; i++) {
          const item = incomingRules[i];
          const tKey = item.title.trim().toLowerCase();
          if (existingTitles.has(tKey)) continue;
          existingTitles.add(tKey);
          const newRule: UniversityOfflineRuleItem = {
            id: `uni_approved_${Date.now()}_${i}_${crypto.randomBytes(2).toString('hex')}`,
            universityName: f.universityName.trim(),
            title: item.title.trim(),
            summary: item.summary.trim(),
            customPromptRule: item.customPromptRule?.trim() || undefined,
            enabled: true,
            isBuiltIn: false,
          };
          existingRules.push(newRule);
          addedRulesCount += 1;
        }

        if (addedRulesCount > 0) {
          updatedConfig = await saveCrmConfigToDb(
            {
              ...updatedConfig,
              universityOfflineRules: existingRules,
            },
            req.staffUser!.uid
          );
        }
      }

      const [updatedFormRow] = await db
        .select()
        .from(universityOfflineForms)
        .where(eq(universityOfflineForms.id, id))
        .limit(1);

      await writeAuditLog({
        actorUid: req.staffUser!.uid,
        actorEmail: req.staffUser!.email,
        action: 'OFFLINE_FORM_ANALYSIS_APPROVED',
        entityType: 'offline_form',
        entityId: String(id),
        details: `Approved ${updatedSlotsCount} field(s) & saved ${addedRulesCount} Banglish university rule(s) for ${f.universityName}`,
      });

      return res.json({
        ok: true,
        form: updatedFormRow
          ? {
              ...updatedFormRow,
              slots: Array.isArray(updatedFormRow.slotsJson)
                ? updatedFormRow.slotsJson
                : [],
            }
          : null,
        addedRulesCount,
        config: addedRulesCount > 0 ? updatedConfig : undefined,
      });
    } catch (err) {
      console.error(`POST /api/offline-forms/${id}/approve-analysis error:`, err);
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to save approved analysis.',
      });
    }
  });

  app.patch('/api/offline-forms/:id', requireAuth, requireAdmin, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid offline form ID.' });
    }
    const schema = z.object({
      formTitle: z.string().trim().min(1).max(200).optional(),
      universityName: z.string().trim().min(1).max(200).optional(),
      majorName: z.string().trim().max(200).optional(),
      fillPrompt: z.string().max(4000).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid offline form update.' });
    }
    const found = await db
      .select()
      .from(universityOfflineForms)
      .where(eq(universityOfflineForms.id, id))
      .limit(1);
    if (!found[0]) {
      return res.status(404).json({ error: 'Offline form not found.' });
    }
    const d = parsed.data;
    let nextUniId = found[0].universityId;
    if (d.universityName && d.universityName !== found[0].universityName) {
      const uniMatch = await db
        .select()
        .from(universities)
        .where(ilike(universities.name, d.universityName))
        .limit(1);
      nextUniId = uniMatch[0]?.id ?? null;
    }

    const [updated] = await db
      .update(universityOfflineForms)
      .set({
        formTitle: d.formTitle ?? found[0].formTitle,
        universityName: d.universityName ?? found[0].universityName,
        universityId: nextUniId,
        majorName: d.majorName !== undefined ? d.majorName : found[0].majorName,
        fillPrompt: d.fillPrompt !== undefined ? d.fillPrompt : found[0].fillPrompt,
        updatedAt: new Date(),
      })
      .where(eq(universityOfflineForms.id, id))
      .returning();

    await writeAuditLog({
      actorUid: req.staffUser!.uid,
      actorEmail: req.staffUser!.email,
      action: 'OFFLINE_FORM_UPDATED',
      entityType: 'offline_form',
      entityId: String(id),
      details: `Updated offline form "${updated.formTitle}" for ${updated.universityName}`,
    });

    return res.json({ ok: true, form: updated });
  });

  app.put('/api/offline-forms/:id/slots', requireAuth, requireAdmin, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid offline form ID.' });
    }
    const rawSlots = Array.isArray(req.body?.slots) ? (req.body.slots as OfflineFormSlot[]) : [];
    const slots = rawSlots.map((slot) => ({
      ...slot,
      parserVersion: CURRENT_DOCX_PARSER_VERSION,
    }));
    const nextUniversityName =
      typeof req.body?.universityName === 'string' && req.body.universityName.trim()
        ? req.body.universityName.trim()
        : undefined;
    const nextFormTitle =
      typeof req.body?.formTitle === 'string' && req.body.formTitle.trim()
        ? req.body.formTitle.trim()
        : undefined;
    const nextFillPrompt =
      typeof req.body?.fillPrompt === 'string' ? req.body.fillPrompt.trim() : undefined;

    await db
      .update(universityOfflineForms)
      .set({
        slotsJson: slots,
        ...(nextUniversityName ? { universityName: nextUniversityName } : {}),
        ...(nextFormTitle ? { formTitle: nextFormTitle } : {}),
        ...(nextFillPrompt !== undefined ? { fillPrompt: nextFillPrompt } : {}),
        updatedAt: new Date(),
      })
      .where(eq(universityOfflineForms.id, id));

    return res.json({ ok: true, slots });
  });

  app.post('/api/offline-forms/delete-bundle', requireAuth, requireAdmin, async (req, res) => {
    const schema = z.object({
      formIds: z.array(z.number().int().positive()).min(1).max(100),
      permanent: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Valid formIds array is required.' });
    }
    const found = await db
      .select()
      .from(universityOfflineForms)
      .where(inArray(universityOfflineForms.id, parsed.data.formIds));

    if (found.length === 0) {
      return res.status(404).json({ error: 'No matching offline forms found.' });
    }

    const idsToDelete = found.map((f) => f.id);
    const permanent = parsed.data.permanent === true || req.query.permanent === 'true';

    if (permanent) {
      await permanentlyPurgeOfflineForms(idsToDelete);
    } else {
      await db
        .update(universityOfflineForms)
        .set({ deletedAt: new Date(), deletedByUid: req.staffUser!.uid })
        .where(inArray(universityOfflineForms.id, idsToDelete));
    }

    await writeAuditLog({
      actorUid: req.staffUser!.uid,
      actorEmail: req.staffUser!.email,
      action: permanent ? 'OFFLINE_FORM_BUNDLE_PERMANENT_DELETED' : 'OFFLINE_FORM_BUNDLE_TRASHED',
      entityType: 'offline_form',
      entityId: idsToDelete.join(','),
      details: `${permanent ? 'Permanently deleted' : 'Moved to Trash (30d)'} ${found.length} offline form(s) for ${found[0].universityName}`,
    });

    return res.json({ ok: true, deletedIds: idsToDelete, softDeleted: !permanent });
  });

  app.delete('/api/offline-forms/:id', requireAuth, requireAdmin, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid offline form ID.' });
    }
    const found = await db
      .select()
      .from(universityOfflineForms)
      .where(eq(universityOfflineForms.id, id))
      .limit(1);
    if (!found[0]) {
      return res.status(404).json({ error: 'Offline form not found.' });
    }
    const permanent = req.query.permanent === 'true';
    if (permanent) {
      await permanentlyPurgeOfflineForms([id]);
    } else {
      await db
        .update(universityOfflineForms)
        .set({ deletedAt: new Date(), deletedByUid: req.staffUser!.uid })
        .where(eq(universityOfflineForms.id, id));
    }
    await writeAuditLog({
      actorUid: req.staffUser!.uid,
      actorEmail: req.staffUser!.email,
      action: permanent ? 'OFFLINE_FORM_PERMANENT_DELETED' : 'OFFLINE_FORM_TRASHED',
      entityType: 'offline_form',
      entityId: String(id),
      details: `${permanent ? 'Permanently deleted' : 'Moved to Trash (30d)'} offline form "${found[0].formTitle}" (${found[0].fileName}) for ${found[0].universityName}`,
    });
    return res.json({ ok: true, softDeleted: !permanent });
  });

  app.post('/api/offline-forms/:id/fill-preview', requireAuth, async (req, res) => {
    const formId = Number(req.params.id);
    const studentId = Number(req.body?.studentId);
    if (!Number.isInteger(formId) || formId <= 0 || !Number.isInteger(studentId) || studentId <= 0) {
      return res.status(400).json({ error: 'Valid offline form ID and student ID are required.' });
    }

    const [formRows, studentRows, appRows] = await Promise.all([
      db
        .select()
        .from(universityOfflineForms)
        .where(and(eq(universityOfflineForms.id, formId), isNull(universityOfflineForms.deletedAt)))
        .limit(1),
      db
        .select()
        .from(students)
        .where(and(eq(students.id, studentId), isNull(students.deletedAt)))
        .limit(1),
      db
        .select()
        .from(applications)
        .where(eq(applications.studentId, studentId))
        .orderBy(desc(applications.createdAt)),
    ]);

    if (!formRows[0]) return res.status(404).json({ error: 'Offline form template not found.' });
    if (!studentRows[0]) return res.status(404).json({ error: 'Student portfolio not found.' });

    const f = formRows[0];
    const s = studentRows[0];
    let slots = applyPermanentOfflineFormRulesToSlots(
      (Array.isArray(f.slotsJson) ? f.slotsJson : []) as OfflineFormSlot[],
      f.fillPrompt || undefined,
      { formTitle: f.formTitle, universityName: f.universityName, fileName: f.fileName }
    );
    if (
      f.fileFormat === 'docx' &&
      shouldAutoReanalyzeDocxSlots(slots, f.fillPrompt || undefined, {
        formTitle: f.formTitle,
        universityName: f.universityName,
        fileName: f.fileName,
      })
    ) {
      try {
        const buf = await fileStorage.getObject(f.storageKey);
        const detected = await autoDetectOfflineFormSpotsWithAI({
          fileFormat: 'docx',
          fileBuffer: buf,
          mimeType: f.mimeType,
          fileName: f.fileName,
          fillPrompt: f.fillPrompt || undefined,
        });
        if (detected.length > 0) {
          slots = detected;
          await db
            .update(universityOfflineForms)
            .set({ slotsJson: detected, updatedAt: new Date() })
            .where(eq(universityOfflineForms.id, f.id));
        }
      } catch (err) {
        console.warn(`Fill-preview DOCX auto-upgrade failed for form ${f.id}:`, err);
      }
    }
    if (slots.length === 0) {
      return res.status(400).json({
        error: 'This offline form has no highlighted boxes yet. Highlight and analyze fields first.',
      });
    }

    const decryptedAddress = decryptSecret(s.addressEncrypted);
    const decryptedFatherId = decryptSecret(s.fatherIdEncrypted);
    const decryptedMotherId = decryptSecret(s.motherIdEncrypted);
    const profileExt = buildPortfolioProfileFromStudent(s, {
      address: decryptedAddress,
      fatherIdOrPassport: decryptedFatherId,
      motherIdOrPassport: decryptedMotherId,
    });

    const effectiveAddress =
      decryptedAddress.trim() ||
      buildFallbackAddressFromBirthplace(s.placeOfBirth, profileExt.country || s.nationality).address;

    const matchingApp =
      appRows.find((a) =>
        f.universityId
          ? a.universityId === f.universityId
          : a.universityName.toLowerCase().includes(f.universityName.toLowerCase())
      ) || appRows[0];

    const valuesBySlotId = await resolveOfflineFormValuesForStudent(
      slots,
      {
        fullName: s.fullName,
        surname: s.surname,
        givenName: s.givenName,
        passportNumber: s.passportNumber,
        passportIssueDate: s.passportIssueDate,
        passportExpiryDate: s.passportExpiryDate,
        nationality: s.nationality,
        placeOfBirth: s.placeOfBirth,
        dateOfBirth: s.dateOfBirth,
        phone: s.phone,
        email: s.email,
        address: effectiveAddress,
        profileExt,
        targetUniversity: matchingApp?.universityName || f.universityName,
        targetMajor: matchingApp?.majorName || f.majorName || '',
      },
      undefined,
      f.fillPrompt || undefined
    );

    return res.json({
      valuesBySlotId,
      studentName: s.fullName,
      passportNumber: s.passportNumber,
    });
  });

  app.post('/api/offline-forms/:id/download-filled', requireAuth, async (req, res) => {
    const formId = Number(req.params.id);
    const studentId = Number(req.body?.studentId);
    if (!Number.isInteger(formId) || formId <= 0 || !Number.isInteger(studentId) || studentId <= 0) {
      return res.status(400).json({ error: 'Valid offline form ID and student ID are required.' });
    }

    const [formRows, studentRows] = await Promise.all([
      db
        .select()
        .from(universityOfflineForms)
        .where(and(eq(universityOfflineForms.id, formId), isNull(universityOfflineForms.deletedAt)))
        .limit(1),
      db
        .select()
        .from(students)
        .where(and(eq(students.id, studentId), isNull(students.deletedAt)))
        .limit(1),
    ]);
    if (!formRows[0]) return res.status(404).json({ error: 'Offline form template not found.' });
    if (!studentRows[0]) return res.status(404).json({ error: 'Student portfolio not found.' });

    const f = formRows[0];
    const s = studentRows[0];
    let slots = applyPermanentOfflineFormRulesToSlots(
      (Array.isArray(f.slotsJson) ? f.slotsJson : []) as OfflineFormSlot[],
      f.fillPrompt || undefined,
      { formTitle: f.formTitle, universityName: f.universityName, fileName: f.fileName }
    );
    const valuesBySlotId = (req.body?.valuesBySlotId || {}) as Record<string, string>;

    try {
      const [origBuf, studentDocs] = await Promise.all([
        fileStorage.getObject(f.storageKey),
        db.select().from(studentDocuments).where(eq(studentDocuments.studentId, studentId)),
      ]);
      if (
        f.fileFormat === 'docx' &&
        shouldAutoReanalyzeDocxSlots(slots, f.fillPrompt || undefined, {
          formTitle: f.formTitle,
          universityName: f.universityName,
          fileName: f.fileName,
        })
      ) {
        try {
          const detected = await autoDetectOfflineFormSpotsWithAI({
            fileFormat: 'docx',
            fileBuffer: origBuf,
            mimeType: f.mimeType,
            fileName: f.fileName,
            fillPrompt: f.fillPrompt || undefined,
          });
          if (detected.length > 0) {
            slots = detected;
            await db
              .update(universityOfflineForms)
              .set({ slotsJson: detected, updatedAt: new Date() })
              .where(eq(universityOfflineForms.id, f.id));
          }
        } catch (err) {
          console.warn(`Download-filled DOCX auto-upgrade failed for form ${f.id}:`, err);
        }
      }

      let studentPhotoBuffer: Buffer | null = null;
      const needsPhoto = slots.some((sl) => sl.mappedFieldKey === 'studentPhoto');
      if (needsPhoto) {
        const sJson = (s.resolvedFieldsJson || {}) as Record<string, unknown>;
        const sExt = (sJson._portfolioProfile || {}) as { photoStorageKey?: string };
        const photoDoc = pickBestStudentPhotoDoc(studentDocs, sExt.photoStorageKey);
        if (photoDoc) {
          studentPhotoBuffer = await fileStorage.getObject(photoDoc.storageKey).catch(() => null);
        }
      }

      const allowSigPad = Boolean(getRuntimeCrmConfig().enableOfflineSignaturePad);
      const applicantSignatureBuffer = allowSigPad
        ? decodeSignatureBase64(req.body?.applicantSignatureBase64)
        : null;
      const sponsorSignatureBuffer = allowSigPad
        ? decodeSignatureBase64(req.body?.sponsorSignatureBase64)
        : null;

      const rendered = await renderFilledOfflineFormBuffer({
        fileFormat: f.fileFormat as 'docx' | 'pdf' | 'image',
        fileBuffer: origBuf,
        mimeType: f.mimeType,
        slots,
        valuesBySlotId,
        studentPhotoBuffer,
        applicantSignatureBuffer,
        sponsorSignatureBuffer,
        authoritativeStudent: {
          fullName: s.fullName,
          surname: s.surname,
          givenName: s.givenName,
          passportNumber: s.passportNumber,
          nationality: s.nationality,
          dateOfBirth: s.dateOfBirth,
        },
      });

      await writeAuditLog({
        actorUid: req.staffUser!.uid,
        actorEmail: req.staffUser!.email,
        action: 'OFFLINE_FORM_FILLED',
        entityType: 'student',
        entityId: String(studentId),
        details: `Generated filled ${rendered.downloadExt.toUpperCase()} offline form "${f.formTitle}" for ${s.fullName}`,
      });

      const downloadName = buildExactOfflineFormDownloadName(
        f.formTitle,
        f.fileName,
        rendered.downloadExt
      );
      res.setHeader('Content-Type', rendered.mimeType);
      res.setHeader('Content-Disposition', toUtf8ContentDisposition(downloadName));
      return res.send(rendered.buffer);
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to generate filled offline form.',
      });
    }
  });

  app.post('/api/offline-forms/parse-text', requireAuth, async (req, res) => {
    const rawText = typeof req.body?.rawText === 'string' ? req.body.rawText : '';
    const targetKeys = Array.isArray(req.body?.targetKeys)
      ? req.body.targetKeys.filter((k: unknown): k is string => typeof k === 'string')
      : [];
    if (!rawText.trim()) {
      return res.status(400).json({ error: 'Paste student information text first.' });
    }
    try {
      const fields = await parseQuickTextToOfflineFieldValues(rawText, targetKeys);
      return res.json({ fields });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to extract information from text.',
      });
    }
  });

  app.post('/api/offline-forms/inspect-bundle', requireAuth, async (req, res) => {
    const rawFormIds = Array.isArray(req.body?.formIds) ? req.body.formIds : [];
    const formIds = rawFormIds
      .map((id: unknown) => Number(id))
      .filter((id: number) => Number.isInteger(id) && id > 0);
    const studentId = req.body?.studentId ? Number(req.body.studentId) : undefined;

    if (formIds.length === 0) {
      return res.status(400).json({ error: 'At least one offline form ID is required.' });
    }

    const formRows = await db
      .select()
      .from(universityOfflineForms)
      .where(and(inArray(universityOfflineForms.id, formIds), isNull(universityOfflineForms.deletedAt)))
      .orderBy(asc(universityOfflineForms.id));

    if (formRows.length === 0) {
      return res.status(404).json({ error: 'Offline form template(s) not found.' });
    }

    let baseCtx: ReturnType<typeof createEmptyStudentFillContext> | undefined;
    let hasStudentPhoto = false;
    let studentName = '';
    let passportNumber = '';

    if (studentId && Number.isInteger(studentId) && studentId > 0) {
      const [studentRows, appRows, docs] = await Promise.all([
        db
          .select()
          .from(students)
          .where(and(eq(students.id, studentId), isNull(students.deletedAt)))
          .limit(1),
        db
          .select()
          .from(applications)
          .where(eq(applications.studentId, studentId))
          .orderBy(desc(applications.createdAt)),
        db.select().from(studentDocuments).where(eq(studentDocuments.studentId, studentId)),
      ]);

      const s = studentRows[0];
      if (!s) {
        return res.status(404).json({ error: 'Student portfolio not found.' });
      }

      studentName = s.fullName;
      passportNumber = s.passportNumber;

      const decryptedAddress = decryptSecret(s.addressEncrypted);
      const decryptedFatherId = decryptSecret(s.fatherIdEncrypted);
      const decryptedMotherId = decryptSecret(s.motherIdEncrypted);
      const profileExt = buildPortfolioProfileFromStudent(s, {
        address: decryptedAddress,
        fatherIdOrPassport: decryptedFatherId,
        motherIdOrPassport: decryptedMotherId,
      });

      const primaryUni = formRows[0];
      const matchingApp =
        appRows.find((a) =>
          primaryUni.universityId
            ? a.universityId === primaryUni.universityId
            : a.universityName.toLowerCase().includes(primaryUni.universityName.toLowerCase())
        ) || appRows[0];

      const photoDoc = pickBestStudentPhotoDoc(docs, profileExt.photoStorageKey);
      hasStudentPhoto = Boolean(photoDoc);

      baseCtx = {
        fullName: s.fullName,
        surname: s.surname,
        givenName: s.givenName,
        passportNumber: s.passportNumber,
        passportIssueDate: s.passportIssueDate,
        passportExpiryDate: s.passportExpiryDate,
        nationality: s.nationality,
        placeOfBirth: s.placeOfBirth,
        dateOfBirth: s.dateOfBirth,
        phone: s.phone,
        email: s.email,
        address: decryptedAddress.trim(),
        profileExt,
        targetUniversity: matchingApp?.universityName || primaryUni.universityName,
        targetMajor: matchingApp?.majorName || primaryUni.majorName || '',
      };
    }

    // Lazily analyze or upgrade stale DOCX slots so old templates (e.g., Youjiang 2-slot or pre-rule Xingtai) work seamlessly
    for (const f of formRows) {
      const existingSlots = applyPermanentOfflineFormRulesToSlots(
        Array.isArray(f.slotsJson) ? (f.slotsJson as OfflineFormSlot[]) : [],
        f.fillPrompt || undefined,
        { formTitle: f.formTitle, universityName: f.universityName, fileName: f.fileName }
      );
      f.slotsJson = existingSlots;
      if (
        f.fileFormat === 'docx' &&
        shouldAutoReanalyzeDocxSlots(existingSlots, f.fillPrompt || undefined, {
          formTitle: f.formTitle,
          universityName: f.universityName,
          fileName: f.fileName,
        })
      ) {
        try {
          const buf = await fileStorage.getObject(f.storageKey);
          const detected = await autoDetectOfflineFormSpotsWithAI({
            fileFormat: 'docx',
            fileBuffer: buf,
            mimeType: f.mimeType,
            fileName: f.fileName,
            fillPrompt: f.fillPrompt || undefined,
          });
          if (detected.length > 0) {
            f.slotsJson = detected;
            await db
              .update(universityOfflineForms)
              .set({ slotsJson: detected, updatedAt: new Date() })
              .where(eq(universityOfflineForms.id, f.id));
          }
        } catch (err) {
          console.warn(`Lazy DOCX slot auto-detect failed for form ${f.id}:`, err);
        }
      }
    }

    const fields = inspectRequiredFieldsForBundle(
      formRows.map((f) => ({
        formTitle: f.formTitle,
        slots: (Array.isArray(f.slotsJson) ? f.slotsJson : []) as OfflineFormSlot[],
      })),
      baseCtx,
      hasStudentPhoto
    );

    return res.json({
      fields,
      hasStudentPhoto,
      studentName,
      passportNumber,
      formSummaries: formRows.map((f) => ({
        id: f.id,
        formTitle: f.formTitle,
        universityName: f.universityName,
        majorName: f.majorName || '',
        fillPrompt: f.fillPrompt || '',
        fileFormat: f.fileFormat,
        slotCount: Array.isArray(f.slotsJson) ? f.slotsJson.length : 0,
      })),
    });
  });

  async function generateFilledOfflineFormsDownload(params: {
    formRows: Array<typeof universityOfflineForms.$inferSelect>;
    studentId?: number;
    fieldValues?: Record<string, string>;
    photoBase64?: string;
    applicantSignatureBase64?: string;
    sponsorSignatureBase64?: string;
    mode: 'single' | 'zip';
    staffUser: { uid: string; email: string };
    preferredApp?: { universityName: string; majorName: string } | null;
  }): Promise<{ buffer: Buffer; mimeType: string; downloadName: string }> {
    const {
      formRows,
      studentId,
      fieldValues = {},
      photoBase64 = '',
      applicantSignatureBase64 = '',
      sponsorSignatureBase64 = '',
      mode,
      staffUser,
      preferredApp = null,
    } = params;
    const allowSigPad = Boolean(getRuntimeCrmConfig().enableOfflineSignaturePad);
    const applicantSignatureBuffer = allowSigPad
      ? decodeSignatureBase64(applicantSignatureBase64)
      : null;
    const sponsorSignatureBuffer = allowSigPad
      ? decodeSignatureBase64(sponsorSignatureBase64)
      : null;

    let baseCtx = createEmptyStudentFillContext(
      preferredApp?.universityName || formRows[0].universityName
    );
    let studentPhotoBuffer: Buffer | null = null;
    let displayStudentName = fieldValues.fullName?.trim() || 'Quick_Fill';

    if (studentId && Number.isInteger(studentId) && studentId > 0) {
      const [studentRows, appRows, docs] = await Promise.all([
        db
          .select()
          .from(students)
          .where(and(eq(students.id, studentId), isNull(students.deletedAt)))
          .limit(1),
        db
          .select()
          .from(applications)
          .where(eq(applications.studentId, studentId))
          .orderBy(desc(applications.createdAt)),
        db.select().from(studentDocuments).where(eq(studentDocuments.studentId, studentId)),
      ]);
      const s = studentRows[0];
      if (!s) {
        const err = new Error('Student portfolio not found.') as Error & { statusCode?: number };
        err.statusCode = 404;
        throw err;
      }
      displayStudentName = s.fullName;

      const decryptedAddress = decryptSecret(s.addressEncrypted);
      const decryptedFatherId = decryptSecret(s.fatherIdEncrypted);
      const decryptedMotherId = decryptSecret(s.motherIdEncrypted);
      const profileExt = buildPortfolioProfileFromStudent(s, {
        address: decryptedAddress,
        fatherIdOrPassport: decryptedFatherId,
        motherIdOrPassport: decryptedMotherId,
      });

      const effectiveAddress =
        decryptedAddress.trim() ||
        buildFallbackAddressFromBirthplace(s.placeOfBirth, profileExt.country || s.nationality)
          .address;

      const primaryUni = formRows[0];
      const matchingApp =
        preferredApp ||
        appRows.find((a) =>
          primaryUni.universityId
            ? a.universityId === primaryUni.universityId
            : a.universityName.toLowerCase().includes(primaryUni.universityName.toLowerCase())
        ) ||
        appRows[0];

      baseCtx = {
        fullName: s.fullName,
        surname: s.surname,
        givenName: s.givenName,
        passportNumber: s.passportNumber,
        passportIssueDate: s.passportIssueDate,
        passportExpiryDate: s.passportExpiryDate,
        nationality: s.nationality,
        placeOfBirth: s.placeOfBirth,
        dateOfBirth: s.dateOfBirth,
        phone: s.phone,
        email: s.email,
        address: effectiveAddress,
        profileExt,
        targetUniversity: matchingApp?.universityName || primaryUni.universityName,
        targetMajor: matchingApp?.majorName || primaryUni.majorName || '',
      };

      const photoDoc = pickBestStudentPhotoDoc(docs, profileExt.photoStorageKey);
      if (photoDoc) {
        studentPhotoBuffer = await fileStorage.getObject(photoDoc.storageKey).catch(() => null);
      }
    }

    if (photoBase64) {
      const rawB64 = photoBase64.replace(/^data:[^;]+;base64,/i, '');
      try {
        const decoded = Buffer.from(rawB64, 'base64');
        if (decoded.length > 0) studentPhotoBuffer = decoded;
      } catch {
        // Ignore invalid base64
      }
    }

    const renderedFiles: Array<{
      fileName: string;
      mimeType: string;
      downloadExt: string;
      buffer: Buffer;
    }> = [];

    const usedEntryNames = new Set<string>();
    for (let i = 0; i < formRows.length; i++) {
      const f = formRows[i];
      let slots = applyPermanentOfflineFormRulesToSlots(
        (Array.isArray(f.slotsJson) ? f.slotsJson : []) as OfflineFormSlot[],
        f.fillPrompt || undefined,
        { formTitle: f.formTitle, universityName: f.universityName, fileName: f.fileName }
      );
      const origBuf = await fileStorage.getObject(f.storageKey);
      if (
        f.fileFormat === 'docx' &&
        shouldAutoReanalyzeDocxSlots(slots, f.fillPrompt || undefined, {
          formTitle: f.formTitle,
          universityName: f.universityName,
          fileName: f.fileName,
        })
      ) {
        try {
          const detected = await autoDetectOfflineFormSpotsWithAI({
            fileFormat: 'docx',
            fileBuffer: origBuf,
            mimeType: f.mimeType,
            fileName: f.fileName,
            fillPrompt: f.fillPrompt || undefined,
          });
          if (detected.length > 0) {
            slots = detected;
            await db
              .update(universityOfflineForms)
              .set({ slotsJson: detected, updatedAt: new Date() })
              .where(eq(universityOfflineForms.id, f.id));
          }
        } catch (err) {
          console.warn(`Fill-bundle DOCX auto-detect fallback failed for form ${f.id}:`, err);
        }
      }
      const formCtx =
        !baseCtx.targetMajor && f.majorName
          ? { ...baseCtx, targetMajor: f.majorName }
          : baseCtx;
      const runtimeCfg = getRuntimeCrmConfig();
      const uniKey = (f.universityName || '').trim().toLowerCase();
      const excludedIds = new Set(runtimeCfg.excludedGlobalRulesByUniversity?.[uniKey] || []);
      const extraPromptLines: string[] = [];
      for (const r of runtimeCfg.offlineFormRules || []) {
        if (r.enabled && !excludedIds.has(r.id) && r.customPromptRule?.trim()) {
          extraPromptLines.push(`- [Global] ${r.customPromptRule.trim()}`);
        }
      }
      for (const ur of runtimeCfg.universityOfflineRules || []) {
        if (
          ur.enabled &&
          ur.universityName.trim().toLowerCase() === uniKey &&
          ur.customPromptRule?.trim()
        ) {
          extraPromptLines.push(`- [${ur.universityName}] ${ur.customPromptRule.trim()}`);
        }
      }
      const effectiveFillPrompt =
        extraPromptLines.length > 0
          ? [f.fillPrompt?.trim() || '', ...extraPromptLines].filter(Boolean).join('\n')
          : f.fillPrompt || undefined;
      const valuesBySlotId = await resolveOfflineFormValuesForStudent(
        slots,
        formCtx,
        fieldValues,
        effectiveFillPrompt
      );
      const rendered = await renderFilledOfflineFormBuffer({
        fileFormat: f.fileFormat as 'docx' | 'pdf' | 'image',
        fileBuffer: origBuf,
        mimeType: f.mimeType,
        slots,
        valuesBySlotId,
        studentPhotoBuffer,
        applicantSignatureBuffer,
        sponsorSignatureBuffer,
        authoritativeStudent:
          studentId && Number.isInteger(studentId) && studentId > 0
            ? {
                fullName: baseCtx.fullName,
                surname: baseCtx.surname,
                givenName: baseCtx.givenName,
                passportNumber: baseCtx.passportNumber,
                nationality: baseCtx.nationality,
                dateOfBirth: baseCtx.dateOfBirth,
              }
            : null,
      });
      const baseEntryName = buildExactOfflineFormDownloadName(
        f.formTitle,
        f.fileName,
        rendered.downloadExt
      );
      let entryName = baseEntryName;
      if (usedEntryNames.has(entryName.toLowerCase())) {
        const dotIdx = baseEntryName.lastIndexOf('.');
        const stem = dotIdx > 0 ? baseEntryName.slice(0, dotIdx) : baseEntryName;
        const extPart = dotIdx > 0 ? baseEntryName.slice(dotIdx) : '';
        let suffix = 2;
        while (usedEntryNames.has(`${stem} (${suffix})${extPart}`.toLowerCase())) {
          suffix += 1;
        }
        entryName = `${stem} (${suffix})${extPart}`;
      }
      usedEntryNames.add(entryName.toLowerCase());
      renderedFiles.push({
        fileName: entryName,
        mimeType: rendered.mimeType,
        downloadExt: rendered.downloadExt,
        buffer: rendered.buffer,
      });
    }

    await writeAuditLog({
      actorUid: staffUser.uid,
      actorEmail: staffUser.email,
      action: 'OFFLINE_FORM_FILLED',
      entityType: 'student',
      entityId: studentId ? String(studentId) : 'quick_paste',
      details: `Generated ${renderedFiles.length} filled offline form(s) for ${preferredApp?.universityName || formRows[0].universityName} (${displayStudentName})`,
    });

    if (renderedFiles.length === 1 || mode === 'single') {
      const first = renderedFiles[0];
      return {
        buffer: first.buffer,
        mimeType: first.mimeType,
        downloadName: buildExactOfflineFormDownloadName(
          formRows[0].formTitle,
          formRows[0].fileName,
          first.downloadExt
        ),
      };
    }

    const zip = new JSZip();
    for (const rf of renderedFiles) {
      zip.file(rf.fileName, rf.buffer);
    }
    const zipBuf = await zip.generateAsync({ type: 'nodebuffer' });
    return {
      buffer: zipBuf,
      mimeType: 'application/zip',
      downloadName: buildExactOfflineFormDownloadName(
        preferredApp?.universityName || formRows[0].universityName,
        'Offline_Forms',
        'zip'
      ),
    };
  }

  app.post('/api/applications/:id/apply-offline-form', requireAuth, async (req, res) => {
    const appId = Number(req.params.id);
    if (!Number.isInteger(appId) || appId <= 0) {
      return res.status(400).json({ error: 'Invalid application ID.' });
    }

    const foundApp = await db
      .select()
      .from(applications)
      .where(eq(applications.id, appId))
      .limit(1);
    if (!foundApp[0]) {
      return res.status(404).json({ error: 'Application not found.' });
    }
    const appRow = foundApp[0];

    const allForms = await db
      .select()
      .from(universityOfflineForms)
      .where(isNull(universityOfflineForms.deletedAt))
      .orderBy(asc(universityOfflineForms.id));

    const matchedForms = findMatchingOfflineFormsForUniversity(
      allForms,
      appRow.universityId,
      appRow.universityName
    );

    if (matchedForms.length === 0) {
      return res.status(404).json({
        code: 'NO_OFFLINE_FORM_TEMPLATE',
        error: `No offline form template uploaded for ${appRow.universityName} yet. Upload the template in Offline Form first.`,
      });
    }

    try {
      const payload = await generateFilledOfflineFormsDownload({
        formRows: matchedForms,
        studentId: appRow.studentId,
        mode: matchedForms.length === 1 ? 'single' : 'zip',
        staffUser: { uid: req.staffUser!.uid, email: req.staffUser!.email },
        preferredApp: {
          universityName: appRow.universityName,
          majorName: appRow.majorName,
        },
      });
      res.setHeader('Content-Type', payload.mimeType);
      res.setHeader('Content-Disposition', toUtf8ContentDisposition(payload.downloadName));
      return res.send(payload.buffer);
    } catch (err) {
      const statusCode = (err as { statusCode?: number })?.statusCode || 500;
      return res.status(statusCode).json({
        error: err instanceof Error ? err.message : 'Failed to auto-fill offline form.',
      });
    }
  });

  app.post('/api/offline-forms/fill-bundle', requireAuth, async (req, res) => {
    const rawFormIds = Array.isArray(req.body?.formIds) ? req.body.formIds : [];
    const formIds = rawFormIds
      .map((id: unknown) => Number(id))
      .filter((id: number) => Number.isInteger(id) && id > 0);
    const studentId = req.body?.studentId ? Number(req.body.studentId) : undefined;
    const fieldValues =
      req.body?.fieldValues && typeof req.body.fieldValues === 'object'
        ? (req.body.fieldValues as Record<string, string>)
        : {};
    const photoBase64 = typeof req.body?.photoBase64 === 'string' ? req.body.photoBase64.trim() : '';
    const applicantSignatureBase64 =
      typeof req.body?.applicantSignatureBase64 === 'string'
        ? req.body.applicantSignatureBase64.trim()
        : '';
    const sponsorSignatureBase64 =
      typeof req.body?.sponsorSignatureBase64 === 'string'
        ? req.body.sponsorSignatureBase64.trim()
        : '';
    const mode = req.body?.mode === 'single' ? 'single' : 'zip';

    if (formIds.length === 0) {
      return res.status(400).json({ error: 'Select at least one form to fill.' });
    }

    const formRows = await db
      .select()
      .from(universityOfflineForms)
      .where(and(inArray(universityOfflineForms.id, formIds), isNull(universityOfflineForms.deletedAt)))
      .orderBy(asc(universityOfflineForms.id));

    if (formRows.length === 0) {
      return res.status(404).json({ error: 'Offline form template(s) not found.' });
    }

    try {
      const payload = await generateFilledOfflineFormsDownload({
        formRows,
        studentId,
        fieldValues,
        photoBase64,
        applicantSignatureBase64,
        sponsorSignatureBase64,
        mode,
        staffUser: { uid: req.staffUser!.uid, email: req.staffUser!.email },
      });
      res.setHeader('Content-Type', payload.mimeType);
      res.setHeader('Content-Disposition', toUtf8ContentDisposition(payload.downloadName));
      return res.send(payload.buffer);
    } catch (err) {
      const statusCode = (err as { statusCode?: number })?.statusCode || 500;
      return res.status(statusCode).json({
        error: err instanceof Error ? err.message : 'Failed to fill offline form bundle.',
      });
    }
  });
}
