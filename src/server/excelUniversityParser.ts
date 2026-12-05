import { Readable } from 'node:stream';
import ExcelJS from 'exceljs';

export interface ParsedUniversityAccount {
  label: string;
  portalUrl: string;
  username: string;
  password: string;
  notes: string;
}

export interface ParsedUniversityRow {
  universityName: string;
  country: string;
  city: string;
  portalUrl: string;
  username: string;
  password: string;
  notes: string;
  extraMeta: Record<string, string>;
  additionalAccounts: ParsedUniversityAccount[];
  sourceSheet: string;
  sourceRow: number;
}

export interface DetectedColumnMapping {
  sheetName: string;
  headerRowNumber: number;
  mappedColumns: Record<string, string>;
  extraColumns: string[];
}

export interface ExcelUniversityParseResult {
  rows: ParsedUniversityRow[];
  totalDataRowsScanned: number;
  skippedRows: number;
  sheetsProcessed: string[];
  detectedMappings: DetectedColumnMapping[];
  warnings: string[];
}

type CanonicalField =
  | 'universityName'
  | 'portalUrl'
  | 'username'
  | 'password'
  | 'notes'
  | 'country'
  | 'city'
  | 'accountLabel';

const HEADER_RULES: Array<{ field: CanonicalField; patterns: RegExp[] }> = [
  {
    field: 'universityName',
    patterns: [
      /^(university|university\s*name|uni|uni\s*name|varsity|school|school\s*name|college|institution|campus|name)$/i,
      /(university|varsity|institution|school\s*name|大学|学校|院校)/i,
    ],
  },
  {
    field: 'portalUrl',
    patterns: [
      /^(link|url|portal|portal\s*url|portal\s*link|website|web|login\s*url|login\s*link|apply\s*url|apply\s*link|site)$/i,
      /(portal.*(url|link)|apply.*(url|link)|login.*(url|link)|website|网址|链接|入口)/i,
    ],
  },
  {
    field: 'username',
    patterns: [
      /^(user\s*id|userid|user\s*name|username|user|login\s*id|login|account|account\s*id|email|mail|id)$/i,
      /(user\s*id|user\s*name|username|account|login\s*id|账号|用户名|登录名)/i,
    ],
  },
  {
    field: 'password',
    patterns: [
      /^(password|pass\s*word|pass|pwd|passcode|pin|secret|key)$/i,
      /(password|passcode|密码)/i,
    ],
  },
  {
    field: 'notes',
    patterns: [
      /^(note|notes|remark|remarks|comment|comments|details|info|memo|description|instruction|instructions)$/i,
      /(note|remark|comment|instruction|备注|说明)/i,
    ],
  },
  {
    field: 'country',
    patterns: [/^(country|nation|国家)$/i],
  },
  {
    field: 'city',
    patterns: [/^(city|province|location|region|城市)$/i],
  },
  {
    field: 'accountLabel',
    patterns: [/^(account\s*type|portal\s*type|category|program|type|label|tag)$/i],
  },
];

