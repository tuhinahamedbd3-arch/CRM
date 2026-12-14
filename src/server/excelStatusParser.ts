import dns from 'node:dns/promises';
import net from 'node:net';
import { Readable } from 'stream';
import ExcelJS from 'exceljs';
import type { DashboardExcelSummary, DashboardStatusCounts } from '../types/crm';

function extractRawCellText(cellVal: ExcelJS.CellValue): string {
  if (cellVal === null || cellVal === undefined) return '';
  if (typeof cellVal === 'string' || typeof cellVal === 'number' || typeof cellVal === 'boolean') {
    return String(cellVal).trim();
  }
  if (cellVal instanceof Date) {
    return cellVal.toISOString().slice(0, 10);
  }
  if (typeof cellVal === 'object') {
    const obj = cellVal as unknown as Record<string, unknown>;
    if (typeof obj.text === 'string') return obj.text.trim();
    if (Array.isArray(obj.richText)) {
      return obj.richText
        .map((part) => (part && typeof part === 'object' && 'text' in part ? String(part.text) : ''))
        .join('')
        .trim();
    }
    if ('result' in obj && obj.result !== undefined) {
      return extractRawCellText(obj.result as ExcelJS.CellValue);
    }
  }
  return String(cellVal).trim();
}

function extractCellText(cell: ExcelJS.Cell): string {
  const targetCell = cell.isMerged && cell.master ? cell.master : cell;
  return extractRawCellText(targetCell.value);
}

type StatusBucketKey = keyof DashboardStatusCounts | 'Other';

export function classifyExcelStatusValue(raw: string): StatusBucketKey {
  const s = raw.trim().toLowerCase().replace(/[\s_-]+/g, ' ');
  if (!s) return 'Draft';

  if (
    s.includes('jw') ||
    s.includes('jw202') ||
    s.includes('jw201') ||
    s.includes('admission+jw') ||
    s.includes('admission + jw') ||
    s.includes('admission & jw') ||
    s.includes('admission and jw')
  ) {
    return 'Admission+jw';
  }
  if (
    s.includes('admission letter') ||
    s.includes('final admission') ||
    s.includes('offer letter') ||
    s.includes('admission notice')
  ) {
    return 'Admission letter';
  }
  if (
    s.includes('pre admission') ||
    s.includes('preadmission') ||
    s.includes('pre offer') ||
    s.includes('conditional offer') ||
    s === 'offer'
  ) {
    return 'Pre admission';
  }
  if (
    s.includes('reject') ||
    s.includes('declin') ||
    s.includes('refus') ||
    s.includes('cancel') ||
    s === 'failed'
  ) {
    return 'Rejected';
  }
  if (
    s.includes('submit') ||
    s.includes('under review') ||
    s.includes('in review') ||
    s.includes('pending review')
  ) {
    return 'Submitted';
  }
  if (
    s === 'applied' ||
    s.includes('applied') ||
    s === 'apply done' ||
    s === 'done'
  ) {
    return 'Applied';
  }
  if (
    s === 'draft' ||
    s.includes('need to apply') ||
    s.includes('not applied') ||
    s === 'pending' ||
    s === 'new' ||
    s === 'unapplied'
  ) {
    return 'Draft';
  }
  return 'Other';
}

function isStatusHeaderName(header: string): number {
  const h = header.trim().toLowerCase();
  if (!h) return 0;
  if (h === 'status' || h === 'application status' || h === 'app status') return 100;
  if (h.includes('application') && h.includes('status')) return 95;
  if (h.includes('admission') && h.includes('status')) return 90;
  if (h.includes('status') || h.includes('状态') || h.includes('进度')) return 80;
  if (h === 'stage' || h === 'state' || h === 'result' || h === 'progress') return 60;
  if (h.includes('remark') || h.includes('outcome')) return 40;
  return 0;
}

