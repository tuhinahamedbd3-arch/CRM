import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

export type PortalPageIntent =
  | 'LOGIN_PAGE'
  | 'CREATE_STUDENT_ACCOUNT_PAGE'
  | 'SEARCH_OR_LIST_PAGE'
  | 'APPLICATION_FORM_PAGE';

export interface ExtensionPortalFieldInput {
  key: string;
  label: string;
  nameAttr?: string;
  idAttr?: string;
  sectionHeading?: string;
  tagName: string;
  inputType: string;
  placeholder?: string;
  currentValue?: string;
  isDefaultTodayDate?: boolean;
  options?: string[];
}

export interface ExtensionPortalFieldMapping {
  key: string;
  value: string;
  profilePath?: string;
  confidence?: number;
  fromCache?: boolean;
}

export interface CachedPortalFieldRule {
  signature: string;
  label: string;
  profilePath: string;
  staticValue?: string;
  confidence: number;
  updatedAt: string;
}

const PORTAL_TEMPLATE_FILE = path.resolve(process.cwd(), '.crm-storage', 'portal-templates.json');

const COUNTRY_CODE_MAP: Array<[RegExp, string]> = [
  [/bangladesh/i, 'BGD'],
  [/iran/i, 'IRN'],
  [/tanzania/i, 'TZA'],
  [/pakistan/i, 'PAK'],
  [/nigeria/i, 'NGA'],
  [/india/i, 'IND'],
  [/nepal/i, 'NPL'],
  [/indonesia/i, 'IDN'],
  [/malaysia/i, 'MYS'],
  [/russia/i, 'RUS'],
  [/ethiopia/i, 'ETH'],
  [/kenya/i, 'KEN'],
  [/egypt/i, 'EGY'],
  [/morocco/i, 'MAR'],
  [/libya/i, 'LBY'],
  [/zambia/i, 'ZMB'],
  [/zimbabwe/i, 'ZWE'],
  [/ghana/i, 'GHA'],
  [/uzbekistan/i, 'UZB'],
  [/kazakhstan/i, 'KAZ'],
  [/vietnam/i, 'VNM'],
  [/thailand/i, 'THA'],
  [/sri\s*lanka/i, 'LKA'],
  [/afghanistan/i, 'AFG'],
  [/yemen/i, 'YEM'],
  [/sudan/i, 'SDN'],
  [/china|chinese/i, 'CHN'],
];

const UNI_CODE_MAP: Array<[RegExp, string]> = [
  [/beihang/i, 'BUAA'],
  [/guilin\s*university\s*of\s*electronic|guet/i, 'GUET'],
  [/hechi/i, 'HECHI'],
  [/jiangsu/i, 'UJS'],
  [/central\s*south/i, 'CSU'],
  [/ningxia\s*medical/i, 'NXMU'],
  [/zhejiang/i, 'ZJU'],
  [/tsinghua/i, 'THU'],
  [/peking/i, 'PKU'],
  [/fudan/i, 'FDU'],
  [/shanghai\s*dianji/i, 'SDJU'],
];

const NATIVE_LANGUAGE_BY_COUNTRY: Array<[RegExp, string[]]> = [
  [/pakistan/i, ['Urdu', 'English']],
  [/bangladesh/i, ['Bengali', 'Bangla', 'English']],
  [/afghanistan/i, ['Pashto', 'Persian', 'Dari', 'English']],
  [/iran/i, ['Persian', 'Farsi', 'English']],
  [/yemen|saudi|uae|united\s*arab\s*emirates|egypt|morocco|sudan|libya|iraq|jordan|syria|oman|kuwait|qatar|bahrain|algeria|tunisia|lebanon/i, ['Arabic', 'English']],
  [/indonesia/i, ['Indonesian', 'English']],
  [/malaysia/i, ['Malay', 'English']],
  [/india/i, ['Hindi', 'English']],
  [/nepal/i, ['Nepali', 'English']],
  [/turkey|turkiye/i, ['Turkish', 'English']],
  [/russia/i, ['Russian', 'English']],
  [/kazakhstan/i, ['Kazakh', 'Russian', 'English']],
  [/uzbekistan/i, ['Uzbek', 'Russian', 'English']],
  [/vietnam/i, ['Vietnamese', 'English']],
  [/thailand/i, ['Thai', 'English']],
  [/ethiopia/i, ['Amharic', 'English']],
  [/tanzania|kenya/i, ['Swahili', 'English']],
  [/nigeria|ghana|zambia|zimbabwe|liberia|cameroon|uk|united\s*kingdom|usa|united\s*states|canada|australia/i, ['English']],
  [/sri\s*lanka/i, ['Sinhala', 'Tamil', 'English']],
  [/china/i, ['Chinese', 'Mandarin']],
];

