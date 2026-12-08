import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckSquare,
  ClipboardCheck,
  Download,
  FileImage,
  FileText,
  Loader2,
  RotateCcw,
  SquareX,
  X,
} from 'lucide-react';
import { PDFDocument } from 'pdf-lib';
import { useAuth } from '../lib/authContext';
import type { ApplicationItem, StudentPortfolioDetail } from '../types/crm';

export interface CrossCheckModalProps {
  studentId: number | null;
  initialStudent?: StudentPortfolioDetail | null;
  initialApplicationId?: number | null;
  onClose: () => void;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

type CheckState = 'checked' | 'flagged';

interface CrossCheckRow {
  key: string;
  label: string;
  value: string;
  defaultState: CheckState;
  flagReason?: string;
}

function cleanUpper(v: string | null | undefined): string {
  return (v || '').trim().replace(/\s+/g, ' ').toUpperCase();
}

function isPassportExpired(expiry: string): boolean {
  const m = expiry.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const exp = new Date(`${m[1]}-${m[2]}-${m[3]}T23:59:59Z`);
  return !Number.isNaN(exp.getTime()) && exp.getTime() < Date.now();
}

function buildCrossCheckRows(
  student: StudentPortfolioDetail,
  selectedApp: ApplicationItem | null
): CrossCheckRow[] {
  const passport = cleanUpper(student.passportNumber);
  const passportExpiry = (student.passportExpiryDate || '').trim();
  const expired = passportExpiry ? isPassportExpired(passportExpiry) : false;

  const fullName =
    cleanUpper(student.fullName) ||
    cleanUpper([student.surname, student.givenName].filter(Boolean).join(' '));
  const nationality = cleanUpper(student.nationality);
  const placeOfBirth = cleanUpper(student.placeOfBirth);
  const dateOfBirth = (student.dateOfBirth || '').trim();
  const gender = cleanUpper(student.gender);
  const maritalStatus = cleanUpper(student.maritalStatus);
  const address = cleanUpper(student.address);
  const phone = (student.phone || '').trim();
  const email = (student.email || '').trim();

  const homeAddressTel =
    address && phone
      ? `${address} & ${phone}`
      : address || phone || '';

  const highestAcademic =
    cleanUpper(student.educationHistory?.[0]?.universityName) ||
    cleanUpper(student.institutionName);

  const occupation = cleanUpper(student.currentOccupation) || 'STUDENT';
  const isEmployee = /\b(EMPLOY|WORK|STAFF|ENGINEER|MANAGER|TEACHER|DOCTOR|BUSINESS)\b/i.test(
    occupation
  );

  const resolvedEmployer =
    cleanUpper(student.resolvedFields?.employer?.value) ||
    cleanUpper(student.resolvedFields?.employer_or_institution?.value) ||
    cleanUpper(student.resolvedFields?.work_unit?.value);

  const employerOrInstitution = isEmployee
    ? resolvedEmployer || 'PRIVATE COMPANY'
    : highestAcademic || resolvedEmployer;

  const appUni = cleanUpper(selectedApp?.universityName);
  const appMajor = cleanUpper(selectedApp?.majorName);
  const appliedProgram =
    appUni && appMajor ? `${appUni} — ${appMajor}` : appUni || appMajor || '';

  const rows: CrossCheckRow[] = [
    {
      key: 'passport',
      label: 'PASSPORT',
      value: passportExpiry ? `${passport || '—'}  (EXP: ${passportExpiry})` : passport || '—',
      defaultState: !passport || expired ? 'flagged' : 'checked',
      flagReason: !passport
        ? 'Missing passport number'
        : expired
          ? 'Passport appears expired'
          : undefined,
    },
    {
      key: 'fullName',
      label: 'FULL NAME',
      value: fullName || '—',
      defaultState: fullName ? 'checked' : 'flagged',
      flagReason: fullName ? undefined : 'Missing full name',
    },
    {
      key: 'nationality',
      label: 'NATIONALITY',
      value: nationality || '—',
      defaultState: nationality ? 'checked' : 'flagged',
      flagReason: nationality ? undefined : 'Missing nationality',
    },
    {
      key: 'placeOfBirth',
      label: 'PLACE OF BIRTH',
      value: placeOfBirth || '—',
      defaultState: placeOfBirth ? 'checked' : 'flagged',
      flagReason: placeOfBirth ? undefined : 'Missing place of birth',
    },
    {
      key: 'dateOfBirth',
      label: 'DATE OF BIRTH',
      value: dateOfBirth || '—',
      defaultState: dateOfBirth ? 'checked' : 'flagged',
      flagReason: dateOfBirth ? undefined : 'Missing date of birth',
    },
    {
      key: 'gender',
      label: 'GENDER',
      value: gender || '—',
      defaultState: gender ? 'checked' : 'flagged',
      flagReason: gender ? undefined : 'Missing gender',
    },
    {
      key: 'maritalStatus',
      label: 'MARITAL STATUS',
      value: maritalStatus || '—',
      defaultState: maritalStatus ? 'checked' : 'flagged',
      flagReason: maritalStatus ? undefined : 'Missing marital status',
    },
    {
      key: 'homeAddressTel',
      label: 'HOME ADDRESS & TEL',
      value: homeAddressTel || '—',
      defaultState: address && phone ? 'checked' : 'flagged',
      flagReason:
        !address && !phone
          ? 'Missing address & phone'
          : !address
            ? 'Missing home address'
            : !phone
              ? 'Missing phone number'
              : undefined,
    },
    {
      key: 'email',
      label: 'EMAIL',
      value: email || '—',
      defaultState: email ? 'checked' : 'flagged',
      flagReason: email ? undefined : 'Missing email address',
    },
    {
      key: 'highestAcademic',
      label: 'HIGHEST ACADEMIC',
      value: highestAcademic || '—',
      defaultState: highestAcademic ? 'checked' : 'flagged',
      flagReason: highestAcademic ? undefined : 'Missing highest academic school',
    },
    {
      key: 'occupation',
      label: 'OCCUPATION',
      value: occupation || '—',
      defaultState: occupation ? 'checked' : 'flagged',
      flagReason: occupation ? undefined : 'Missing occupation',
    },
    {
      key: 'employerOrInstitution',
      label: 'EMPLOYER OR INSTITUTION AFFILIATED',
      value: employerOrInstitution || '—',
      defaultState:
        !employerOrInstitution || (isEmployee && !resolvedEmployer)
          ? 'flagged'
          : 'checked',
      flagReason: !employerOrInstitution
        ? 'Missing employer or affiliated school'
        : isEmployee && !resolvedEmployer
          ? 'Verify employer vs school affiliation before submitting'
          : undefined,
    },
    {
      key: 'appliedProgram',
      label: 'APPLIED UNIVERSITY & MAJOR',
      value: appliedProgram || '—',
      defaultState: appUni && appMajor ? 'checked' : 'flagged',
      flagReason: !appUni || !appMajor ? 'Verify target university & major' : undefined,
    },
  ];

  return rows;
}

function wrapCanvasLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const raw = (text || '—').trim() || '—';
  const words = raw.split(/\s+/);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const candidate = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(candidate).width <= maxWidth) {
      cur = candidate;
    } else {
      if (cur) lines.push(cur);
      if (ctx.measureText(w).width <= maxWidth) {
        cur = w;
      } else {
        // Hard-break ultra-long tokens (like emails/urls)
        let chunk = '';
        for (const ch of w) {
          if (ctx.measureText(chunk + ch).width > maxWidth && chunk) {
            lines.push(chunk);
            chunk = ch;
          } else {
            chunk += ch;
          }
        }
        cur = chunk;
      }
    }
  }
  if (cur) lines.push(cur);
  return lines.length > 0 ? lines : ['—'];
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

