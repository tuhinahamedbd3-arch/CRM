import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

export interface ExtensionPortalFieldInput {
  key: string;
  label: string;
  tagName: string;
  inputType: string;
  placeholder?: string;
  options?: string[];
}

export interface ExtensionPortalFieldMapping {
  key: string;
  value: string;
}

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
  fields: ExtensionPortalFieldInput[];
}): Promise<ExtensionPortalFieldMapping[]> {
  const fields = (params.fields || []).slice(0, 45);
  if (fields.length === 0) return [];

  const ai = getGeminiClient();
  const models = ['gemini-3.1-flash-lite', 'gemini-4-hydrogen'];
  const prompt = `You are a precision university application portal autofill mapper.
Analyze each portal input/dropdown field's title/label, placeholder, type, and options, and map ONLY real matching values from the Student CRM Portfolio JSON below.

STRICT RULES:
1. NEVER invent, guess, or fabricate dummy data. If the student portfolio does not contain the requested value, OMIT that field key completely.
2. If a field includes an "options" array (dropdown/select/radio), you MUST return the EXACT string from "options" that matches the student's real data (e.g., matching "Male" for "MALE", "Bangladesh" for "BANGLADESHI", "High School" for "SENIOR HIGH"). If no option matches, OMIT that key.
3. For date inputs, output YYYY-MM-DD (or YYYY-MM if inputType is "month").
4. Never fill CAPTCHA/verification code fields.

Page Title: ${params.pageTitle || 'University Portal'}
Page URL: ${params.pageUrl || ''}

Student CRM Portfolio JSON:
${JSON.stringify(params.profile)}

Unmatched Portal Fields to Analyze:
${JSON.stringify(fields)}

Return strict JSON: { "mappings": [{ "key": "...", "value": "..." }] }`;

  let lastErr: unknown = null;
  for (const model of models) {
    try {
      const resp = await ai.models.generateContent({
        model,
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        config: {
          temperature: 0,
          thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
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
                  },
                  required: ['key', 'value'],
                },
              },
            },
            required: ['mappings'],
          },
        },
      });
      const text = resp.text || '{}';
      const parsed = JSON.parse(text) as { mappings?: Array<{ key?: string; value?: string }> };
      const validKeys = new Set(fields.map((f) => f.key));
      return (parsed.mappings || [])
        .filter(
          (m): m is ExtensionPortalFieldMapping =>
            Boolean(m && typeof m.key === 'string' && validKeys.has(m.key) && typeof m.value === 'string' && m.value.trim())
        )
        .map((m) => ({ key: m.key, value: m.value.trim() }));
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Failed to map portal fields with AI.');
}
