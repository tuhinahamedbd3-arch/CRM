import type {
  PastedWorkReport,
  PortfolioTimeframe,
  PortfolioWorkPayload,
} from '../types/crm.ts';

export const PORTFOLIO_REPORTS_SETTINGS_KEY = 'portfolio_pasted_reports_v1';

export interface PastedReportsStore {
  reports: PastedWorkReport[];
}

export function createEmptyPastedReportsStore(): PastedReportsStore {
  return { reports: [] };
}

export function sanitizePastedReportsStore(raw: unknown): PastedReportsStore {
  if (!raw || typeof raw !== 'object') return createEmptyPastedReportsStore();
  const obj = raw as Partial<PastedReportsStore>;
  if (!Array.isArray(obj.reports)) return createEmptyPastedReportsStore();
  const reports: PastedWorkReport[] = obj.reports
    .filter((r) => r && typeof r === 'object' && typeof r.rawText === 'string')
    .map((r) => {
      const onlineApply = Math.max(0, Math.floor(Number(r.onlineApply) || 0));
      const submitted = Math.max(0, Math.floor(Number(r.submitted) || 0));
      const offlineForm = Math.max(0, Math.floor(Number(r.offlineForm) || 0));
      const resubmitted = Math.max(0, Math.floor(Number(r.resubmitted) || 0));
      const explicitTotal = Math.max(0, Math.floor(Number(r.totalFile) || 0));
      const summed = onlineApply + submitted + offlineForm + resubmitted;
      return {
        id: String(r.id || `rep-${Date.now()}`),
        date: /^\d{4}-\d{2}-\d{2}$/.test(String(r.date || ''))
          ? String(r.date)
          : new Date().toISOString().slice(0, 10),
        rawText: String(r.rawText),
        onlineApply,
        submitted,
        offlineForm,
        resubmitted,
        totalFile: Math.max(explicitTotal, summed),
        createdByEmail: r.createdByEmail ? String(r.createdByEmail) : undefined,
        createdAt: String(r.createdAt || new Date().toISOString()),
        updatedAt: String(r.updatedAt || r.createdAt || new Date().toISOString()),
      };
    });
  return { reports };
}

const MONTH_MAP: Record<string, string> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