function normalizeHeaderText(val: string): string {
  return val
    .replace(/[\r\n]+/g, ' ')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function sanitizePortalUrl(raw: string): string {
  let trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^(javascript|data|vbscript|file):/i.test(trimmed)) {
    return '';
  }

  // If cell has multiple URLs separated by whitespace, newlines, labels ("New:", "For personal use:"), or directly glued ("...aspxhttps://...")
  const firstExplicit = trimmed.match(/https?:\/\/[^\s"'<>]+/i);
  if (firstExplicit) {
    let urlPart = firstExplicit[0];
    // Split if another "http://" or "https://" is glued directly onto the end (not preceded by '=' or '%3D' in a query param like redirect_uri=)
    const gluedMatch = urlPart.slice(8).search(/(?<![=%])(?:New:|For|Personal|Agent)?\s*https?:\/\//i);
    if (gluedMatch > 0) {
      urlPart = urlPart.slice(0, 8 + gluedMatch);
    }
    // Strip trailing Chinese/English label fragments glued right after a domain path like ".doNew:" or "loginFor"
    urlPart = urlPart.replace(/(New|For|Personal):?$/i, '');
    trimmed = urlPart;
  } else {
    trimmed = trimmed.split(/[\r\n\s]+/)[0] || '';
  }

  const hasScheme = /^https?:\/\//i.test(trimmed);
  const candidate = hasScheme
    ? trimmed
    : trimmed.includes('.') && !trimmed.includes(' ')
    ? `http://${trimmed}`
    : '';
  if (!candidate) return '';
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    return parsed.toString();
  } catch {
    return '';
  }
}

function extractCellValueAndLink(cell: ExcelJS.Cell): {
  text: string;
  hyperlink: string;
} {
  // Handle merged cells cleanly so grouped rows still carry values
  const targetCell = cell.isMerged && cell.master ? cell.master : cell;
  const cellVal = targetCell.value;
  const directHyperlink =
    typeof targetCell.hyperlink === 'string'
      ? sanitizePortalUrl(targetCell.hyperlink)
      : '';

  const parsed = extractRawCellValueAndLink(cellVal);
  if (!parsed.hyperlink && directHyperlink) {
    parsed.hyperlink = directHyperlink;
  }
  return parsed;
}

function extractRawCellValueAndLink(cellVal: ExcelJS.CellValue): {
  text: string;
  hyperlink: string;
} {
  if (cellVal === null || cellVal === undefined) {
    return { text: '', hyperlink: '' };
  }
  if (typeof cellVal === 'string' || typeof cellVal === 'number' || typeof cellVal === 'boolean') {
    return { text: String(cellVal).trim(), hyperlink: '' };
  }
  if (cellVal instanceof Date) {
    return { text: cellVal.toISOString().slice(0, 10), hyperlink: '' };
  }
  if (typeof cellVal === 'object') {
    const obj = cellVal as unknown as Record<string, unknown>;
    // Hyperlink cell: { text: '...', hyperlink: 'http://...' }
    if (typeof obj.hyperlink === 'string') {
      const display =
        typeof obj.text === 'string'
          ? obj.text.trim()
          : extractRawCellValueAndLink(obj.text as ExcelJS.CellValue).text;
      return {
        text: display || obj.hyperlink.trim(),
        hyperlink: sanitizePortalUrl(obj.hyperlink),
      };
    }
    // RichText cell: { richText: [{ text: '...' }] }
    if (Array.isArray(obj.richText)) {
      const joined = obj.richText
        .map((part) => (part && typeof part === 'object' && 'text' in part ? String(part.text) : ''))
        .join('')
        .trim();
      return { text: joined, hyperlink: '' };
    }
    // Formula cell: { formula: '...', result: ... }
    if ('result' in obj && obj.result !== undefined) {
      return extractRawCellValueAndLink(obj.result as ExcelJS.CellValue);
    }
    if (typeof obj.text === 'string') {
      return { text: obj.text.trim(), hyperlink: '' };
    }
  }
  return { text: String(cellVal).trim(), hyperlink: '' };
}

export function extractInlineCredentialsFromText(rawText: string): {
  username: string;
  password: string;
  additionalAccounts: ParsedUniversityAccount[];
} {
  if (!rawText || !rawText.trim()) {
    return { username: '', password: '', additionalAccounts: [] };
  }

  const lines = rawText
    .split(/[\r\n]+/)
    .map((l) => l.trim())
    .filter(Boolean);

  const pairs: Array<{ label: string; username: string; password: string }> = [];
  let pendingUser = '';
  let pendingLabel = '';
  let lastHeading = '';

  const userRe =
    /^(?:user\s*name|username|user\s*id|userid|default\s*account|account|login\s*id|login|id|账号|用户名)\s*[:：]\s*(.+)$/i;
  const passRe = /^(?:password|pass\s*word|pass|pwd|passcode|密码)\s*[:：]\s*(.+)$/i;

  for (const line of lines) {
    const uMatch = userRe.exec(line);
    if (uMatch) {
      const candidateUser = uMatch[1].trim();
      if (candidateUser && candidateUser.length <= 120) {
        pendingUser = candidateUser;
        pendingLabel = lastHeading;
      }
      continue;
    }

    const pMatch = passRe.exec(line);
    if (pMatch) {
      const candidatePass = pMatch[1].trim();
      if (candidatePass && candidatePass.length <= 120 && pendingUser) {
        pairs.push({
          label: pendingLabel || `Account #${pairs.length + 1}`,
          username: pendingUser,
          password: candidatePass,
        });
        pendingUser = '';
        pendingLabel = '';
      } else if (candidatePass && pairs.length === 0) {
        pairs.push({ label: lastHeading || 'Primary', username: '', password: candidatePass });
      }
      continue;
    }

    // Track short section headings like "Thailand:" or "Indonesia:"
    if (line.endsWith(':') || line.endsWith('：')) {
      const clean = line.slice(0, -1).trim();
      if (clean && clean.length <= 40 && !/^(note|email|deadline|age limit|scholarship)/i.test(clean)) {
        lastHeading = clean;
      }
    }
  }

  if (pendingUser && pairs.length === 0) {
    pairs.push({ label: pendingLabel || 'Primary', username: pendingUser, password: '' });
  }

  const first = pairs[0];
  const rest: ParsedUniversityAccount[] = pairs.slice(1).map((p, idx) => ({
    label: p.label || `Account #${idx + 2}`,
    portalUrl: '',
    username: p.username,
    password: p.password,
    notes: 'Extracted from Excel notes',
  }));

  return {
    username: first?.username || '',
    password: first?.password || '',
    additionalAccounts: rest,
  };
}

function classifyHeader(headerText: string): CanonicalField | null {
  const clean = normalizeHeaderText(headerText);
  if (!clean) return null;

  for (const rule of HEADER_RULES) {
    if (rule.patterns[0].test(clean)) {
      return rule.field;
    }
  }
  for (const rule of HEADER_RULES) {
    if (rule.patterns.slice(1).some((re) => re.test(clean))) {
      return rule.field;
    }
  }
  return null;
}

function detectHeaderRowIndex(rows: Array<Array<{ text: string; hyperlink: string }>>): number {
  let bestIdx = -1;
  let bestScore = 0;

  const limit = Math.min(rows.length, 15);
  for (let r = 0; r < limit; r++) {
    const row = rows[r];
    if (!row || row.length === 0) continue;
    let matchedCols = 0;
    const seenFields = new Set<CanonicalField>();
    for (const cell of row) {
      const field = classifyHeader(cell.text);
      if (field && !seenFields.has(field)) {
        seenFields.add(field);
        matchedCols += field === 'universityName' ? 2 : 1;
      }
    }
    if (matchedCols > bestScore) {
      bestScore = matchedCols;
      bestIdx = r;
    }
  }

  return bestScore >= 2 ? bestIdx : -1;
}

function inferRowWithoutHeaders(
  cells: Array<{ text: string; hyperlink: string }>
): {
  universityName: string;
  portalUrl: string;
  username: string;
  password: string;
  notes: string;
} {
  let universityName = '';
  let portalUrl = '';
  let username = '';
  let password = '';
  const extraNotes: string[] = [];

  for (const cell of cells) {
    const val = cell.text.trim();
    if (!val && !cell.hyperlink) continue;

    if (cell.hyperlink && !portalUrl) {
      portalUrl = cell.hyperlink;
    }
    const maybeUrl = sanitizePortalUrl(val);
    if (maybeUrl && (val.includes('://') || /^www\./i.test(val) || /\.(edu|com|org|net|cn)\b/i.test(val))) {
      if (!portalUrl) portalUrl = maybeUrl;
      continue;
    }

    if (!universityName && /(university|college|institute|academy|school|大学|学院)/i.test(val)) {
      universityName = val;
      continue;
    }

    if (!username && (val.includes('@') || (/^[a-zA-Z0-9._-]{3,50}$/.test(val) && !/\s/.test(val)))) {
      username = val;
      continue;
    }

    if (username && !password && !/\s/.test(val) && val.length >= 3 && val.length <= 64) {
      password = val;
      continue;
    }

    if (!universityName && val.length >= 3 && val.length <= 120) {
      universityName = val;
    } else if (val) {
      extraNotes.push(val);
    }
  }

  return {
    universityName,
    portalUrl,
    username,
    password,
    notes: extraNotes.join(' | '),
  };
}

export function normalizeUniversityMergeKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, ' ').trim();
}