const DEMONYM_TO_COUNTRY: Record<string, string> = {
  pakistani: 'pakistan',
  bangladeshi: 'bangladesh',
  afghan: 'afghanistan',
  iranian: 'iran',
  emirati: 'united arab emirates',
  saudi: 'saudi arabia',
  egyptian: 'egypt',
  yemeni: 'yemen',
  moroccan: 'morocco',
  sudanese: 'sudan',
  libyan: 'libya',
  nigerian: 'nigeria',
  ethiopian: 'ethiopia',
  kenyan: 'kenya',
  tanzanian: 'tanzania',
  ghanaian: 'ghana',
  zambian: 'zambia',
  zimbabwean: 'zimbabwe',
  indian: 'india',
  nepalese: 'nepal',
  nepali: 'nepal',
  indonesian: 'indonesia',
  malaysian: 'malaysia',
  russian: 'russia',
  turkish: 'turkey',
  uzbek: 'uzbekistan',
  kazakh: 'kazakhstan',
  vietnamese: 'vietnam',
  thai: 'thailand',
  chinese: 'china',
};

const SELECT_SYNONYM_GROUPS: string[][] = [
  ['male', 'man', 'mr', '男', '男性'],
  ['female', 'woman', 'ms', 'mrs', 'miss', '女', '女性'],
  ['single', 'unmarried', 'never married', '未婚', '单身'],
  ['married', '已婚'],
  ['divorced', '离异', '离婚'],
  ['widowed', '丧偶'],
  ['ordinary passport', 'ordinary', 'normal passport', 'regular passport', 'private passport', '普通护照', '因私普通护照'],
  ['senior high', 'high school', 'senior middle school', 'high school graduate', 'secondary school', 'secondary', '高中', '高级中学', '高中毕业'],
  ['junior high', 'junior middle school', 'middle school', '初中', '初级中学'],
  ['bachelor', 'undergraduate', '本科', '学士', '大学本科'],
  ['master', 'postgraduate', 'graduate', '硕士'],
  ['doctor', 'phd', 'doctoral', '博士'],
  ['student', 'full time student', '学生', '在校学生'],
  ['islam', 'islamism', 'muslim', '伊斯兰教', '穆斯林'],
  ['christian', 'christianity', '基督教'],
  ['buddhist', 'buddhism', '佛教'],
  ['hindu', 'hinduism', '印度教'],
  ['yes', 'true', '是', '有'],
  ['no', 'false', 'none', 'healthy', '否', '无', '健康'],
];

export function deriveCountryCode(raw: string | null | undefined): string {
  const s = (raw || '').trim();
  if (!s) return 'INT';
  for (const [re, code] of COUNTRY_CODE_MAP) {
    if (re.test(s)) return code;
  }
  const letters = s.replace(/[^a-zA-Z]/g, '').toUpperCase();
  return letters.slice(0, 3) || 'INT';
}

export function deriveUniversityShortCode(raw: string | null | undefined): string {
  const s = (raw || '').trim();
  if (!s) return 'UNI';
  for (const [re, code] of UNI_CODE_MAP) {
    if (re.test(s)) return code;
  }
  const stop = new Set(['OF', 'THE', 'AND', 'IN', 'AT', 'FOR', 'TO']);
  const words = s
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .map((w) => w.toUpperCase())
    .filter((w) => w && !stop.has(w));
  if (words.length >= 2) {
    return words
      .map((w) => w[0])
      .join('')
      .slice(0, 5);
  }
  return (words[0] || 'UNI').slice(0, 5);
}

/**
 * Generates deterministic portal student account password from email:
 * e.g. "sultan543@gmails.com" -> "Sultan543@123"
 */
export function derivePortalAccountPassword(
  email: string | null | undefined,
  fallbackPassport?: string | null
): string {
  const rawEmail = String(email || '').trim();
  const localRaw = rawEmail.includes('@') ? rawEmail.split('@')[0] : rawEmail;
  const cleaned = localRaw.replace(/[^a-zA-Z0-9._-]/g, '');
  const base = cleaned || String(fallbackPassport || 'Student').replace(/[^a-zA-Z0-9]/g, '') || 'Student';
  const normalized = base.replace(/^[^a-zA-Z0-9]+/, '') || 'Student';
  const capitalized = normalized.charAt(0).toUpperCase() + normalized.slice(1);
  return `${capitalized}@123`;
}