async function loadImageFromDataUrl(dataUrl: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

async function renderCrossCheckCanvas(params: {
  passport: string;
  name: string;
  university: string;
  major: string;
  rows: Array<CrossCheckRow & { state: CheckState }>;
  photoDataUrl: string | null;
}): Promise<HTMLCanvasElement> {
  const { passport, name, university, major, rows, photoDataUrl } = params;

  const width = 1600;
  const labelColW = 450;
  const iconColW = 110;
  const valColW = width - labelColW - iconColW;
  const headerH = 225;
  const footerH = 44;

  const measureCanvas = document.createElement('canvas');
  measureCanvas.width = width;
  measureCanvas.height = 100;
  const mCtx = measureCanvas.getContext('2d')!;

  const rowLayouts = rows.map((row) => {
    mCtx.font = '700 21px "Plus Jakarta Sans", "Segoe UI", Arial, sans-serif';
    const labelLines = wrapCanvasLines(mCtx, row.label, labelColW - 48);
    mCtx.font = '600 22px "Plus Jakarta Sans", "Segoe UI", Arial, sans-serif';
    const valLines = wrapCanvasLines(mCtx, row.value, valColW - 56);
    const maxLines = Math.max(labelLines.length, valLines.length);
    const rowHeight = Math.max(66, maxLines * 30 + 34);
    return { ...row, labelLines, valLines, rowHeight };
  });

  const tableH = rowLayouts.reduce((acc, r) => acc + r.rowHeight, 0);
  const totalHeight = headerH + tableH + footerH;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = totalHeight;
  const ctx = canvas.getContext('2d')!;

  // Crisp white canvas background
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, totalHeight);

  // Header Banner (#103945 Dark Teal matching reference)
  ctx.fillStyle = '#103945';
  ctx.fillRect(0, 0, width, headerH);

  // Subtle gold bottom accent hairline under header
  ctx.fillStyle = '#E9AA35';
  ctx.fillRect(0, headerH - 4, width, 4);

  // Left Title: "Cross-check"
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 60px "Plus Jakarta Sans", "Segoe UI", Arial, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText('Cross-check', 52, 92);

  ctx.fillStyle = 'rgba(255,255,255,0.68)';
  ctx.font = '600 16px "Plus Jakarta Sans", "Segoe UI", Arial, sans-serif';
  ctx.fillText('PRE-SUBMISSION VERIFICATION SHEET', 54, 146);

  // Photo slot on far right if available
  const photoImg = photoDataUrl ? await loadImageFromDataUrl(photoDataUrl) : null;
  const metaRightLimit = photoImg ? width - 210 : width - 52;
  const metaStartX = 760;

  if (photoImg) {
    const pW = 122;
    const pH = 152;
    const pX = width - pW - 52;
    const pY = Math.round((headerH - pH) / 2);
    ctx.save();
    drawRoundedRect(ctx, pX, pY, pW, pH, 10);
    ctx.clip();
    // Cover-crop cleanly
    const scale = Math.max(pW / photoImg.width, pH / photoImg.height);
    const drawW = photoImg.width * scale;
    const drawH = photoImg.height * scale;
    ctx.drawImage(
      photoImg,
      pX + (pW - drawW) / 2,
      pY + (pH - drawH) / 2,
      drawW,
      drawH
    );
    ctx.restore();
    ctx.strokeStyle = 'rgba(233, 170, 53, 0.85)';
    ctx.lineWidth = 3;
    drawRoundedRect(ctx, pX, pY, pW, pH, 10);
    ctx.stroke();
  }

  // Right Header Metadata: PASSPORT / NAME / UNIVERSITY / MAJOR
  const metaLines: Array<{ k: string; v: string }> = [
    { k: 'PASSPORT', v: passport || '—' },
    { k: 'NAME', v: name || '—' },
    { k: 'UNIVERSITY', v: university || '—' },
    ...(major ? [{ k: 'MAJOR', v: major }] : []),
  ];
  let metaY = major ? 46 : 58;
  const metaStep = major ? 40 : 48;
  for (const item of metaLines) {
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(255,255,255,0.68)';
    ctx.font = '600 15px "Plus Jakarta Sans", "Segoe UI", Arial, sans-serif';
    ctx.fillText(item.k, metaStartX, metaY);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 22px "Plus Jakarta Sans", "Segoe UI", Arial, sans-serif';
    const valX = metaStartX + 132;
    const maxValW = Math.max(200, metaRightLimit - valX);
    let txt = item.v;
    while (txt.length > 3 && ctx.measureText(txt).width > maxValW) {
      txt = `${txt.slice(0, -4)}...`;
    }
    ctx.fillText(txt, valX, metaY);
    metaY += metaStep;
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(metaStartX, headerH - 22);
  ctx.lineTo(metaRightLimit, headerH - 22);
  ctx.stroke();

  // Table Rows
  let y = headerH;
  for (let i = 0; i < rowLayouts.length; i++) {
    const r = rowLayouts[i];

    // Left Amber/Gold Label Cell
    ctx.fillStyle = '#EAA733';
    ctx.fillRect(0, y, labelColW, r.rowHeight);

    // Right White Value Cell
    ctx.fillStyle = r.state === 'flagged' ? '#FFF8F6' : '#FFFFFF';
    ctx.fillRect(labelColW, y, width - labelColW, r.rowHeight);

    // Subtle divider line
    ctx.strokeStyle = 'rgba(16, 57, 69, 0.12)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(labelColW, y + r.rowHeight);
    ctx.lineTo(width, y + r.rowHeight);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.beginPath();
    ctx.moveTo(0, y + r.rowHeight);
    ctx.lineTo(labelColW, y + r.rowHeight);
    ctx.stroke();

    // Label Text (Centered horizontally in gold column)
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 20px "Plus Jakarta Sans", "Segoe UI", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const labelBlockH = r.labelLines.length * 28;
    let ly = y + (r.rowHeight - labelBlockH) / 2 + 14;
    for (const line of r.labelLines) {
      ctx.fillText(line, labelColW / 2, ly);
      ly += 28;
    }

    // Value Text (Left aligned in white column)
    ctx.fillStyle = r.state === 'flagged' ? '#991B1B' : '#111827';
    ctx.font = '600 22px "Plus Jakarta Sans", "Segoe UI", Arial, sans-serif';
    ctx.textAlign = 'left';
    const valBlockH = r.valLines.length * 30;
    let vy = y + (r.rowHeight - valBlockH) / 2 + 15;
    for (const line of r.valLines) {
      ctx.fillText(line, labelColW + 32, vy);
      vy += 30;
    }

    // Check / Cross Vector Icon on far right
    const boxSize = 26;
    const bx = width - iconColW / 2 - boxSize / 2;
    const by = y + (r.rowHeight - boxSize) / 2;
    ctx.lineWidth = 2.6;
    ctx.strokeStyle = r.state === 'flagged' ? '#DC2626' : '#103945';
    ctx.fillStyle = r.state === 'flagged' ? '#FEE2E2' : '#FFFFFF';
    drawRoundedRect(ctx, bx, by, boxSize, boxSize, 5);
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    if (r.state === 'checked') {
      ctx.strokeStyle = '#103945';
      ctx.lineWidth = 3;
      ctx.moveTo(bx + 6, by + 13.5);
      ctx.lineTo(bx + 11, by + 19);
      ctx.lineTo(bx + 20, by + 7.5);
    } else {
      ctx.strokeStyle = '#DC2626';
      ctx.lineWidth = 2.8;
      ctx.moveTo(bx + 6.5, by + 6.5);
      ctx.lineTo(bx + boxSize - 6.5, by + boxSize - 6.5);
      ctx.moveTo(bx + boxSize - 6.5, by + 6.5);
      ctx.lineTo(bx + 6.5, by + boxSize - 6.5);
    }
    ctx.stroke();

    y += r.rowHeight;
  }

  // Quiet footer bar
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(0, y, width, footerH);
  ctx.fillStyle = '#64748B';
  ctx.font = '500 14px "Plus Jakarta Sans", "Segoe UI", Arial, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const checkedCount = rowLayouts.filter((r) => r.state === 'checked').length;
  ctx.fillText(
    `Verified Items: ${checkedCount}/${rowLayouts.length}   •   Generated ${new Date().toISOString().slice(0, 10)}`,
    32,
    y + footerH / 2
  );

  return canvas;
}

export function CrossCheckModal({
  studentId,
  initialStudent,
  initialApplicationId,
  onClose,
  onNotify,
}: CrossCheckModalProps) {
  const { apiFetch, idToken } = useAuth();
  const [student, setStudent] = useState<StudentPortfolioDetail | null>(
    initialStudent || null
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selectedAppId, setSelectedAppId] = useState<number | null>(
    initialApplicationId ?? null
  );
  const [manualStates, setManualStates] = useState<Record<string, CheckState>>({});
  const [photoDataUrl, setPhotoDataUrl] = useState<string | null>(null);
  const [exporting, setExporting] = useState<'jpg' | 'pdf' | null>(null);

  useEffect(() => {
    if (!studentId) {
      setStudent(null);
      setError('');
      setManualStates({});
      setPhotoDataUrl(null);
      return;
    }

    if (initialStudent && initialStudent.id === studentId) {
      setStudent(initialStudent);
      setLoading(false);
      setError('');
      const apps = initialStudent.applications || [];
      const preferred =
        (initialApplicationId && apps.find((a) => a.id === initialApplicationId)) ||
        apps[0] ||
        null;
      setSelectedAppId(preferred ? preferred.id : null);
      setManualStates({});
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError('');
    setManualStates({});
    apiFetch<{ student: StudentPortfolioDetail }>(`/api/students/${studentId}`)
      .then((res) => {
        if (cancelled) return;
        setStudent(res.student);
        const apps = res.student.applications || [];
        const preferred =
          (initialApplicationId && apps.find((a) => a.id === initialApplicationId)) ||
          apps[0] ||
          null;
        setSelectedAppId(preferred ? preferred.id : null);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(
          err instanceof Error ? err.message : 'Unable to load student details for cross-check.'
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [studentId, initialStudent, initialApplicationId, apiFetch]);

  // Fetch student photo safely as Data URL (so preview + canvas JPG/PDF never hit CORS or broken img)
  useEffect(() => {
    if (!student?.photoUrl) {
      setPhotoDataUrl(null);
      return;
    }
    let cancelled = false;
    const url = `${student.photoUrl}${idToken ? `&token=${encodeURIComponent(idToken)}` : ''}`;
    fetch(url)
      .then((resp) => (resp.ok ? resp.blob() : null))
      .then((blob) => {
        if (cancelled || !blob || !blob.type.startsWith('image/')) {
          if (!cancelled) setPhotoDataUrl(null);
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          if (!cancelled && typeof reader.result === 'string') {
            setPhotoDataUrl(reader.result);
          }
        };
        reader.onerror = () => {
          if (!cancelled) setPhotoDataUrl(null);
        };
        reader.readAsDataURL(blob);
      })
      .catch(() => {
        if (!cancelled) setPhotoDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [student?.photoUrl, idToken]);

  useEffect(() => {
    if (!studentId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [studentId, onClose]);

  const selectedApp = useMemo(() => {
    if (!student?.applications?.length) return null;
    if (selectedAppId) {
      const match = student.applications.find((a) => a.id === selectedAppId);
      if (match) return match;
    }
    return student.applications[0] || null;
  }, [student, selectedAppId]);

  const rowsWithState = useMemo(() => {
    if (!student) return [];
    const base = buildCrossCheckRows(student, selectedApp);
    return base.map((r) => ({
      ...r,
      state: manualStates[r.key] ?? r.defaultState,
    }));
  }, [student, selectedApp, manualStates]);

  if (!studentId) return null;

  const toggleRowState = (row: CrossCheckRow & { state: CheckState }) => {
    setManualStates((prev) => ({
      ...prev,
      [row.key]: row.state === 'checked' ? 'flagged' : 'checked',
    }));
  };

  const handleMarkAllChecked = () => {
    const next: Record<string, CheckState> = {};
    for (const r of rowsWithState) next[r.key] = 'checked';
    setManualStates(next);
  };

  const handleResetAuto = () => {
    setManualStates({});
  };

  const triggerDownloadBlob = (blob: Blob, fileName: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  const handleExport = async (format: 'jpg' | 'pdf') => {
    if (!student) return;
    setExporting(format);
    try {
      const passport = cleanUpper(student.passportNumber) || `ID_${student.id}`;
      const fullName =
        cleanUpper(student.fullName) ||
        cleanUpper([student.surname, student.givenName].filter(Boolean).join(' ')) ||
        'STUDENT';
      const uniName = cleanUpper(selectedApp?.universityName) || 'UNASSIGNED UNIVERSITY';
      const majorName = cleanUpper(selectedApp?.majorName);

      const canvas = await renderCrossCheckCanvas({
        passport,
        name: fullName,
        university: uniName,
        major: majorName,
        rows: rowsWithState,
        photoDataUrl,
      });

      const safeBase = `CrossCheck_${passport.replace(/[^A-Z0-9_-]+/g, '_')}_${fullName
        .replace(/[^A-Z0-9_-]+/g, '_')
        .slice(0, 32)}`;

      if (format === 'jpg') {
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.96)
        );
        if (!blob) throw new Error('Unable to generate JPG image.');
        triggerDownloadBlob(blob, `${safeBase}.jpg`);
        onNotify(`Cross-Check JPG downloaded for ${fullName}.`, 'success');
      } else {
        const jpgDataUrl = canvas.toDataURL('image/jpeg', 0.96);
        const base64 = jpgDataUrl.split(',')[1] || '';
        const binary = atob(base64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
          bytes[i] = binary.charCodeAt(i);
        }
        const pdfDoc = await PDFDocument.create();
        const embeddedJpg = await pdfDoc.embedJpg(bytes);
        const pageW = 595.28; // A4 width in pt
        const margin = 24;
        const drawW = pageW - margin * 2;
        const drawH = (embeddedJpg.height / embeddedJpg.width) * drawW;
        const pageH = Math.max(841.89, drawH + margin * 2);
        const page = pdfDoc.addPage([pageW, pageH]);
        page.drawImage(embeddedJpg, {
          x: margin,
          y: pageH - margin - drawH,
          width: drawW,
          height: drawH,
        });
        const pdfBytes = await pdfDoc.save();
        const pdfBlob = new Blob([new Uint8Array(pdfBytes)], {
          type: 'application/pdf',
        });
        triggerDownloadBlob(pdfBlob, `${safeBase}.pdf`);
        onNotify(`Cross-Check PDF downloaded for ${fullName}.`, 'success');
      }
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : `Failed to export ${format.toUpperCase()}.`,
        'error'
      );
    } finally {
      setExporting(null);
    }
  };

  const flaggedCount = rowsWithState.filter((r) => r.state === 'flagged').length;
  const checkedCount = rowsWithState.length - flaggedCount;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 backdrop-blur-xs sm:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Pre-Submission Cross-Check"
    >
      <div className="flex max-h-[94vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border-2 border-[#141414] bg-white shadow-2xl dark:border-white/15 dark:bg-[#24111C]">
        {/* Modal Action Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#141414]/20 bg-white px-4 py-3 sm:px-5 dark:border-white/10 dark:bg-[#190C14]">
          <div className="flex items-center gap-2.5">
            <ClipboardCheck className="h-5 w-5 text-[#103945] dark:text-[#E9AA35]" />
            <div>
              <h2 className="font-serif-display text-base font-bold text-[#141414] dark:text-[#FFF0F6]">
                Pre-Submission Cross-Check
              </h2>
              {student && (
                <p className="text-xs text-[#2E1320] dark:text-[#E3AFC6]">
                  {checkedCount}/{rowsWithState.length} verified
                  {flaggedCount > 0
                    ? ` · ${flaggedCount} need${flaggedCount === 1 ? 's' : ''} attention`
                    : ' · All fields ready to submit'}
                  {' · '}Click any row to toggle ☑ / ☒
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {student && student.applications.length > 1 && (
              <select
                value={selectedApp?.id ?? ''}
                onChange={(e) => setSelectedAppId(Number(e.target.value))}
                aria-label="Select university application"
                className="max-w-[200px] rounded-lg border border-[#141414]/30 bg-white px-2.5 py-1.5 text-xs font-semibold text-[#141414] dark:border-white/15 dark:bg-[#2A1421] dark:text-[#FFF0F6]"
              >
                {student.applications.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.universityName}
                  </option>
                ))}
              </select>
            )}

            {student && (
              <>
                <button
                  type="button"
                  onClick={handleMarkAllChecked}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#141414]/30 bg-white px-2.5 py-1.5 text-xs font-semibold text-[#141414] transition hover:bg-slate-50 dark:border-white/15 dark:bg-[#2A1421] dark:text-[#FFF0F6] dark:hover:bg-white/10"
                >
                  <CheckSquare className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>Check All</span>
                </button>
                <button
                  type="button"
                  onClick={handleResetAuto}
                  title="Re-run automatic validation checks"
                  className="inline-flex items-center gap-1 rounded-lg border border-[#141414]/30 bg-white px-2.5 py-1.5 text-xs font-semibold text-[#2E1320] transition hover:text-[#141414] dark:border-white/15 dark:bg-[#2A1421] dark:text-[#E3AFC6] dark:hover:text-white"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Auto</span>
                </button>
                <button
                  type="button"
                  disabled={exporting !== null}
                  onClick={() => void handleExport('jpg')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#E9AA35] px-3 py-1.5 text-xs font-bold text-[#141414] shadow-xs transition hover:bg-[#d99923] disabled:opacity-60"
                >
                  {exporting === 'jpg' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <FileImage className="h-3.5 w-3.5" />
                  )}
                  <span>Download JPG</span>
                </button>
                <button
                  type="button"
                  disabled={exporting !== null}
                  onClick={() => void handleExport('pdf')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#141414] bg-white px-3 py-1.5 text-xs font-bold text-[#141414] shadow-xs transition hover:bg-[#FEF9D7] disabled:opacity-60 dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414]"
                >
                  {exporting === 'pdf' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <FileText className="h-3.5 w-3.5" />
                  )}
                  <span>Download PDF</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close cross-check"
              className="rounded-lg p-1.5 text-[#2E1320] transition hover:bg-black/5 hover:text-[#141414] dark:text-[#E3AFC6] dark:hover:bg-white/10 dark:hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Sheet Body */}
        <div className="overflow-y-auto bg-slate-100 p-4 sm:p-6 dark:bg-[#190C14]">
          {loading ? (
            <div className="flex h-72 flex-col items-center justify-center gap-2 rounded-xl border-2 border-[#141414] shadow-[3px_3px_0_#141414] bg-white dark:border-white/10 dark:bg-[#2A1421]">
              <Loader2 className="h-7 w-7 animate-spin text-[#103945] dark:text-[#E9AA35]" />
              <p className="text-sm font-medium text-[#2E1320] dark:text-[#E3AFC6]">
                Preparing student Cross-Check sheet...
              </p>
            </div>
          ) : error ? (
            <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-center text-sm font-medium text-red-700 dark:border-red-500/30 dark:bg-red-950/30 dark:text-red-300">
              {error}
            </div>
          ) : student ? (
            <div className="mx-auto overflow-hidden rounded-lg border-2 border-[#141414] bg-white shadow-lg">
              {/* Dark Teal Header matching reference design */}
              <div className="flex flex-wrap items-center justify-between gap-4 border-b-4 border-[#E9AA35] bg-[#103945] px-6 py-5 text-white">
                <div>
                  <h3 className="text-3xl font-bold tracking-tight text-white">
                    Cross-check
                  </h3>
                  <p className="mt-1 text-[11px] font-semibold tracking-widest text-white/70 uppercase">
                    Pre-Submission Verification Sheet
                  </p>
                </div>

                <div className="flex items-center gap-4">
                  <div className="space-y-1 border-b border-white/25 pb-2 text-xs sm:min-w-[290px]">
                    <div className="flex items-baseline gap-3">
                      <span className="w-20 shrink-0 text-[10px] font-semibold tracking-wider text-white/70 uppercase">
                        Passport
                      </span>
                      <span className="font-mono-tabular text-sm font-bold tracking-wide text-white">
                        {cleanUpper(student.passportNumber) || '—'}
                      </span>
                    </div>
                    <div className="flex items-baseline gap-3">
                      <span className="w-20 shrink-0 text-[10px] font-semibold tracking-wider text-white/70 uppercase">
                        Name
                      </span>
                      <span className="text-sm font-bold tracking-wide text-white">
                        {cleanUpper(student.fullName) || '—'}
                      </span>
                    </div>
                    <div className="flex items-baseline gap-3">
                      <span className="w-20 shrink-0 text-[10px] font-semibold tracking-wider text-white/70 uppercase">
                        University
                      </span>
                      <span className="text-sm font-bold tracking-wide text-white">
                        {cleanUpper(selectedApp?.universityName) || 'UNASSIGNED'}
                      </span>
                    </div>
                    {selectedApp?.majorName && (
                      <div className="flex items-baseline gap-3">
                        <span className="w-20 shrink-0 text-[10px] font-semibold tracking-wider text-white/70 uppercase">
                          Major
                        </span>
                        <span className="text-xs font-semibold tracking-wide text-[#F5EE9D]">
                          {cleanUpper(selectedApp.majorName)}
                        </span>
                      </div>
                    )}
                  </div>

                  {photoDataUrl && (
                    <img
                      src={photoDataUrl}
                      alt={student.fullName}
                      className="h-20 w-16 shrink-0 rounded-md border-2 border-[#E9AA35]/80 object-cover shadow-xs"
                    />
                  )}
                </div>
              </div>

              {/* Gold Label + Crisp White Value Table */}
              <div className="divide-y divide-[#103945]/10">
                {rowsWithState.map((row) => {
                  const isFlagged = row.state === 'flagged';
                  return (
                    <button
                      key={row.key}
                      type="button"
                      onClick={() => toggleRowState(row)}
                      className={`grid w-full grid-cols-1 text-left transition sm:grid-cols-12 ${
                        isFlagged
                          ? 'bg-red-50/70 hover:bg-red-50'
                          : 'bg-white hover:bg-slate-50/80'
                      }`}
                    >
                      <div className="flex items-center justify-center bg-[#EAA733] px-4 py-3 text-center text-xs font-bold tracking-wide text-white sm:col-span-4">
                        {row.label}
                      </div>
                      <div className="flex items-center justify-between gap-3 px-5 py-3 sm:col-span-8">
                        <div className="min-w-0">
                          <p
                            className={`text-sm font-semibold break-words ${
                              isFlagged ? 'text-red-800' : 'text-slate-900'
                            }`}
                          >
                            {row.value}
                          </p>
                          {isFlagged && row.flagReason && (
                            <p className="mt-0.5 text-[11px] font-medium text-red-600">
                              {row.flagReason}
                            </p>
                          )}
                        </div>
                        <span
                          className="shrink-0"
                          title={
                            isFlagged
                              ? 'Flagged — click to mark checked'
                              : 'Verified — click to flag'
                          }
                        >
                          {isFlagged ? (
                            <SquareX className="h-5 w-5 text-red-600" />
                          ) : (
                            <CheckSquare className="h-5 w-5 text-[#103945]" />
                          )}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Subtle Export Reminder Footer */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-5 py-2.5 text-xs text-slate-600">
                <span>
                  Verified {checkedCount} of {rowsWithState.length} fields
                </span>
                <span className="inline-flex items-center gap-1.5 font-medium text-slate-500">
                  <Download className="h-3.5 w-3.5" />
                  Export as crisp JPG or PDF anytime
                </span>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
