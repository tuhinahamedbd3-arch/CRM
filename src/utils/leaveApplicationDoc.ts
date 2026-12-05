import {
  AlignmentType,
  BorderStyle,
  Document,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { StudentPortfolioDetail } from '../types/crm';

export type LeaveTypeOption =
  | 'Sick Leave'
  | 'Personal Leave'
  | 'Emergency Leave'
  | 'Academic / Visa Leave'
  | 'Annual Leave';

export const LEAVE_TYPE_OPTIONS: LeaveTypeOption[] = [
  'Sick Leave',
  'Personal Leave',
  'Emergency Leave',
  'Academic / Visa Leave',
  'Annual Leave',
];

export interface LeaveApplicationData {
  fullName: string;
  passportNumber: string;
  nationality: string;
  targetUniversity: string;
  targetMajor: string;
  phone: string;
  email: string;
  recipientTitle: string;
  leaveType: LeaveTypeOption;
  startDate: string;
  endDate: string;
  totalDays: string;
  reason: string;
  emergencyContact: string;
  applicationDate: string;
}

export interface LeaveFieldDescriptor {
  key: keyof LeaveApplicationData;
  label: string;
  group: 'Applicant' | 'Leave Details';
}

export const LEAVE_FIELD_DEFS: LeaveFieldDescriptor[] = [
  { key: 'fullName', label: 'Applicant Full Name', group: 'Applicant' },
  { key: 'passportNumber', label: 'Passport / Student ID', group: 'Applicant' },
  { key: 'nationality', label: 'Nationality', group: 'Applicant' },
  { key: 'targetUniversity', label: 'University / Institution', group: 'Applicant' },
  { key: 'targetMajor', label: 'Major / Department', group: 'Applicant' },
  { key: 'phone', label: 'Phone Number', group: 'Applicant' },
  { key: 'email', label: 'Email Address', group: 'Applicant' },
  { key: 'emergencyContact', label: 'Emergency Contact / Guardian', group: 'Applicant' },
  { key: 'recipientTitle', label: 'Addressed To (Recipient)', group: 'Leave Details' },
  { key: 'leaveType', label: 'Leave Type Checkbox', group: 'Leave Details' },
  { key: 'startDate', label: 'Leave Start Date', group: 'Leave Details' },
  { key: 'endDate', label: 'Leave End Date', group: 'Leave Details' },
  { key: 'totalDays', label: 'Total Leave Days', group: 'Leave Details' },
  { key: 'reason', label: 'Reason for Leave', group: 'Leave Details' },
  { key: 'applicationDate', label: 'Application Date', group: 'Leave Details' },
];

export function getTodayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function createInitialLeaveData(): LeaveApplicationData {
  return {
    fullName: '',
    passportNumber: '',
    nationality: '',
    targetUniversity: '',
    targetMajor: '',
    phone: '',
    email: '',
    recipientTitle: 'The Dean / International Students Office',
    leaveType: 'Personal Leave',
    startDate: '',
    endDate: '',
    totalDays: '',
    reason: '',
    emergencyContact: '',
    applicationDate: getTodayIsoDate(),
  };
}

export function calculateInclusiveLeaveDays(startDate: string, endDate: string): string {
  const s = startDate.trim();
  const e = endDate.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || !/^\d{4}-\d{2}-\d{2}$/.test(e)) {
    return '';
  }
  const sd = new Date(`${s}T00:00:00Z`);
  const ed = new Date(`${e}T00:00:00Z`);
  if (Number.isNaN(sd.getTime()) || Number.isNaN(ed.getTime()) || ed < sd) {
    return '';
  }
  const diffDays = Math.round((ed.getTime() - sd.getTime()) / (1000 * 60 * 60 * 24)) + 1;
  return `${diffDays} ${diffDays === 1 ? 'Day' : 'Days'}`;
}