export function summarizeSpreadsheetRows(
  bestRows: string[][],
  fileName: string,
  sheetName: string,
  sourceUrl?: string
): DashboardExcelSummary {
  if (bestRows.length === 0) {
    throw new Error('Spreadsheet is empty or contains no readable rows.');
  }

  // Locate header row (first row with >=2 non-empty cells or an explicit status header)
  let headerRowIdx = 0;
  for (let r = 0; r < Math.min(8, bestRows.length); r++) {
    const nonEmpty = bestRows[r].filter((v) => v.length > 0).length;
    const hasStatusCol = bestRows[r].some((v) => isStatusHeaderName(v) >= 60);
    if (hasStatusCol || nonEmpty >= 2) {
      headerRowIdx = r;
      if (hasStatusCol) break;
    }
  }

  const headerRow = bestRows[headerRowIdx] || [];
  let statusColIdx = -1;
  let bestColScore = 0;
  for (let c = 0; c < headerRow.length; c++) {
    const sc = isStatusHeaderName(headerRow[c]);
    if (sc > bestColScore) {
      bestColScore = sc;
      statusColIdx = c;
    }
  }

  const dataRows = bestRows.slice(headerRowIdx + 1);
  // If no explicit status header was found, pick column with the most recognized status keywords
  if (statusColIdx === -1 && dataRows.length > 0) {
    const colCount = Math.max(...bestRows.map((r) => r.length));
    let bestHits = 0;
    for (let c = 0; c < colCount; c++) {
      let hits = 0;
      for (const row of dataRows) {
        const val = row[c] || '';
        if (val && classifyExcelStatusValue(val) !== 'Other') {
          hits += 1;
        }
      }
      if (hits > bestHits) {
        bestHits = hits;
        statusColIdx = c;
      }
    }
  }

  const counts: DashboardStatusCounts & { Other: number } = {
    Draft: 0,
    Applied: 0,
    Submitted: 0,
    Rejected: 0,
    'Pre admission': 0,
    'Admission letter': 0,
    'Admission+jw': 0,
    Offer: 0,
    Other: 0,
  };
  const unmappedMap = new Map<string, number>();
  let totalStudents = 0;

  for (const row of dataRows) {
    const hasContent = row.some((cell) => cell.trim().length > 0);
    if (!hasContent) continue;

    // Skip trailing "Total" summary rows commonly found at bottom of Excel sheets
    const firstCellLower = (row[0] || '').trim().toLowerCase();
    if (firstCellLower === 'total' || firstCellLower === 'grand total') continue;

    totalStudents += 1;

    let statusRaw = statusColIdx >= 0 ? (row[statusColIdx] || '').trim() : '';
    let bucket = classifyExcelStatusValue(statusRaw);

    if (bucket === 'Other' && statusColIdx === -1) {
      // Fallback: check any cell in the row for a known status keyword
      for (const cell of row) {
        const candidate = classifyExcelStatusValue(cell);
        if (candidate !== 'Other' && cell.trim().length > 0) {
          bucket = candidate;
          statusRaw = cell.trim();
          break;
        }
      }
    }

    counts[bucket] += 1;
    if (bucket === 'Other' && statusRaw) {
      unmappedMap.set(statusRaw, (unmappedMap.get(statusRaw) || 0) + 1);
    }
  }

  const matchedColumn =
    statusColIdx >= 0
      ? headerRow[statusColIdx] || `Column ${statusColIdx + 1}`
      : 'Auto-detected';

  return {
    fileName,
    sheetName: sheetName || 'Sheet1',
    uploadedAt: new Date().toISOString(),
    ...(sourceUrl ? { sourceUrl } : {}),
    totalStudents,
    matchedColumn,
    counts,
    unmappedStatuses: Array.from(unmappedMap.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8),
  };
}