export async function parseUniversityExcelBuffer(
  buffer: Buffer,
  fileName: string
): Promise<ExcelUniversityParseResult> {
  // Reject legacy binary BIFF8 .xls (OLE2 compound header D0 CF 11 E0) cleanly with guidance
  if (
    buffer.byteLength >= 4 &&
    buffer[0] === 0xd0 &&
    buffer[1] === 0xcf &&
    buffer[2] === 0x11 &&
    buffer[3] === 0xe0
  ) {
    throw new Error(
      'Legacy .xls (97-2003) binary format detected. Please re-save the spreadsheet as .xlsx or .csv in Excel/Google Sheets and upload again.'
    );
  }

  const workbook = new ExcelJS.Workbook();
  const lowerName = fileName.toLowerCase();

  if (lowerName.endsWith('.csv') || lowerName.endsWith('.txt')) {
    const cleanText = buffer.toString('utf8').replace(/^\uFEFF/, '');
    await workbook.csv.read(Readable.from([cleanText]));
  } else {
    // Load .xlsx cleanly using Uint8Array backed ArrayBuffer
    const copy = new Uint8Array(buffer.byteLength);
    copy.set(buffer);
    await workbook.xlsx.load(copy.buffer);
  }

  const mergedMap = new Map<string, ParsedUniversityRow>();
  const sheetsProcessed: string[] = [];
  const detectedMappings: DetectedColumnMapping[] = [];
  const warnings: string[] = [];
  let totalDataRowsScanned = 0;
  let skippedRows = 0;

  workbook.eachSheet((worksheet) => {
    const rawRows: Array<Array<{ text: string; hyperlink: string }>> = [];
    let maxCols = 0;

    worksheet.eachRow({ includeEmpty: false }, (row) => {
      const cells: Array<{ text: string; hyperlink: string }> = [];
      const rowColCount = row.cellCount || row.actualCellCount || 0;
      maxCols = Math.max(maxCols, rowColCount);
      for (let c = 1; c <= Math.max(rowColCount, maxCols); c++) {
        const cell = row.getCell(c);
        const extracted = extractCellValueAndLink(cell);
        cells.push(extracted);
      }
      if (cells.some((c) => c.text || c.hyperlink)) {
        rawRows.push(cells);
      }
    });

    if (rawRows.length === 0) return;
    sheetsProcessed.push(worksheet.name);

    const headerIdx = detectHeaderRowIndex(rawRows);
    const colToField = new Map<number, CanonicalField>();
    const colHeaderLabels = new Map<number, string>();
    const mappedColumns: Record<string, string> = {};
    const extraColumns: string[] = [];

    if (headerIdx >= 0) {
      const headerRow = rawRows[headerIdx];
      const usedCanonical = new Set<CanonicalField>();
      headerRow.forEach((cell, colIdx) => {
        const label = normalizeHeaderText(cell.text);
        if (!label) return;
        colHeaderLabels.set(colIdx, label);
        const field = classifyHeader(label);
        if (field && !usedCanonical.has(field)) {
          colToField.set(colIdx, field);
          usedCanonical.add(field);
          mappedColumns[field] = label;
        } else {
          extraColumns.push(label);
        }
      });

      detectedMappings.push({
        sheetName: worksheet.name,
        headerRowNumber: headerIdx + 1,
        mappedColumns,
        extraColumns,
      });
    } else {
      detectedMappings.push({
        sheetName: worksheet.name,
        headerRowNumber: 0,
        mappedColumns: { mode: 'Auto pattern detection (no header row found)' },
        extraColumns: [],
      });
    }

    const startRow = headerIdx >= 0 ? headerIdx + 1 : 0;

    for (let r = startRow; r < rawRows.length; r++) {
      const cells = rawRows[r];
      totalDataRowsScanned++;

      let universityName = '';
      let portalUrl = '';
      let username = '';
      let password = '';
      let notes = '';
      let country = 'China';
      let city = '';
      let accountLabel = '';
      const extraMeta: Record<string, string> = {};

      if (headerIdx >= 0) {
        cells.forEach((cell, colIdx) => {
          const val = cell.text.trim();
          const field = colToField.get(colIdx);
          if (!val && !cell.hyperlink) return;

          if (field === 'universityName') {
            universityName = val;
            if (!portalUrl && cell.hyperlink) portalUrl = cell.hyperlink;
          } else if (field === 'portalUrl') {
            portalUrl = cell.hyperlink || sanitizePortalUrl(val);
          } else if (field === 'username') {
            username = val;
          } else if (field === 'password') {
            password = val;
          } else if (field === 'notes') {
            notes = notes ? `${notes} | ${val}` : val;
          } else if (field === 'country') {
            country = val || 'China';
          } else if (field === 'city') {
            city = val;
          } else if (field === 'accountLabel') {
            accountLabel = val;
          } else {
            const colLabel = colHeaderLabels.get(colIdx) || `Column ${colIdx + 1}`;
            const maybeUrl = cell.hyperlink || sanitizePortalUrl(val);
            if (!portalUrl && maybeUrl && /(link|url|portal|site)/i.test(colLabel)) {
              portalUrl = maybeUrl;
            } else if (val) {
              extraMeta[colLabel] = val;
            }
          }
        });
      } else {
        const inferred = inferRowWithoutHeaders(cells);
        universityName = inferred.universityName;
        portalUrl = inferred.portalUrl;
        username = inferred.username;
        password = inferred.password;
        notes = inferred.notes;
      }

      if (!universityName) {
        skippedRows++;
        continue;
      }

      // Skip alphabetical divider rows (e.g. A, B, C where all columns hold the section letter)
      const trimmedUni = universityName.trim();
      if (
        trimmedUni.length <= 2 ||
        (/^[A-Za-z]$/.test(trimmedUni) && (!portalUrl || portalUrl.length === 0))
      ) {
        skippedRows++;
        continue;
      }

      const mergeKey = normalizeUniversityMergeKey(universityName);
      if (!mergeKey) {
        skippedRows++;
        continue;
      }

      // Fallback: analyze notes & extra columns for inline "User Name: ... Password: ..." pairs
      let inlineExtraAccounts: ParsedUniversityAccount[] = [];
      if (!username || !password) {
        const combinedText = [notes, ...Object.values(extraMeta)].filter(Boolean).join('\n');
        const inline = extractInlineCredentialsFromText(combinedText);
        if (!username && inline.username) username = inline.username;
        if (!password && inline.password) password = inline.password;
        inlineExtraAccounts = inline.additionalAccounts.map((acc) => ({
          ...acc,
          portalUrl: portalUrl || acc.portalUrl,
        }));
      }

      const existing = mergedMap.get(mergeKey);
      if (!existing) {
        mergedMap.set(mergeKey, {
          universityName: universityName.trim(),
          country: country.trim() || 'China',
          city: city.trim(),
          portalUrl,
          username: username.trim(),
          password: password.trim(),
          notes: notes.trim(),
          extraMeta,
          additionalAccounts: inlineExtraAccounts,
          sourceSheet: worksheet.name,
          sourceRow: r + 1,
        });
      } else {
        // Merge multiple portal rows/accounts under the same university cleanly
        if (!existing.portalUrl && portalUrl) existing.portalUrl = portalUrl;
        if (!existing.username && username) existing.username = username.trim();
        if (!existing.password && password) existing.password = password.trim();
        if (notes.trim() && !existing.notes.includes(notes.trim())) {
          existing.notes = existing.notes
            ? `${existing.notes}\n${notes.trim()}`
            : notes.trim();
        }
        Object.assign(existing.extraMeta, extraMeta);

        const isDuplicatePrimary =
          (portalUrl || '') === existing.portalUrl &&
          username.trim() === existing.username &&
          password.trim() === existing.password;

        if (!isDuplicatePrimary && (portalUrl || username || password)) {
          existing.additionalAccounts.push({
            label:
              accountLabel.trim() ||
              `Account #${existing.additionalAccounts.length + 2}`,
            portalUrl: portalUrl || existing.portalUrl,
            username: username.trim(),
            password: password.trim(),
            notes: notes.trim(),
          });
        }
      }
    }
  });

  if (mergedMap.size === 0) {
    warnings.push(
      'No university rows could be extracted. Ensure the Excel has a column for University Name alongside Link / User ID / Password.'
    );
  }

  return {
    rows: Array.from(mergedMap.values()),
    totalDataRowsScanned,
    skippedRows,
    sheetsProcessed,
    detectedMappings,
    warnings,
  };
}