export function mapStudentToLeaveData(
  student: StudentPortfolioDetail,
  prev: LeaveApplicationData
): LeaveApplicationData {
  const primaryApp = student.applications?.[0];
  const father = student.familyMembers?.[0];
  const fatherName = (father?.name || student.fatherName || '').trim();
  const guardianRelation = (father?.relation || 'Guardian').trim();
  const fallbackName =
    [student.surname, student.givenName].filter(Boolean).join(' ').trim() ||
    student.fullName ||
    '';

  const emergencyContact = fatherName
    ? `${fatherName} (${guardianRelation})${student.phone ? ` — ${student.phone}` : ''}`
    : prev.emergencyContact;

  return {
    ...prev,
    fullName: (student.fullName || fallbackName).trim() || prev.fullName,
    passportNumber: (student.passportNumber || '').trim() || prev.passportNumber,
    nationality: (student.nationality || '').trim() || prev.nationality,
    targetUniversity:
      (primaryApp?.universityName || student.institutionName || '').trim() ||
      prev.targetUniversity,
    targetMajor:
      (primaryApp?.majorName || student.subjectMajor || '').trim() || prev.targetMajor,
    phone: (student.phone || '').trim() || prev.phone,
    email: (student.email || '').trim() || prev.email,
    emergencyContact: emergencyContact || prev.emergencyContact,
    applicationDate: prev.applicationDate || getTodayIsoDate(),
  };
}