export async function parseExcelStatusSummary(
  buffer: Buffer,
  fileName: string,
  sourceUrl?: string
): Promise<DashboardExcelSummary> {
  if (
    buffer.length >= 4 &&
    buffer[0] === 0xd0 &&
    buffer[1] === 0xcf &&
    buffer[2] === 0x11 &&
    buffer[3] === 0xe0
  ) {
    throw new Error(
      'Legacy .xls (97-2003) binary format detected. Please Save As .xlsx or .csv and upload again.'
    );
  }

  const workbook = new ExcelJS.Workbook();
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
    const cleanText = buffer.toString('utf8').replace(/^\uFEFF/, '');
    await workbook.csv.read(Readable.from([cleanText]));
  } else {
    const copy = new Uint8Array(buffer.byteLength);
    copy.set(buffer);
    await workbook.xlsx.load(copy.buffer);
  }

  let bestSheetName = '';
  let bestRows: string[][] = [];
  let bestScore = -1;

  workbook.eachSheet((worksheet) => {
    const rows: string[][] = [];
    let maxCols = 0;
    worksheet.eachRow({ includeEmpty: false }, (row) => {
      const rowCols = row.cellCount || row.actualCellCount || 0;
      maxCols = Math.max(maxCols, rowCols);
      const cells: string[] = [];
      for (let c = 1; c <= Math.max(rowCols, maxCols); c++) {
        cells.push(extractCellText(row.getCell(c)));
      }
      if (cells.some((v) => v.length > 0)) {
        rows.push(cells);
      }
    });
    if (rows.length > 0) {
      const score = rows.length + (rows[0]?.some((h) => isStatusHeaderName(h) > 0) ? 500 : 0);
      if (score > bestScore) {
        bestScore = score;
        bestSheetName = worksheet.name;
        bestRows = rows;
      }
    }
  });

  return summarizeSpreadsheetRows(bestRows, fileName, bestSheetName || 'Sheet1', sourceUrl);
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)))
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractHtmlTables(html: string): string[][][] {
  const tables: string[][][] = [];
  const tableMatches = html.match(/<table\b[\s\S]*?<\/table>/gi) || [];
  for (const tblHtml of tableMatches) {
    const rows: string[][] = [];
    const trMatches = tblHtml.match(/<tr\b[\s\S]*?<\/tr>/gi) || [];
    for (const trHtml of trMatches) {
      const cells: string[] = [];
      const cellMatches = trHtml.match(/<(?:td|th)\b[\s\S]*?<\/(?:td|th)>/gi) || [];
      for (const cellHtml of cellMatches) {
        cells.push(decodeHtmlEntities(cellHtml));
      }
      if (cells.some((c) => c.length > 0)) {
        rows.push(cells);
      }
    }
    if (rows.length >= 2) {
      tables.push(rows);
    }
  }
  return tables;
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmark
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

function isPrivateOrReservedIp(ip: string): boolean {
  const cleaned = ip.trim().toLowerCase();
  const ver = net.isIP(cleaned);
  if (ver === 4) {
    return isPrivateOrReservedIpv4(cleaned);
  }
  if (ver === 6) {
    if (cleaned === '::' || cleaned === '::1') return true;
    if (cleaned.startsWith('::ffff:')) {
      return isPrivateOrReservedIpv4(cleaned.slice(7));
    }
    if (cleaned.startsWith('fc') || cleaned.startsWith('fd')) return true; // fc00::/7
    if (/^fe[89ab]/.test(cleaned)) return true; // fe80::/10 link-local
    return false;
  }
  return true;
}

async function assertSafePublicUrl(url: URL): Promise<void> {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Only http:// and https:// spreadsheet links are supported.');
  }
  if (url.username || url.password) {
    throw new Error('Spreadsheet URLs with embedded credentials are not allowed.');
  }

  const host = url.hostname.trim().toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    throw new Error('Local or internal network URLs are not allowed.');
  }

  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error('Private or reserved IP addresses are not allowed.');
    }
    return;
  }

  const records = await dns.lookup(host, { all: true, verbatim: true });
  if (!records || records.length === 0) {
    throw new Error(`Could not resolve domain "${host}".`);
  }
  for (const rec of records) {
    if (isPrivateOrReservedIp(rec.address)) {
      throw new Error('Spreadsheet link resolves to a private or restricted IP address.');
    }
  }
}

export function normalizeSpreadsheetLink(rawInput: string): URL {
  const trimmed = rawInput.trim();
  const parsed = new URL(trimmed);

  // Google Sheets share link -> direct .xlsx export endpoint
  if (parsed.hostname === 'docs.google.com') {
    const match = parsed.pathname.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
    if (match?.[1]) {
      const exportUrl = new URL(`https://docs.google.com/spreadsheets/d/${match[1]}/export`);
      exportUrl.searchParams.set('format', 'xlsx');
      const gidFromSearch = parsed.searchParams.get('gid');
      const gidFromHash = parsed.hash.match(/gid=(\d+)/)?.[1];
      const gid = gidFromSearch || gidFromHash;
      if (gid && /^\d+$/.test(gid)) {
        exportUrl.searchParams.set('gid', gid);
      }
      return exportUrl;
    }
  }

  // Dropbox direct download toggle
  if (parsed.hostname.endsWith('dropbox.com')) {
    parsed.searchParams.set('dl', '1');
    return parsed;
  }

  // OneDrive / SharePoint direct download hint when no query flag exists
  if (
    (parsed.hostname.includes('sharepoint.com') || parsed.hostname === '1drv.ms') &&
    !parsed.searchParams.has('download')
  ) {
    parsed.searchParams.set('download', '1');
    return parsed;
  }

  return parsed;
}

function extractFilenameFromHeaders(resp: Response, finalUrl: URL): string {
  const cd = resp.headers.get('content-disposition') || '';
  const utf8Match = cd.match(/filename\*=UTF-8''([^;\r\n]+)/i);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1].replace(/["']/g, '').trim());
    } catch {
      // fall through
    }
  }
  const plainMatch = cd.match(/filename="?([^";\r\n]+)"?/i);
  if (plainMatch?.[1]) {
    return plainMatch[1].trim();
  }
  const lastSeg = finalUrl.pathname.split('/').filter(Boolean).pop() || '';
  if (lastSeg && /\.(xlsx|csv|txt)$/i.test(lastSeg)) {
    return decodeURIComponent(lastSeg);
  }
  return `${finalUrl.hostname.replace(/^www\./, '') || 'linked-sheet'}.xlsx`;
}

