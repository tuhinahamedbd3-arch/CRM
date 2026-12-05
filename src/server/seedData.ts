import { count } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  educationDurationCache,
  majors,
  universities,
} from '../db/schema.ts';

const SEED_UNIVERSITIES = [
  {
    name: 'Zhejiang University',
    country: 'China',
    city: 'Hangzhou',
    defaultPortalUrl: 'https://iczu.zju.edu.cn/',
  },
  {
    name: 'Tsinghua University',
    country: 'China',
    city: 'Beijing',
    defaultPortalUrl: 'https://gradadmission.tsinghua.edu.cn/',
  },
  {
    name: 'Peking University',
    country: 'China',
    city: 'Beijing',
    defaultPortalUrl: 'https://www.studyatpku.com/',
  },
  {
    name: 'Fudan University',
    country: 'China',
    city: 'Shanghai',
    defaultPortalUrl: 'https://istudent.fudan.edu.cn/',
  },
  {
    name: 'Shanghai Jiao Tong University',
    country: 'China',
    city: 'Shanghai',
    defaultPortalUrl: 'https://apply.sjtu.edu.cn/',
  },
  {
    name: 'Wuhan University',
    country: 'China',
    city: 'Wuhan',
    defaultPortalUrl: 'https://admission.whu.edu.cn/',
  },
  {
    name: 'Sichuan University',
    country: 'China',
    city: 'Chengdu',
    defaultPortalUrl: 'https://global.scu.edu.cn/',
  },
  {
    name: 'China Agricultural University',
    country: 'China',
    city: 'Beijing',
    defaultPortalUrl: 'https://cau.17gz.org/',
  },
  {
    name: 'Nanjing University of Science and Technology',
    country: 'China',
    city: 'Nanjing',
    defaultPortalUrl: 'https://njust.17gz.org/',
  },
  {
    name: 'Jiangsu University',
    country: 'China',
    city: 'Zhenjiang',
    defaultPortalUrl: 'https://just.17gz.org/',
  },
];

const SEED_MAJORS = [
  { name: 'Computer Science & Technology', degreeLevel: 'Bachelor' },
  { name: 'MBBS (Clinical Medicine)', degreeLevel: 'Bachelor' },
  { name: 'International Business & Trade', degreeLevel: 'Bachelor' },
  { name: 'Agricultural Resources & Environment', degreeLevel: 'Master' },
  { name: 'Civil Engineering', degreeLevel: 'Bachelor' },
  { name: 'Artificial Intelligence', degreeLevel: 'Master' },
  { name: 'Chinese Language & Literature', degreeLevel: 'Bachelor' },
  { name: 'Mechanical Engineering', degreeLevel: 'Bachelor' },
  { name: 'Software Engineering', degreeLevel: 'Bachelor' },
  { name: 'Public Health & Epidemiology', degreeLevel: 'Master' },
];