function normalizeDateCandidate(raw: string): string {
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const slashYmd = trimmed.match(/^(\d{4})[/.](\d{1,2})[/.](\d{1,2})$/);
  if (slashYmd) {
    return `${slashYmd[1]}-${slashYmd[2].padStart(2, '0')}-${slashYmd[3].padStart(2, '0')}`;
  }
  const dmy = trimmed.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    const y = parsed.getFullYear();
    const m = String(parsed.getMonth() + 1).padStart(2, '0');
    const d = String(parsed.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return trimmed;
}

export function detectLeaveTypeFromText(text: string): LeaveTypeOption | null {
  const s = text.toLowerCase();
  if (/\b(sick|medical|ill|illness|fever|hospital|doctor|clinic|health|surgery)\b/.test(s)) {
    return 'Sick Leave';
  }
  if (/\b(emergency|urgent|accident|bereavement|critical)\b/.test(s)) {
    return 'Emergency Leave';
  }
  if (/\b(visa|embassy|passport|immigration|academic|conference|exam|research)\b/.test(s)) {
    return 'Academic / Visa Leave';
  }
  if (/\b(annual|vacation|holiday)\b/.test(s)) {
    return 'Annual Leave';
  }
  if (/\b(personal|family|home|wedding|ceremony|travel)\b/.test(s)) {
    return 'Personal Leave';
  }
  return null;
}

export function parseRawTextIntoLeaveData(
  rawText: string,
  current: LeaveApplicationData,
  aiFields?: Record<string, string>
): { nextData: LeaveApplicationData; matchedKeys: Array<keyof LeaveApplicationData> } {
  const next: LeaveApplicationData = { ...current };
  const matched = new Set<keyof LeaveApplicationData>();
  const cleaned = rawText.trim();

  const applyIfValid = (key: keyof LeaveApplicationData, val?: string) => {
    if (!val || !val.trim()) return;
    next[key] = val.trim() as never;
    matched.add(key);
  };

  // Merge AI extracted fields first if provided
  if (aiFields) {
    applyIfValid('fullName', aiFields.fullName);
    applyIfValid('passportNumber', aiFields.passportNumber);
    applyIfValid('nationality', aiFields.nationality);
    applyIfValid('targetUniversity', aiFields.targetUniversity);
    applyIfValid('targetMajor', aiFields.targetMajor);
    applyIfValid('phone', aiFields.phone);
    applyIfValid('email', aiFields.email);
    if (aiFields.fatherName) {
      const emer = `${aiFields.fatherName}${aiFields.fatherPhone ? ` — ${aiFields.fatherPhone}` : ''}`;
      applyIfValid('emergencyContact', emer);
    }
  }

  if (cleaned) {
    const emailMatch = cleaned.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
    if (emailMatch && !next.email) applyIfValid('email', emailMatch[0]);

    const phoneMatch = cleaned.match(/(?:\+?\d[\d\s-]{7,16}\d)/);
    if (phoneMatch && !next.phone) applyIfValid('phone', phoneMatch[0].replace(/\s+/g, ''));

    // Date range detection (e.g., 2026-12-01 to 2026-12-05 or from ... to ...)
    const rangeMatch = cleaned.match(
      /(?:from\s+)?(\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{4})\s*(?:to|until|-|–|~)\s*(\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{4})/i
    );
    if (rangeMatch) {
      applyIfValid('startDate', normalizeDateCandidate(rangeMatch[1]));
      applyIfValid('endDate', normalizeDateCandidate(rangeMatch[2]));
    }

    const lines = cleaned
      .split(/\r?\n|;/)
      .map((l) => l.trim())
      .filter(Boolean);

    for (const line of lines) {
      const kv = line.match(/^([^:：=]{2,42})\s*[:：=]\s*(.+)$/);
      if (!kv) continue;
      const k = kv[1].trim().toLowerCase();
      const v = kv[2].trim();
      if (!v) continue;

      if (/^(full\s*)?name|student\s*name|applicant/.test(k)) applyIfValid('fullName', v);
      else if (/passport|student\s*id|id\s*no/.test(k)) applyIfValid('passportNumber', v.toUpperCase());
      else if (/nationality/.test(k)) applyIfValid('nationality', v.toUpperCase());
      else if (/university|college|school|institution/.test(k)) applyIfValid('targetUniversity', v);
      else if (/major|department|program|subject/.test(k)) applyIfValid('targetMajor', v);
      else if (/phone|mobile|tel|whatsapp/.test(k)) applyIfValid('phone', v);
      else if (/email|e-mail/.test(k)) applyIfValid('email', v);
      else if (/emergency|guardian|father|parent/.test(k)) applyIfValid('emergencyContact', v);
      else if (/^(to|recipient|addressed\s*to|dean|sir|professor|manager)/.test(k)) {
        applyIfValid('recipientTitle', v);
      } else if (/start\s*date|leave\s*from|^from$/.test(k)) {
        applyIfValid('startDate', normalizeDateCandidate(v));
      } else if (/end\s*date|leave\s*to|return\s*date|^to\s*date$/.test(k)) {
        applyIfValid('endDate', normalizeDateCandidate(v));
      } else if (/total\s*days|duration|days/.test(k)) {
        applyIfValid('totalDays', v);
      } else if (/reason|purpose|cause|note|details/.test(k)) {
        applyIfValid('reason', v);
      } else if (/leave\s*type|type|category/.test(k)) {
        const dt = detectLeaveTypeFromText(v);
        if (dt) {
          next.leaveType = dt;
          matched.add('leaveType');
        }
      }
    }

    const detectedType = detectLeaveTypeFromText(cleaned);
    if (detectedType) {
      next.leaveType = detectedType;
      matched.add('leaveType');
    }

    // If no explicit "Reason:" label was given, use natural-language sentence(s) if reason is empty
    if (!next.reason.trim()) {
      const reasonLineMatch = cleaned.match(
        /(?:because|due\s+to|reason\s+is|need\s+leave\s+for|requesting\s+leave\s+for)\s+([^.\n]{8,220})/i
      );
      if (reasonLineMatch) {
        applyIfValid('reason', reasonLineMatch[1].trim());
      } else if (lines.length === 1 && !lines[0].includes(':')) {
        applyIfValid('reason', lines[0]);
      }
    }
  }

  const autoDays = calculateInclusiveLeaveDays(next.startDate, next.endDate);
  if (autoDays) {
    next.totalDays = autoDays;
    matched.add('totalDays');
  }

  if (!next.applicationDate) {
    next.applicationDate = getTodayIsoDate();
  }

  return { nextData: next, matchedKeys: Array.from(matched) };
}

export function computeLeaveCoverage(data: LeaveApplicationData): {
  totalCount: number;
  filledCount: number;
  filledFields: LeaveFieldDescriptor[];
  missingFields: LeaveFieldDescriptor[];
} {
  const filledFields: LeaveFieldDescriptor[] = [];
  const missingFields: LeaveFieldDescriptor[] = [];

  for (const field of LEAVE_FIELD_DEFS) {
    const val = String(data[field.key] ?? '').trim();
    if (val.length > 0) filledFields.push(field);
    else missingFields.push(field);
  }

  return {
    totalCount: LEAVE_FIELD_DEFS.length,
    filledCount: filledFields.length,
    filledFields,
    missingFields,
  };
}

function buildLeaveLetterParagraphs(data: LeaveApplicationData): {
  opening: string;
  body: string;
  closing: string;
} {
  const uni = data.targetUniversity.trim() || 'the University Administration';
  const name = data.fullName.trim() || '[Applicant Name]';
  const passport = data.passportNumber.trim() || '[Passport / Student ID]';
  const major = data.targetMajor.trim() ? ` (${data.targetMajor.trim()})` : '';
  const daysPart = data.totalDays.trim() ? ` (${data.totalDays.trim()})` : '';
  const periodPart =
    data.startDate.trim() && data.endDate.trim()
      ? `from ${data.startDate.trim()} to ${data.endDate.trim()}${daysPart}`
      : data.startDate.trim()
      ? `starting on ${data.startDate.trim()}${daysPart}`
      : `[Leave Dates]${daysPart}`;
  const reasonPart =
    data.reason.trim() || 'urgent personal / academic commitments that require my presence';

  return {
    opening: `I am writing to formally request ${data.leaveType} ${periodPart}. I am ${name}, holding Passport / ID No. ${passport}${major} at ${uni}.`,
    body: `The reason for this leave request is: ${reasonPart}. During my absence, I will ensure that all academic or administrative responsibilities are coordinated appropriately and I will resume full attendance immediately upon my return.`,
    closing: `I kindly request your approval for this leave application. Thank you for your time, understanding, and support.`,
  };
}

export async function generateLeaveApplicationDocx(data: LeaveApplicationData): Promise<Blob> {
  const letter = buildLeaveLetterParagraphs(data);
  const borderSpec = {
    style: BorderStyle.SINGLE,
    size: 6,
    color: 'CBD5E1',
  };
  const cellBorders = {
    top: borderSpec,
    bottom: borderSpec,
    left: borderSpec,
    right: borderSpec,
  };

  const makeRow = (label: string, value: string, label2?: string, value2?: string) => {
    const cells: TableCell[] = [
      new TableCell({
        width: { size: label2 ? 22 : 28, type: WidthType.PERCENTAGE },
        borders: cellBorders,
        shading: { type: ShadingType.CLEAR, fill: 'F8FAFC' },
        margins: { top: 90, bottom: 90, left: 130, right: 130 },
        children: [
          new Paragraph({
            children: [
              new TextRun({
                text: label,
                bold: true,
                font: 'Times New Roman',
                size: 20,
                color: '0B1F3A',
              }),
            ],
          }),
        ],
      }),
      new TableCell({
        width: { size: label2 ? 28 : 72, type: WidthType.PERCENTAGE },
        columnSpan: label2 ? 1 : 3,
        borders: cellBorders,
        margins: { top: 90, bottom: 90, left: 130, right: 130 },
        children: [
          new Paragraph({
            children: [
              new TextRun({
                text: value || '—',
                font: 'Times New Roman',
                size: 20,
                color: '1E293B',
              }),
            ],
          }),
        ],
      }),
    ];

    if (label2) {
      cells.push(
        new TableCell({
          width: { size: 22, type: WidthType.PERCENTAGE },
          borders: cellBorders,
          shading: { type: ShadingType.CLEAR, fill: 'F8FAFC' },
          margins: { top: 90, bottom: 90, left: 130, right: 130 },
          children: [
            new Paragraph({
              children: [
                new TextRun({
                  text: label2,
                  bold: true,
                  font: 'Times New Roman',
                  size: 20,
                  color: '0B1F3A',
                }),
              ],
            }),
          ],
        }),
        new TableCell({
          width: { size: 28, type: WidthType.PERCENTAGE },
          borders: cellBorders,
          margins: { top: 90, bottom: 90, left: 130, right: 130 },
          children: [
            new Paragraph({
              children: [
                new TextRun({
                  text: value2 || '—',
                  font: 'Times New Roman',
                  size: 20,
                  color: '1E293B',
                }),
              ],
            }),
          ],
        })
      );
    }

    return new TableRow({ children: cells });
  };

  const checkboxRuns: TextRun[] = LEAVE_TYPE_OPTIONS.flatMap((opt, idx) => {
    const checked = data.leaveType === opt;
    return [
      new TextRun({
        text: `${checked ? '☑' : '☐'} ${opt}${idx < LEAVE_TYPE_OPTIONS.length - 1 ? '    ' : ''}`,
        bold: checked,
        font: 'Segoe UI Symbol',
        size: 19,
        color: checked ? '0B1F3A' : '475569',
      }),
    ];
  });

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            size: { width: 11906, height: 16838 }, // A4
            margin: { top: 1080, right: 1080, bottom: 1080, left: 1080 },
          },
        },
        children: [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 80 },
            children: [
              new TextRun({
                text: 'LEAVE APPLICATION FORM',
                bold: true,
                font: 'Times New Roman',
                size: 32,
                color: '0B1F3A',
              }),
            ],
          }),
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 240 },
            border: {
              bottom: { style: BorderStyle.SINGLE, size: 12, color: 'C9A24B' },
            },
            children: [
              new TextRun({
                text: data.targetUniversity || 'Official Academic / Administrative Leave Request',
                font: 'Times New Roman',
                size: 22,
                color: '475569',
              }),
            ],
          }),
          new Paragraph({
            spacing: { after: 80 },
            children: [
              new TextRun({
                text: `Date: `,
                bold: true,
                font: 'Times New Roman',
                size: 22,
                color: '0B1F3A',
              }),
              new TextRun({
                text: data.applicationDate || getTodayIsoDate(),
                font: 'Times New Roman',
                size: 22,
              }),
            ],
          }),
          new Paragraph({
            spacing: { after: 200 },
            children: [
              new TextRun({
                text: `To: `,
                bold: true,
                font: 'Times New Roman',
                size: 22,
                color: '0B1F3A',
              }),
              new TextRun({
                text: `${data.recipientTitle || 'The Dean / International Students Office'}${
                  data.targetUniversity ? `, ${data.targetUniversity}` : ''
                }`,
                font: 'Times New Roman',
                size: 22,
              }),
            ],
          }),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              makeRow('Applicant Name', data.fullName, 'Passport / ID', data.passportNumber),
              makeRow('Nationality', data.nationality, 'Phone Number', data.phone),
              makeRow('University', data.targetUniversity, 'Major / Program', data.targetMajor),
              makeRow('Email Address', data.email, 'Total Duration', data.totalDays),
              makeRow('Leave From', data.startDate, 'Leave To', data.endDate),
              makeRow('Emergency Contact', data.emergencyContact),
              new TableRow({
                children: [
                  new TableCell({
                    width: { size: 28, type: WidthType.PERCENTAGE },
                    borders: cellBorders,
                    shading: { type: ShadingType.CLEAR, fill: 'F8FAFC' },
                    margins: { top: 100, bottom: 100, left: 130, right: 130 },
                    children: [
                      new Paragraph({
                        children: [
                          new TextRun({
                            text: 'Leave Type',
                            bold: true,
                            font: 'Times New Roman',
                            size: 20,
                            color: '0B1F3A',
                          }),
                        ],
                      }),
                    ],
                  }),
                  new TableCell({
                    width: { size: 72, type: WidthType.PERCENTAGE },
                    columnSpan: 3,
                    borders: cellBorders,
                    margins: { top: 100, bottom: 100, left: 130, right: 130 },
                    children: [new Paragraph({ children: checkboxRuns })],
                  }),
                ],
              }),
            ],
          }),
          new Paragraph({
            spacing: { before: 260, after: 140 },
            children: [
              new TextRun({
                text: `Subject: Application for ${data.leaveType}${
                  data.totalDays ? ` (${data.totalDays})` : ''
                }`,
                bold: true,
                underline: {},
                font: 'Times New Roman',
                size: 23,
                color: '0B1F3A',
              }),
            ],
          }),
          new Paragraph({
            spacing: { after: 140 },
            children: [
              new TextRun({
                text: 'Respected Sir / Madam,',
                font: 'Times New Roman',
                size: 22,
              }),
            ],
          }),
          new Paragraph({
            alignment: AlignmentType.JUSTIFIED,
            spacing: { after: 140, line: 320 },
            children: [
              new TextRun({
                text: letter.opening,
                font: 'Times New Roman',
                size: 22,
              }),
            ],
          }),
          new Paragraph({
            alignment: AlignmentType.JUSTIFIED,
            spacing: { after: 140, line: 320 },
            children: [
              new TextRun({
                text: letter.body,
                font: 'Times New Roman',
                size: 22,
              }),
            ],
          }),
          new Paragraph({
            alignment: AlignmentType.JUSTIFIED,
            spacing: { after: 320, line: 320 },
            children: [
              new TextRun({
                text: letter.closing,
                font: 'Times New Roman',
                size: 22,
              }),
            ],
          }),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              new TableRow({
                children: [
                  new TableCell({
                    width: { size: 50, type: WidthType.PERCENTAGE },
                    borders: {
                      top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
                      bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
                      left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
                      right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
                    },
                    children: [
                      new Paragraph({
                        spacing: { after: 280 },
                        children: [
                          new TextRun({
                            text: 'Yours sincerely,',
                            font: 'Times New Roman',
                            size: 22,
                          }),
                        ],
                      }),
                      new Paragraph({
                        children: [
                          new TextRun({
                            text: '______________________________',
                            font: 'Times New Roman',
                            size: 20,
                            color: '64748B',
                          }),
                        ],
                      }),
                      new Paragraph({
                        children: [
                          new TextRun({
                            text: data.fullName || 'Applicant Signature',
                            bold: true,
                            font: 'Times New Roman',
                            size: 21,
                            color: '0B1F3A',
                          }),
                        ],
                      }),
                      new Paragraph({
                        children: [
                          new TextRun({
                            text: data.passportNumber ? `Passport / ID: ${data.passportNumber}` : '',
                            font: 'Times New Roman',
                            size: 19,
                            color: '475569',
                          }),
                        ],
                      }),
                    ],
                  }),
                  new TableCell({
                    width: { size: 50, type: WidthType.PERCENTAGE },
                    borders: {
                      top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
                      bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
                      left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
                      right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
                    },
                    children: [
                      new Paragraph({
                        alignment: AlignmentType.RIGHT,
                        spacing: { after: 280 },
                        children: [
                          new TextRun({
                            text: 'Approved By (Signature & Stamp):',
                            font: 'Times New Roman',
                            size: 22,
                          }),
                        ],
                      }),
                      new Paragraph({
                        alignment: AlignmentType.RIGHT,
                        children: [
                          new TextRun({
                            text: '______________________________',
                            font: 'Times New Roman',
                            size: 20,
                            color: '64748B',
                          }),
                        ],
                      }),
                      new Paragraph({
                        alignment: AlignmentType.RIGHT,
                        children: [
                          new TextRun({
                            text: data.recipientTitle || 'Authorized Official',
                            bold: true,
                            font: 'Times New Roman',
                            size: 20,
                            color: '475569',
                          }),
                        ],
                      }),
                    ],
                  }),
                ],
              }),
            ],
          }),
        ],
      },
    ],
  });

  return Packer.toBlob(doc);
}