export function deriveNativeLanguage(countryOrNationality: string | null | undefined): {
  primary: string;
  candidates: string[];
} {
  const raw = String(countryOrNationality || '').trim();
  if (!raw) return { primary: 'English', candidates: ['English'] };
  for (const [re, langs] of NATIVE_LANGUAGE_BY_COUNTRY) {
    if (re.test(raw)) {
      return { primary: langs[0], candidates: langs };
    }
  }
  return { primary: 'English', candidates: ['English'] };
}

function parseDurationDates(duration: string): { startDate: string; endDate: string } {
  const raw = String(duration || '').trim();
  if (!raw) return { startDate: '', endDate: '' };
  const norm = (tok: string) => {
    const m = tok.match(/(\d{4})\s*[-./年]\s*(\d{1,2})(?:\s*[-./月]\s*(\d{1,2}))?/);
    if (m) {
      return `${m[1]}-${m[2].padStart(2, '0')}-${(m[3] || '01').padStart(2, '0')}`;
    }
    const yr = tok.match(/^\d{4}$/);
    return yr ? `${yr[0]}-09-01` : '';
  };
  const parts = raw.split(/\s+(?:to|until|through|and)\s+|\s*[~～至—–]+\s*|\s+-\s+/i).filter(Boolean);
  if (parts.length >= 2) {
    return {
      startDate: norm(parts[0]),
      endDate: /present|now|current|至今/i.test(parts[1]) ? '' : norm(parts[1]),
    };
  }
  const tokens = raw.match(/\d{4}[-./年]\d{1,2}(?:[-./月]\d{1,2})?/g) || [];
  return {
    startDate: tokens[0] ? norm(tokens[0]) : '',
    endDate: tokens[1] ? norm(tokens[1]) : '',
  };
}

export function deriveSeniorHighSummary(education: {
  institutionName?: string | null;
  subjectMajor?: string | null;
  duration?: string | null;
  history?: Array<{
    universityName?: string;
    major?: string;
    studyDuration?: string;
    educationStatus?: string;
  }>;
}) {
  const hist = Array.isArray(education?.history) ? education.history : [];
  const senior =
    hist.find((h) => /senior\s*high|high\s*school|secondary|高中/i.test(String(h.educationStatus || ''))) ||
    hist[0];
  const schoolName = String(senior?.universityName || education?.institutionName || '').trim();
  const major = String(senior?.major || education?.subjectMajor || '').trim();
  const duration = String(senior?.studyDuration || education?.duration || '').trim();
  const educationStatus = String(senior?.educationStatus || 'SENIOR HIGH').trim();
  const { startDate, endDate } = parseDurationDates(duration);
  return {
    schoolName,
    major,
    duration,
    startDate,
    endDate,
    educationStatus,
  };
}

let inMemoryTemplates: Record<string, Record<string, CachedPortalFieldRule>> | null = null;

function readPortalTemplates(): Record<string, Record<string, CachedPortalFieldRule>> {
  if (inMemoryTemplates) return inMemoryTemplates;
  try {
    if (fs.existsSync(PORTAL_TEMPLATE_FILE)) {
      const raw = fs.readFileSync(PORTAL_TEMPLATE_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        inMemoryTemplates = parsed as Record<string, Record<string, CachedPortalFieldRule>>;
        return inMemoryTemplates;
      }
    }
  } catch {
    // Fallback to clean memory map if storage unavailable
  }
  inMemoryTemplates = {};
  return inMemoryTemplates;
}

function writePortalTemplates(data: Record<string, Record<string, CachedPortalFieldRule>>) {
  inMemoryTemplates = data;
  try {
    const dir = path.dirname(PORTAL_TEMPLATE_FILE);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(PORTAL_TEMPLATE_FILE, JSON.stringify(data, null, 2), 'utf8');
  } catch {
    // Non-fatal in read-only environments
  }
}

export function normalizePortalTemplateKey(pageUrl: string | undefined, pageIntent?: string): string {
  const raw = String(pageUrl || '').trim();
  if (!raw) return `unknown::${pageIntent || 'FORM'}`;
  try {
    const parsed = new URL(raw);
    const normPath = parsed.pathname.replace(/\/\d+/g, '/{id}').replace(/\/+$/, '') || '/';
    return `${parsed.origin}${normPath}::${pageIntent || 'FORM'}`;
  } catch {
    return `${raw.split('?')[0].split('#')[0]}::${pageIntent || 'FORM'}`;
  }
}