const SEED_DURATIONS: Array<{
  countryKey: string;
  levelKey: string;
  durationYears: number;
  source: string;
  notes: string;
}> = [
  // Thailand
  { countryKey: 'thailand', levelKey: 'junior_high', durationYears: 3, source: 'scholaro', notes: 'Mathayom 1-3 (Grades 7-9)' },
  { countryKey: 'thailand', levelKey: 'senior_high', durationYears: 3, source: 'scholaro', notes: 'Mathayom 4-6 (Grades 10-12)' },
  { countryKey: 'thailand', levelKey: 'bachelor', durationYears: 4, source: 'scholaro', notes: 'Standard Thai Bachelor degree (4 years)' },
  { countryKey: 'thailand', levelKey: 'master', durationYears: 2, source: 'scholaro', notes: 'Standard Thai Master degree (2 years)' },
  // Bangladesh
  { countryKey: 'bangladesh', levelKey: 'junior_high', durationYears: 3, source: 'scholaro', notes: 'Grades 6-8 (JSC)' },
  { countryKey: 'bangladesh', levelKey: 'senior_high', durationYears: 2, source: 'scholaro', notes: 'HSC Grades 11-12 (2 years)' },
  { countryKey: 'bangladesh', levelKey: 'bachelor', durationYears: 4, source: 'scholaro', notes: 'Honours Bachelor degree (4 years)' },
  { countryKey: 'bangladesh', levelKey: 'master', durationYears: 1, source: 'scholaro', notes: 'Master degree after 4-year Honours (1-2 years)' },
  // Nigeria
  { countryKey: 'nigeria', levelKey: 'junior_high', durationYears: 3, source: 'scholaro', notes: 'JSS 1-3' },
  { countryKey: 'nigeria', levelKey: 'senior_high', durationYears: 3, source: 'scholaro', notes: 'SSS 1-3 (WAEC/NECO)' },
  { countryKey: 'nigeria', levelKey: 'bachelor', durationYears: 4, source: 'scholaro', notes: 'Standard Bachelor degree (4 years)' },
  { countryKey: 'nigeria', levelKey: 'master', durationYears: 2, source: 'scholaro', notes: 'Standard Master degree (1.5-2 years)' },
  // Pakistan
  { countryKey: 'pakistan', levelKey: 'junior_high', durationYears: 3, source: 'scholaro', notes: 'Middle School Grades 6-8' },
  { countryKey: 'pakistan', levelKey: 'senior_high', durationYears: 2, source: 'scholaro', notes: 'HSSC Intermediate Grades 11-12' },
  { countryKey: 'pakistan', levelKey: 'bachelor', durationYears: 4, source: 'scholaro', notes: 'BS Honours (4 years)' },
  { countryKey: 'pakistan', levelKey: 'master', durationYears: 2, source: 'scholaro', notes: 'MS / MPhil (2 years)' },
  // Nepal
  { countryKey: 'nepal', levelKey: 'junior_high', durationYears: 3, source: 'scholaro', notes: 'Lower Secondary Grades 6-8' },
  { countryKey: 'nepal', levelKey: 'senior_high', durationYears: 2, source: 'scholaro', notes: 'NEB +2 Grades 11-12' },
  { countryKey: 'nepal', levelKey: 'bachelor', durationYears: 4, source: 'scholaro', notes: 'Standard Bachelor (4 years)' },
  { countryKey: 'nepal', levelKey: 'master', durationYears: 2, source: 'scholaro', notes: 'Standard Master (2 years)' },
  // Indonesia
  { countryKey: 'indonesia', levelKey: 'junior_high', durationYears: 3, source: 'scholaro', notes: 'SMP Grades 7-9' },
  { countryKey: 'indonesia', levelKey: 'senior_high', durationYears: 3, source: 'scholaro', notes: 'SMA Grades 10-12' },
  { countryKey: 'indonesia', levelKey: 'bachelor', durationYears: 4, source: 'scholaro', notes: 'Sarjana S1 (4 years)' },
  { countryKey: 'indonesia', levelKey: 'master', durationYears: 2, source: 'scholaro', notes: 'Magister S2 (2 years)' },
  // India
  { countryKey: 'india', levelKey: 'junior_high', durationYears: 3, source: 'scholaro', notes: 'Middle Stage Grades 6-8' },
  { countryKey: 'india', levelKey: 'senior_high', durationYears: 2, source: 'scholaro', notes: 'Senior Secondary 10+2' },
  { countryKey: 'india', levelKey: 'bachelor', durationYears: 3, source: 'scholaro', notes: 'General Bachelor (3 years, Eng 4 years)' },
  { countryKey: 'india', levelKey: 'master', durationYears: 2, source: 'scholaro', notes: 'Master degree (2 years)' },
  // China
  { countryKey: 'china', levelKey: 'junior_high', durationYears: 3, source: 'scholaro', notes: 'Chuzhong Grades 7-9' },
  { countryKey: 'china', levelKey: 'senior_high', durationYears: 3, source: 'scholaro', notes: 'Gaozhong Grades 10-12' },
  { countryKey: 'china', levelKey: 'bachelor', durationYears: 4, source: 'scholaro', notes: 'Benke Bachelor (4 years)' },
  { countryKey: 'china', levelKey: 'master', durationYears: 3, source: 'scholaro', notes: 'Shuoshi Master (2-3 years)' },
  // Morocco
  { countryKey: 'morocco', levelKey: 'junior_high', durationYears: 3, source: 'scholaro', notes: 'College Grades 7-9' },
  { countryKey: 'morocco', levelKey: 'senior_high', durationYears: 3, source: 'scholaro', notes: 'Lycee Baccalaureat (3 years)' },
  { countryKey: 'morocco', levelKey: 'bachelor', durationYears: 3, source: 'scholaro', notes: 'Licence (3 years)' },
  { countryKey: 'morocco', levelKey: 'master', durationYears: 2, source: 'scholaro', notes: 'Master (2 years)' },
];

let seeded = false;

export async function ensureReferenceDataSeeded(): Promise<void> {
  if (seeded) return;

  try {
    const [{ value: uniCount }] = await db.select({ value: count() }).from(universities);
    if (Number(uniCount) === 0) {
      await db
        .insert(universities)
        .values(SEED_UNIVERSITIES)
        .onConflictDoNothing();
    }

    const [{ value: majorCount }] = await db.select({ value: count() }).from(majors);
    if (Number(majorCount) === 0) {
      await db
        .insert(majors)
        .values(SEED_MAJORS)
        .onConflictDoNothing();
    }

    const [{ value: durCount }] = await db
      .select({ value: count() })
      .from(educationDurationCache);
    if (Number(durCount) === 0) {
      await db
        .insert(educationDurationCache)
        .values(SEED_DURATIONS)
        .onConflictDoNothing();
    }

    seeded = true;
  } catch (err) {
    console.error('Reference data seed warning:', err);
  }
}