export function extractDateFromReportText(rawText: string): string | null {
  const lines = rawText.split(/\r?\n/).slice(0, 8);
  for (const line of lines) {
    // 2026-12-15 or 2026/12/15
    const isoMatch = line.match(/\b(20\d{2})[-/](\d{1,2})[-/](\d{1,2})\b/);
    if (isoMatch) {
      return `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
    }
    // 2026-Dec-15 or 2026 Dec 15
    const yMonDay = line.match(
      /\b(20\d{2})[-\s./]+([A-Za-z]{3,9})[-\s./]+(\d{1,2})\b/
    );
    if (yMonDay) {
      const m = MONTH_MAP[yMonDay[2].toLowerCase()];
      if (m) return `${yMonDay[1]}-${m}-${yMonDay[3].padStart(2, '0')}`;
    }
    // 15-Dec-2026 or 15 Dec 2026
    const dMonYear = line.match(
      /\b(\d{1,2})[-\s./]+([A-Za-z]{3,9})[-\s./]+(20\d{2})\b/
    );
    if (dMonYear) {
      const m = MONTH_MAP[dMonYear[2].toLowerCase()];
      if (m) return `${dMonYear[3]}-${m}-${dMonYear[1].padStart(2, '0')}`;
    }
  }
  return null;
}

export function parsePastedWorkReport(rawText: string): {
  detectedDate: string | null;
  onlineApply: number;
  submitted: number;
  offlineForm: number;
  resubmitted: number;
  totalFile: number;
} {
  let onlineApply = 0;
  let submitted = 0;
  let offlineForm = 0;
  let resubmitted = 0;
  let explicitTotal = 0;

  const lines = String(rawText || '').split(/\r?\n/);

  for (const originalLine of lines) {
    // Strip leading bullets/list indexes like "1.", "2)", "-", "•"
    const cleaned = originalLine
      .trim()
      .replace(/^\s*(?:\d+\s*[.)]|[-*•])\s*/, '')
      .trim();
    if (!cleaned) continue;

    // Ignore time lines like "8:40 am - 4:15 pm" or date headers
    if (/\b\d{1,2}:\d{2}\s*(?:am|pm)\b/i.test(cleaned)) continue;

    // Extract number after separator or at end of line (e.g. "Online Apply - 01", "Submitted: 3", "Offline Form (2)")
    const numMatch =
      cleaned.match(/(?:[-:=–—]|is|total)\s*(\d+)\b/i) ||
      cleaned.match(/\((\d+)\)\s*$/) ||
      cleaned.match(/\b(\d+)\s*(?:files?|students?|pcs?|forms?)?\s*$/i);
    if (!numMatch) continue;

    const count = Math.max(0, parseInt(numMatch[1], 10) || 0);
    const labelPart = cleaned
      .slice(0, numMatch.index ?? cleaned.length)
      .toLowerCase()
      .trim();

    if (!labelPart) continue;
    // Skip follow-up lines so "Follow up applied files - 2" doesn't inflate Online Apply
    if (/follow\s*-?\s*up/.test(labelPart)) continue;

    if (/\bresubmit(?:ted)?\b|\bre-submit(?:ted)?\b|\bre\s*-?\s*apply\b/.test(labelPart)) {
      resubmitted += count;
    } else if (/\bsubmit(?:ted)?\b/.test(labelPart)) {
      submitted += count;
    } else if (/\boffline(?:\s+form)?\b/.test(labelPart)) {
      offlineForm += count;
    } else if (/\bonline(?:\s+apply)?\b|\bapply\b|\bapplied\b/.test(labelPart)) {
      onlineApply += count;
    } else if (/\btotal(?:\s+files?)?\b/.test(labelPart)) {
      explicitTotal += count;
    }
  }

  const summed = onlineApply + submitted + offlineForm + resubmitted;
  return {
    detectedDate: extractDateFromReportText(rawText),
    onlineApply,
    submitted,
    offlineForm,
    resubmitted,
    totalFile: Math.max(explicitTotal, summed),
  };
}

export function computePeriodBounds(
  period: PortfolioTimeframe,
  selectedDate: string
): { rangeStart: string; rangeEnd: string; rangeLabel: string } {
  const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(selectedDate)
    ? selectedDate
    : new Date().toISOString().slice(0, 10);
  const [yStr, mStr, dStr] = safeDate.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);

  if (period === 'daily') {
    const dt = new Date(Date.UTC(y, m - 1, d));
    return {
      rangeStart: safeDate,
      rangeEnd: safeDate,
      rangeLabel: dt.toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'short',
        day: '2-digit',
        timeZone: 'UTC',
      }),
    };
  }

  if (period === 'weekly') {
    const dt = new Date(Date.UTC(y, m - 1, d));
    const dayOfWeek = dt.getUTCDay();
    const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const start = new Date(dt.getTime() + diffToMonday * 86400000);
    const end = new Date(start.getTime() + 6 * 86400000);
    const nice = (x: Date) =>
      x.toLocaleDateString('en-US', { month: 'short', day: '2-digit', timeZone: 'UTC' });
    return {
      rangeStart: start.toISOString().slice(0, 10),
      rangeEnd: end.toISOString().slice(0, 10),
      rangeLabel: `${nice(start)} – ${nice(end)}, ${end.getUTCFullYear()}`,
    };
  }

  if (period === 'monthly') {
    const start = new Date(Date.UTC(y, m - 1, 1));
    const end = new Date(Date.UTC(y, m, 0));
    return {
      rangeStart: start.toISOString().slice(0, 10),
      rangeEnd: end.toISOString().slice(0, 10),
      rangeLabel: start.toLocaleDateString('en-US', {
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
      }),
    };
  }

  return {
    rangeStart: `${yStr}-01-01`,
    rangeEnd: `${yStr}-12-31`,
    rangeLabel: `Year ${yStr}`,
  };
}

export function buildPortfolioWorkPayload(params: {
  period: PortfolioTimeframe;
  selectedDate: string;
  store: PastedReportsStore;
}): PortfolioWorkPayload {
  const { period, selectedDate, store } = params;
  const { rangeStart, rangeEnd, rangeLabel } = computePeriodBounds(period, selectedDate);

  const matchingReports = store.reports
    .filter((r) => r.date >= rangeStart && r.date <= rangeEnd)
    .sort((a, b) => {
      if (a.date !== b.date) return b.date.localeCompare(a.date);
      return b.createdAt.localeCompare(a.createdAt);
    });

  let onlineApply = 0;
  let submitted = 0;
  let offlineForm = 0;
  let resubmitted = 0;
  let totalFile = 0;

  for (const r of matchingReports) {
    onlineApply += r.onlineApply;
    submitted += r.submitted;
    offlineForm += r.offlineForm;
    resubmitted += r.resubmitted;
    totalFile += Math.max(r.totalFile, r.onlineApply + r.submitted + r.offlineForm + r.resubmitted);
  }

  return {
    period,
    selectedDate,
    rangeStart,
    rangeEnd,
    rangeLabel,
    counts: {
      onlineApply,
      submitted,
      offlineForm,
      resubmitted,
      totalFile,
      reportCount: matchingReports.length,
    },
    reports: matchingReports,
  };
}