export function buildFieldSignature(f: ExtensionPortalFieldInput): string {
  const norm = (v?: string) =>
    String(v || '')
      .toLowerCase()
      .replace(/[*:\s]+/g, ' ')
      .trim()
      .slice(0, 80);
  return [
    norm(f.sectionHeading),
    norm(f.label),
    norm(f.nameAttr),
    norm(f.idAttr),
    norm(f.placeholder),
    String(f.tagName || '').toUpperCase(),
  ].join('|');
}

function resolveProfileValueByPath(profile: Record<string, unknown>, profilePath: string): string {
  const cleanPath = String(profilePath || '').trim();
  if (!cleanPath) return '';
  const parts = cleanPath.split('.').filter(Boolean);
  let cur: unknown = profile;
  for (const part of parts) {
    if (cur == null || typeof cur !== 'object') return '';
    if (Array.isArray(cur)) {
      const idx = Number(part);
      if (!Number.isInteger(idx) || idx < 0 || idx >= cur.length) return '';
      cur = cur[idx];
    } else {
      cur = (cur as Record<string, unknown>)[part];
    }
  }
  if (cur == null) return '';
  if (typeof cur === 'string' || typeof cur === 'number' || typeof cur === 'boolean') {
    return String(cur).trim();
  }
  return '';
}

function normalizeSelectToken(s: string): string {
  const cleaned = String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, ' ')
    .trim();
  return DEMONYM_TO_COUNTRY[cleaned] || cleaned;
}

export function matchOptionForValue(options: string[] | undefined, rawValue: string): string | null {
  if (!Array.isArray(options) || options.length === 0) return rawValue;
  const target = normalizeSelectToken(rawValue);
  if (!target) return null;

  const usable = options.filter((o) => {
    const t = normalizeSelectToken(o);
    return t && !/^(?:please select|select|choose|请选择|--)$/.test(t);
  });

  const exact = usable.find((o) => normalizeSelectToken(o) === target);
  if (exact) return exact;

  const synGroup = SELECT_SYNONYM_GROUPS.find((g) =>
    g.some((alias) => target === alias || target.split(' ').includes(alias) || (/^[\u4e00-\u9fff]+$/.test(alias) && target.includes(alias)))
  );
  if (synGroup) {
    const synMatch = usable.find((o) => {
      const ot = normalizeSelectToken(o);
      return synGroup.some(
        (alias) => ot === alias || ot.split(' ').includes(alias) || (/^[\u4e00-\u9fff]+$/.test(alias) && ot.includes(alias))
      );
    });
    if (synMatch) return synMatch;
  }

  const partial = usable.find((o) => {
    const ot = normalizeSelectToken(o);
    return ot.includes(target) || (target.length >= 4 && target.includes(ot));
  });
  return partial || null;
}

export function resolveFromPortalTemplateCache(params: {
  pageUrl?: string;
  pageIntent?: PortalPageIntent;
  fields: ExtensionPortalFieldInput[];
  profile: Record<string, unknown>;
}): {
  matched: ExtensionPortalFieldMapping[];
  remainingFields: ExtensionPortalFieldInput[];
} {
  const templates = readPortalTemplates();
  const tplKey = normalizePortalTemplateKey(params.pageUrl, params.pageIntent);
  const bucket = templates[tplKey];
  if (!bucket) {
    return { matched: [], remainingFields: params.fields };
  }

  const matched: ExtensionPortalFieldMapping[] = [];
  const remainingFields: ExtensionPortalFieldInput[] = [];

  for (const f of params.fields) {
    const sig = buildFieldSignature(f);
    const rule = bucket[sig];
    if (!rule || rule.confidence < 0.85) {
      remainingFields.push(f);
      continue;
    }

    let rawVal = '';
    if (rule.profilePath && rule.profilePath !== 'STATIC') {
      rawVal = resolveProfileValueByPath(params.profile, rule.profilePath);
    } else if (rule.staticValue) {
      rawVal = rule.staticValue;
    }

    if (!rawVal) {
      remainingFields.push(f);
      continue;
    }

    if (Array.isArray(f.options) && f.options.length > 0) {
      const optHit = matchOptionForValue(f.options, rawVal);
      if (!optHit) {
        remainingFields.push(f);
        continue;
      }
      rawVal = optHit;
    }

    matched.push({
      key: f.key,
      value: rawVal,
      profilePath: rule.profilePath,
      confidence: rule.confidence,
      fromCache: true,
    });
  }

  return { matched, remainingFields };
}