function sanitizeWinAnsi(text: string): string {
  return (text || '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function wrapLines(text: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  const words = sanitizeWinAnsi(text).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];
  const lines: string[] = [];
  let current = words[0];
  for (let i = 1; i < words.length; i++) {
    const candidate = `${current} ${words[i]}`;
    if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

function drawCheckbox(page: PDFPage, x: number, y: number, checked: boolean) {
  const size = 9;
  page.drawRectangle({
    x,
    y,
    width: size,
    height: size,
    borderWidth: 1,
    borderColor: rgb(0.04, 0.12, 0.23),
    color: checked ? rgb(0.98, 0.96, 0.9) : rgb(1, 1, 1),
  });
  if (checked) {
    page.drawLine({
      start: { x: x + 1.8, y: y + 4.3 },
      end: { x: x + 3.9, y: y + 2.0 },
      thickness: 1.4,
      color: rgb(0.04, 0.12, 0.23),
    });
    page.drawLine({
      start: { x: x + 3.9, y: y + 2.0 },
      end: { x: x + 7.4, y: y + 7.2 },
      thickness: 1.4,
      color: rgb(0.04, 0.12, 0.23),
    });
  }
}

export async function generateLeaveApplicationPdf(data: LeaveApplicationData): Promise<Blob> {
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([595.28, 841.89]); // A4
  const fontRegular = await pdfDoc.embedFont(StandardFonts.TimesRoman);
  const fontBold = await pdfDoc.embedFont(StandardFonts.TimesRomanBold);

  const marginX = 54;
  const pageWidth = 595.28;
  const contentWidth = pageWidth - marginX * 2;
  const navy = rgb(0.043, 0.122, 0.227);
  const gold = rgb(0.788, 0.635, 0.294);
  const slate = rgb(0.28, 0.34, 0.42);
  const borderGray = rgb(0.8, 0.84, 0.88);
  const labelFill = rgb(0.97, 0.98, 0.99);

  let y = 786;

  // Title
  const title = 'LEAVE APPLICATION FORM';
  const titleW = fontBold.widthOfTextAtSize(title, 17);
  page.drawText(title, {
    x: (pageWidth - titleW) / 2,
    y,
    size: 17,
    font: fontBold,
    color: navy,
  });
  y -= 18;

  const subTitle = sanitizeWinAnsi(
    data.targetUniversity || 'Official Academic / Administrative Leave Request'
  );
  const subW = fontRegular.widthOfTextAtSize(subTitle, 10.5);
  page.drawText(subTitle, {
    x: (pageWidth - subW) / 2,
    y,
    size: 10.5,
    font: fontRegular,
    color: slate,
  });
  y -= 10;

  page.drawLine({
    start: { x: marginX, y },
    end: { x: pageWidth - marginX, y },
    thickness: 1.5,
    color: gold,
  });
  y -= 24;

  // Date & To
  page.drawText('Date:', { x: marginX, y, size: 11, font: fontBold, color: navy });
  page.drawText(sanitizeWinAnsi(data.applicationDate || getTodayIsoDate()), {
    x: marginX + 34,
    y,
    size: 11,
    font: fontRegular,
    color: navy,
  });
  y -= 18;

  page.drawText('To:', { x: marginX, y, size: 11, font: fontBold, color: navy });
  const toText = sanitizeWinAnsi(
    `${data.recipientTitle || 'The Dean / International Students Office'}${
      data.targetUniversity ? `, ${data.targetUniversity}` : ''
    }`
  );
  const toLines = wrapLines(toText, fontRegular, 11, contentWidth - 26);
  for (const line of toLines) {
    page.drawText(line, { x: marginX + 24, y, size: 11, font: fontRegular, color: navy });
    y -= 15;
  }
  y -= 8;

  // Summary Table
  const rowH = 22;
  const colWidths = [96, 148, 96, contentWidth - 340];
  const rows: Array<[string, string, string, string]> = [
    ['Applicant Name', data.fullName || '—', 'Passport / ID', data.passportNumber || '—'],
    ['Nationality', data.nationality || '—', 'Phone Number', data.phone || '—'],
    ['University', data.targetUniversity || '—', 'Major / Program', data.targetMajor || '—'],
    ['Email Address', data.email || '—', 'Total Duration', data.totalDays || '—'],
    ['Leave From', data.startDate || '—', 'Leave To', data.endDate || '—'],
  ];

  for (const [l1, v1, l2, v2] of rows) {
    let x = marginX;
    const vals = [l1, v1, l2, v2];
    vals.forEach((val, idx) => {
      const w = colWidths[idx];
      const isLabel = idx === 0 || idx === 2;
      page.drawRectangle({
        x,
        y: y - rowH,
        width: w,
        height: rowH,
        borderWidth: 0.75,
        borderColor: borderGray,
        color: isLabel ? labelFill : rgb(1, 1, 1),
      });
      const txt = sanitizeWinAnsi(val);
      const font = isLabel ? fontBold : fontRegular;
      const truncated =
        font.widthOfTextAtSize(txt, 9.5) > w - 10 ? `${txt.slice(0, 24)}...` : txt;
      page.drawText(truncated, {
        x: x + 6,
        y: y - 14.5,
        size: 9.5,
        font,
        color: isLabel ? navy : slate,
      });
      x += w;
    });
    y -= rowH;
  }

  // Full-width Emergency Contact row
  page.drawRectangle({
    x: marginX,
    y: y - rowH,
    width: colWidths[0],
    height: rowH,
    borderWidth: 0.75,
    borderColor: borderGray,
    color: labelFill,
  });
  page.drawText('Emergency Contact', {
    x: marginX + 6,
    y: y - 14.5,
    size: 9.5,
    font: fontBold,
    color: navy,
  });
  page.drawRectangle({
    x: marginX + colWidths[0],
    y: y - rowH,
    width: contentWidth - colWidths[0],
    height: rowH,
    borderWidth: 0.75,
    borderColor: borderGray,
    color: rgb(1, 1, 1),
  });
  page.drawText(sanitizeWinAnsi(data.emergencyContact || '—'), {
    x: marginX + colWidths[0] + 6,
    y: y - 14.5,
    size: 9.5,
    font: fontRegular,
    color: slate,
  });
  y -= rowH;

  // Leave Type Checkbox Row
  const cbRowH = 34;
  page.drawRectangle({
    x: marginX,
    y: y - cbRowH,
    width: colWidths[0],
    height: cbRowH,
    borderWidth: 0.75,
    borderColor: borderGray,
    color: labelFill,
  });
  page.drawText('Leave Type', {
    x: marginX + 6,
    y: y - 20,
    size: 9.5,
    font: fontBold,
    color: navy,
  });
  page.drawRectangle({
    x: marginX + colWidths[0],
    y: y - cbRowH,
    width: contentWidth - colWidths[0],
    height: cbRowH,
    borderWidth: 0.75,
    borderColor: borderGray,
    color: rgb(1, 1, 1),
  });

  let cbX = marginX + colWidths[0] + 8;
  let cbY = y - 14;
  LEAVE_TYPE_OPTIONS.forEach((opt, idx) => {
    if (idx === 3) {
      cbX = marginX + colWidths[0] + 8;
      cbY = y - 28;
    }
    const checked = data.leaveType === opt;
    drawCheckbox(page, cbX, cbY - 1, checked);
    page.drawText(opt, {
      x: cbX + 13,
      y: cbY + 0.5,
      size: 9,
      font: checked ? fontBold : fontRegular,
      color: checked ? navy : slate,
    });
    cbX += idx === 3 ? 130 : 112;
  });
  y -= cbRowH + 24;

  // Subject
  const subj = sanitizeWinAnsi(
    `Subject: Application for ${data.leaveType}${data.totalDays ? ` (${data.totalDays})` : ''}`
  );
  page.drawText(subj, { x: marginX, y, size: 11.5, font: fontBold, color: navy });
  y -= 22;

  // Letter Paragraphs
  const letter = buildLeaveLetterParagraphs(data);
  page.drawText('Respected Sir / Madam,', {
    x: marginX,
    y,
    size: 11,
    font: fontRegular,
    color: navy,
  });
  y -= 20;

  for (const para of [letter.opening, letter.body, letter.closing]) {
    const lines = wrapLines(para, fontRegular, 11, contentWidth);
    for (const ln of lines) {
      page.drawText(ln, { x: marginX, y, size: 11, font: fontRegular, color: navy });
      y -= 16;
    }
    y -= 10;
  }

  y -= 26;
  page.drawText('Yours sincerely,', { x: marginX, y, size: 11, font: fontRegular, color: navy });
  const rightLabel = 'Approved By (Signature & Stamp):';
  page.drawText(rightLabel, {
    x: pageWidth - marginX - fontRegular.widthOfTextAtSize(rightLabel, 11),
    y,
    size: 11,
    font: fontRegular,
    color: navy,
  });

  y -= 38;
  page.drawLine({
    start: { x: marginX, y },
    end: { x: marginX + 170, y },
    thickness: 0.8,
    color: slate,
  });
  page.drawLine({
    start: { x: pageWidth - marginX - 170, y },
    end: { x: pageWidth - marginX, y },
    thickness: 0.8,
    color: slate,
  });

  y -= 14;
  page.drawText(sanitizeWinAnsi(data.fullName || 'Applicant Signature'), {
    x: marginX,
    y,
    size: 10.5,
    font: fontBold,
    color: navy,
  });
  const approverLbl = sanitizeWinAnsi(data.recipientTitle || 'Authorized Official');
  page.drawText(
    approverLbl.length > 34 ? `${approverLbl.slice(0, 31)}...` : approverLbl,
    {
      x: pageWidth - marginX - 170,
      y,
      size: 10,
      font: fontBold,
      color: slate,
    }
  );

  if (data.passportNumber.trim()) {
    y -= 14;
    page.drawText(sanitizeWinAnsi(`Passport / ID: ${data.passportNumber}`), {
      x: marginX,
      y,
      size: 9.5,
      font: fontRegular,
      color: slate,
    });
  }

  const pdfBytes = await pdfDoc.save();
  return new Blob([new Uint8Array(pdfBytes)], { type: 'application/pdf' });
}