async function readResponseBufferLimited(resp: Response, maxBytes: number): Promise<Buffer> {
  if (!resp.body) {
    const ab = await resp.arrayBuffer();
    if (ab.byteLength > maxBytes) {
      throw new Error('Linked file exceeds the 10 MB size limit.');
    }
    return Buffer.from(ab);
  }

  const reader = resp.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error('Linked file exceeds the 10 MB size limit.');
      }
      chunks.push(value);
    }
  }

  return Buffer.concat(chunks.map((c) => Buffer.from(c)));
}

export async function fetchAndParseExcelUrl(rawUrl: string): Promise<DashboardExcelSummary> {
  const originalTrimmed = rawUrl.trim();
  let currentUrl = normalizeSpreadsheetLink(originalTrimmed);
  let resp: Response | null = null;

  for (let hop = 0; hop < 5; hop++) {
    await assertSafePublicUrl(currentUrl);
    const candidate = await fetch(currentUrl.toString(), {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
      headers: {
        'User-Agent': 'StudentApplicationCRM-SpreadsheetSync/1.0',
        Accept:
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, text/csv, text/plain, text/html, */*',
      },
    });

    if (candidate.status >= 300 && candidate.status < 400) {
      const location = candidate.headers.get('location');
      if (!location) {
        throw new Error('Spreadsheet link returned an incomplete redirect.');
      }
      currentUrl = new URL(location, currentUrl);
      continue;
    }

    resp = candidate;
    break;
  }

  if (!resp) {
    throw new Error('Too many redirects while loading the spreadsheet link.');
  }
  if (!resp.ok) {
    throw new Error(`Could not fetch spreadsheet link (HTTP ${resp.status}).`);
  }

  const buf = await readResponseBufferLimited(resp, 10 * 1024 * 1024);
  if (buf.length === 0) {
    throw new Error('The linked spreadsheet returned an empty file.');
  }

  const contentType = (resp.headers.get('content-type') || '').toLowerCase();
  const inferredName = extractFilenameFromHeaders(resp, currentUrl);
  const isZipXlsx = buf.length >= 2 && buf[0] === 0x50 && buf[1] === 0x4b;
  const isLegacyXls =
    buf.length >= 4 && buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0;

  if (isLegacyXls) {
    throw new Error(
      'Legacy .xls (97-2003) format detected from this link. Please export as .xlsx or .csv.'
    );
  }

  if (
    isZipXlsx ||
    contentType.includes('spreadsheetml') ||
    contentType.includes('ms-excel') ||
    inferredName.toLowerCase().endsWith('.xlsx')
  ) {
    const finalName = inferredName.toLowerCase().endsWith('.xlsx')
      ? inferredName
      : `${inferredName}.xlsx`;
    return parseExcelStatusSummary(buf, finalName, originalTrimmed);
  }

  const headText = buf.slice(0, 4096).toString('utf8').trimStart();
  const looksLikeHtml =
    contentType.includes('text/html') ||
    /^<!doctype\s+html/i.test(headText) ||
    /^<html[\s>]/i.test(headText);

  if (!looksLikeHtml || contentType.includes('text/csv') || inferredName.toLowerCase().endsWith('.csv')) {
    const csvName = inferredName.toLowerCase().endsWith('.csv')
      ? inferredName
      : inferredName.replace(/\.xlsx$/i, '') + '.csv';
    return parseExcelStatusSummary(buf, csvName, originalTrimmed);
  }

  // HTML page fallback (e.g., public web table or protected WeCom doc link)
  const html = buf.toString('utf8');
  const tables = extractHtmlTables(html);
  for (const tbl of tables) {
    const headerHasStatus = tbl[0]?.some((h) => isStatusHeaderName(h) >= 40);
    if (headerHasStatus || tbl.length >= 3) {
      const summary = summarizeSpreadsheetRows(
        tbl,
        inferredName.replace(/\.(xlsx|csv)$/i, '') || 'WeCom Linked Sheet',
        'Web Table',
        originalTrimmed
      );
      if (summary.totalStudents > 0) {
        return summary;
      }
    }
  }

  const hostLower = currentUrl.hostname.toLowerCase();
  const isWeComHost =
    hostLower.includes('weixin.qq.com') ||
    hostLower.includes('wecom') ||
    /企业微信|微信登录|wxlogin|doc\.weixin\.qq\.com/i.test(html);

  if (isWeComHost) {
    throw new Error(
      'This WeCom link opens a login-protected WeCom sheet rather than a direct Excel download. In WeCom, enable public export/download or copy the direct .xlsx/.csv export link (or upload the exported .xlsx file).'
    );
  }

  throw new Error(
    'This link returned a web page instead of a readable .xlsx or .csv file. Please paste a direct Excel/CSV export link.'
  );
}