export function saveLearnedPortalMappings(params: {
  pageUrl?: string;
  pageIntent?: PortalPageIntent;
  fields: ExtensionPortalFieldInput[];
  mappings: ExtensionPortalFieldMapping[];
}) {
  if (!params.pageUrl || !params.mappings.length) return;
  const tplKey = normalizePortalTemplateKey(params.pageUrl, params.pageIntent);
  const fieldByKey = new Map(params.fields.map((f) => [f.key, f]));
  const all = readPortalTemplates();
  const bucket = Object.assign({}, all[tplKey] || {});
  let changed = false;

  for (const m of params.mappings) {
    if (m.fromCache) continue;
    const conf = typeof m.confidence === 'number' ? m.confidence : 0;
    const pPath = String(m.profilePath || '').trim();
    if (conf < 0.85 || !pPath) continue;
    const field = fieldByKey.get(m.key);
    if (!field) continue;
    const sig = buildFieldSignature(field);
    bucket[sig] = {
      signature: sig,
      label: field.label,
      profilePath: pPath,
      staticValue: pPath === 'STATIC' ? m.value : undefined,
      confidence: conf,
      updatedAt: new Date().toISOString(),
    };
    changed = true;
  }

  if (changed) {
    all[tplKey] = bucket;
    writePortalTemplates(all);
  }
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is missing in server configuration.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export async function mapPortalFieldsWithAI(params: {
  profile: Record<string, unknown>;
  pageTitle?: string;
  pageUrl?: string;
  pageIntent?: PortalPageIntent;
  fields: ExtensionPortalFieldInput[];
}): Promise<{
  mappings: ExtensionPortalFieldMapping[];
  skippedLowConfidenceKeys: string[];
  fromCacheCount: number;
}> {
  const fields = (params.fields || []).slice(0, 60);
  if (fields.length === 0) {
    return { mappings: [], skippedLowConfidenceKeys: [], fromCacheCount: 0 };
  }

  // 1. Instant Portal Template Cache lookup ("Learn Once, Reuse Forever")
  const cacheRes = resolveFromPortalTemplateCache({
    pageUrl: params.pageUrl,
    pageIntent: params.pageIntent,
    fields,
    profile: params.profile,
  });

  if (cacheRes.remainingFields.length === 0) {
    return {
      mappings: cacheRes.matched,
      skippedLowConfidenceKeys: [],
      fromCacheCount: cacheRes.matched.length,
    };
  }

  const ai = getGeminiClient();
  const models: Array<{ name: string; isHydrogen: boolean }> = [
    { name: 'gemini-4-hydrogen', isHydrogen: true },
    { name: 'gemini-3.5-flash-lite', isHydrogen: false },
  ];

  const prompt = `You are a senior university admissions portal autofill specialist.
Analyze each remaining portal box (using its label, sectionHeading, nameAttr, idAttr, placeholder, tagName, inputType, and dropdown options) and map the EXACT real value from the Student CRM Portfolio JSON.

CRITICAL SENSITIVE DATA RULES:
1. NEVER invent, guess, or fabricate values. If unsure or data is missing, set confidence < 0.7 or omit the key.
2. NEVER put agency/referee info (referee.name like "MALISHAEDU" or portal credentials) into student personal boxes (Family Name, Given Name, Passport Number, Search, etc.).
3. Chinese Name / 中文姓名: OMIT unless portfolio explicitly has passport.chineseName. NEVER copy English fullName/givenName into Chinese Name.
4. Search / Student List page (pageIntent === "SEARCH_OR_LIST_PAGE"): search input MUST receive passport.passportNumber (never email or credentials).
5. Create Student Account / Add Students page (pageIntent === "CREATE_STUDENT_ACCOUNT_PAGE"):
   - "surname" -> passport.surname
   - "name" (when paired with surname) -> passport.givenName || passport.fullName
   - "Account (email)" / email -> contact.email
   - "password" -> contact.generatedPortalPassword (e.g. Sultan543@123)
   - "Country of Citizenship" -> match options using passport.nationality || passport.country
   - "Passport number" -> passport.passportNumber
6. Personal Information / Application Form rules:
   - "Family Name" / "Surname" -> passport.surname; "Given Name" -> passport.givenName
   - "Passport Number" -> passport.passportNumber
   - "Passport Expiration Date" -> passport.expiryDate (even if isDefaultTodayDate is true!)
   - "Passport Type" -> match options for "Ordinary Passport" (profilePath: "passport.passportType")
   - "Highest Level of Education" -> match options for education.seniorHigh.educationStatus (e.g. Senior High / High School)
   - "The school time of your highest degree obtained" ("From" / "To") -> education.seniorHigh.startDate / education.seniorHigh.endDate
   - "School of Graduation" AND "Employer or Institution Affiliated" -> education.seniorHigh.schoolName || education.institutionName (profilePath: "employerOrInstitution" or "education.seniorHigh.schoolName")
   - "Native Language" -> match options using passport.nativeLanguage (or passport.nativeLanguageCandidates, fallback "English")
   - "Occupation" -> match options using passport.currentOccupation ("STUDENT" -> "Student")
7. Dropdowns & Radios: If "options" is provided, return the EXACT string from "options" matching the student's real data (handling demonyms like PAKISTANI->Pakistan, BANGLADESHI->Bangladesh).
8. Dates: Output YYYY-MM-DD (or YYYY-MM for inputType "month").
9. Always include:
   - "profilePath": exact dot-path inside Student CRM Portfolio JSON (e.g. "passport.surname", "passport.expiryDate", "passport.passportType", "contact.generatedPortalPassword", "education.seniorHigh.schoolName", "education.seniorHigh.startDate", "education.seniorHigh.endDate", "employerOrInstitution") or "STATIC" for fixed options like Ordinary Passport.
   - "confidence": number between 0 and 1.

Page Intent: ${params.pageIntent || 'APPLICATION_FORM_PAGE'}
Page Title: ${params.pageTitle || 'University Portal'}
Page URL: ${params.pageUrl || ''}

Student CRM Portfolio JSON:
${JSON.stringify(params.profile)}

Portal Boxes to Map:
${JSON.stringify(cacheRes.remainingFields)}

Return strict JSON: { "mappings": [{ "key": "...", "value": "...", "profilePath": "...", "confidence": 0.95 }] }`;

  let lastErr: unknown = null;
  for (const mCfg of models) {
    try {
      const resp = await ai.models.generateContent({
        model: mCfg.name,
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        config: {
          ...(mCfg.isHydrogen ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              mappings: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    key: { type: Type.STRING },
                    value: { type: Type.STRING },
                    profilePath: { type: Type.STRING },
                    confidence: { type: Type.NUMBER },
                  },
                  required: ['key', 'value', 'profilePath', 'confidence'],
                },
              },
            },
            required: ['mappings'],
          },
        },
      });
      const text = resp.text || '{}';
      const parsed = JSON.parse(text) as {
        mappings?: Array<{
          key?: string;
          value?: string;
          profilePath?: string;
          confidence?: number;
        }>;
      };
      const fieldByKey = new Map(cacheRes.remainingFields.map((f) => [f.key, f]));
      const aiHighConfidence: ExtensionPortalFieldMapping[] = [];
      const skippedLowConfidenceKeys: string[] = [];

      for (const item of parsed.mappings || []) {
        if (!item || typeof item.key !== 'string' || !fieldByKey.has(item.key)) continue;
        const val = typeof item.value === 'string' ? item.value.trim() : '';
        const conf = typeof item.confidence === 'number' && Number.isFinite(item.confidence) ? item.confidence : 0.9;
        if (!val || conf < 0.85) {
          skippedLowConfidenceKeys.push(item.key);
          continue;
        }
        const f = fieldByKey.get(item.key)!;
        let finalVal = val;
        if (Array.isArray(f.options) && f.options.length > 0) {
          const matchedOpt = matchOptionForValue(f.options, val);
          if (!matchedOpt) {
            skippedLowConfidenceKeys.push(item.key);
            continue;
          }
          finalVal = matchedOpt;
        }
        aiHighConfidence.push({
          key: item.key,
          value: finalVal,
          profilePath: typeof item.profilePath === 'string' ? item.profilePath.trim() : '',
          confidence: conf,
          fromCache: false,
        });
      }

      saveLearnedPortalMappings({
        pageUrl: params.pageUrl,
        pageIntent: params.pageIntent,
        fields: cacheRes.remainingFields,
        mappings: aiHighConfidence,
      });

      return {
        mappings: [...cacheRes.matched, ...aiHighConfidence],
        skippedLowConfidenceKeys,
        fromCacheCount: cacheRes.matched.length,
      };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Failed to map portal fields with AI.');
}
