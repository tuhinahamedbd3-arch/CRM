import { DEFAULT_REFEREE_PROFILE, OFFLINE_FORM_FIELD_OPTIONS, type OfflineFormSlot, type PortfolioExtendedProfile } from '../../types/crm.ts';
import { getRuntimeCrmConfig } from '../runtimeConfig.ts';
import { inferNativeLanguageUppercase } from '../../utils/nativeLanguage.ts';
import { callGeminiJsonWithQuotaFallback, isGeminiSkippableError, safeParseJson } from './aiClient.ts';
import { heuristicFieldMap, VALID_FIELD_KEYS } from './fieldMapping.ts';

export interface StudentPortfolioFillContext {
  fullName: string;
  surname: string;
  givenName: string;
  passportNumber: string;
  passportIssueDate: string;
  passportExpiryDate: string;
  nationality: string;
  placeOfBirth: string;
  dateOfBirth: string;
  phone: string;
  email: string;
  address: string;
  profileExt: PortfolioExtendedProfile;
  targetUniversity: string;
  targetMajor: string;
}

export function computeAgeFromDob(dobStr: string): string {
  const m = (dobStr || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return '';
  const yr = Number(m[1]);
  const mo = Number(m[2]);
  const dy = Number(m[3]);
  const now = new Date();
  let age = now.getUTCFullYear() - yr;
  if (now.getUTCMonth() + 1 < mo || (now.getUTCMonth() + 1 === mo && now.getUTCDate() < dy)) {
    age--;
  }
  return age > 0 && age < 120 ? String(age) : '';
}

export function inferNativeLanguage(
  countryOrNat: string,
  ...extraSignals: Array<string | null | undefined>
): string {
  return inferNativeLanguageUppercase(countryOrNat, ...extraSignals);
}

export async function resolveOfflineFormValuesForStudent(
  slots: OfflineFormSlot[],
  ctx: StudentPortfolioFillContext,
  fieldOverrides?: Record<string, string>,
  fillPrompt?: string
): Promise<Record<string, string>> {
  const ov = fieldOverrides || {};
  const mergedCtx = applyFieldOverridesToContext(ctx, ov);

  const senior = mergedCtx.profileExt.educationHistory[0] || {
    universityName: '',
    studyDuration: '',
    major: '',
    educationStatus: 'SENIOR HIGH',
  };
  const junior = mergedCtx.profileExt.educationHistory[1] || {
    universityName: '',
    studyDuration: '',
    major: '',
    educationStatus: 'JUNIOR HIGH',
  };
  const father = mergedCtx.profileExt.familyMembers[0] || {
    relation: 'FATHER',
    name: '',
    occupation: '',
    organization: '',
    dateOfBirth: '',
    idOrPassportNumber: '',
  };
  const mother = mergedCtx.profileExt.familyMembers[1] || {
    relation: 'MOTHER',
    name: '',
    occupation: '',
    organization: '',
    dateOfBirth: '',
    idOrPassportNumber: '',
  };

  const today = new Date().toISOString().slice(0, 10);
  const [todayYear, todayMonth, todayDay] = today.split('-');
  const todayDmy = `${todayDay}/${todayMonth}/${todayYear}`;
  const todayYmdSlash = `${todayYear}/${todayMonth}/${todayDay}`;
  const todayYmdSpacedUnits = `${todayYear} /Y  ${todayMonth} /M  ${todayDay}/D`;

  const dobMatch = (mergedCtx.dateOfBirth || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  const dobYear = dobMatch?.[1] || '';
  const dobMonth = dobMatch?.[2] || '';
  const dobDay = dobMatch?.[3] || '';
  const dobDmy = dobMatch ? `${dobDay}-${dobMonth}-${dobYear}` : mergedCtx.dateOfBirth;

  const ppIssMatch = (mergedCtx.passportIssueDate || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  const passportIssueYear = ppIssMatch?.[1] || '';
  const passportIssueMonth = ppIssMatch?.[2] || '';
  const passportIssueDay = ppIssMatch?.[3] || '';

  const ppExpMatch = (mergedCtx.passportExpiryDate || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  const passportExpiryYear = ppExpMatch?.[1] || '';
  const passportExpiryMonth = ppExpMatch?.[2] || '';
  const passportExpiryDay = ppExpMatch?.[3] || '';

  const fDobMatch = (father.dateOfBirth || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  const fatherDobYear = fDobMatch?.[1] || '';
  const fatherDobMonth = fDobMatch?.[2] || '';
  const fatherDobDay = fDobMatch?.[3] || '';

  const toTitleCaseWords = (raw: string): string =>
    (raw || '')
      .trim()
      .toLowerCase()
      .replace(/\b[a-z]/g, (c) => c.toUpperCase());

  const genderNorm = (mergedCtx.profileExt.gender || '').trim().toUpperCase();
  const genderTitleCase = genderNorm.startsWith('F')
    ? 'Female'
    : genderNorm.startsWith('M')
    ? 'Male'
    : '';
  const genderCheckText = genderNorm.startsWith('F')
    ? '[ ] Male  [X] Female'
    : genderNorm.startsWith('M')
    ? '[X] Male  [ ] Female'
    : '';
  const sponsorIsFemale = /MOTHER|MOM|FEMALE/i.test(father.relation || '');
  const sponsorGenderCheckText = sponsorIsFemale
    ? '[ ] Male  [X] Female'
    : '[X] Male  [ ] Female';

  const maritalNorm = (mergedCtx.profileExt.maritalStatus || '').trim().toUpperCase();
  const maritalCheckText = !maritalNorm
    ? ''
    : maritalNorm.includes('MARRIED')
    ? '[ ] Single  [X] Married'
    : '[X] Single  [ ] Married';

  const eng = mergedCtx.profileExt.englishProficiency;
  let englishCheckText = '';
  let englishScore = '';
  let englishLevel = '';
  if (eng && (eng.detected || eng.testType || eng.testName || eng.overallScore)) {
    const t = (eng.testType || eng.testName || '').toUpperCase();
    if (t.includes('TOEFL')) englishCheckText = 'TOEFL';
    else if (t.includes('IELTS')) englishCheckText = 'IELTS';
    else if (t === 'OTHER') englishCheckText = `OTHER:${(eng.testName || 'OTHER').trim()}`;
    else if (t) englishCheckText = `OTHER:${t}`;
    englishScore = (eng.overallScore || '').trim();
    const engLabel = (
      t && t !== 'OTHER' ? eng.testType || eng.testName || '' : eng.testName || eng.testType || ''
    ).trim();
    englishLevel = [engLabel, englishScore].filter(Boolean).join(' ').trim();
  }

  const majorLower = (mergedCtx.targetMajor || '').toLowerCase();
  const isMaster = /master|msc|ma\b|mba|meng/.test(majorLower);
  const isPhd = /phd|doctor/.test(majorLower);
  const isBachelor = !isMaster && !isPhd;

  const intakeYear = Number(todayMonth) >= 7 ? Number(todayYear) + 1 : Number(todayYear);
  const studyYears = isPhd ? 4 : isMaster ? 3 : 4;
  const studyStartYearVal = ov.studyStartYear?.trim() || String(intakeYear);
  const studyStartMonthVal = ov.studyStartMonth?.trim() || '09';
  const studyStartDayVal = ov.studyStartDay?.trim() || '01';
  const studyEndYearVal = ov.studyEndYear?.trim() || String(intakeYear + studyYears);
  const studyEndMonthVal = ov.studyEndMonth?.trim() || '07';
  const studyEndDayVal =
    ov.studyEndDay?.trim() ||
    (() => {
      const y = Number(studyEndYearVal);
      const m = Number(studyEndMonthVal);
      if (y >= 1900 && m >= 1 && m <= 12) {
        return String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0');
      }
      return '31';
    })();

  const rawPob = (mergedCtx.placeOfBirth || '').trim();
  const pobParts = rawPob
    .split(/[,，/]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  const resolvedCountry = (
    mergedCtx.profileExt.country ||
    mergedCtx.profileExt.addressCountry ||
    mergedCtx.nationality ||
    ''
  ).trim();
  const birthCity =
    ov.birthCity?.trim() ||
    (pobParts.length >= 2 ? pobParts[0] : mergedCtx.profileExt.addressCity || pobParts[0] || '');
  const birthCountry =
    ov.birthCountry?.trim() ||
    (pobParts.length >= 2
      ? pobParts[pobParts.length - 1]
      : mergedCtx.profileExt.country || mergedCtx.profileExt.addressCountry || '');

  const work1 = mergedCtx.profileExt.workExperience?.[0];
  const work2 = mergedCtx.profileExt.workExperience?.[1];
  const currentInstitution =
    ov.currentInstitution?.trim() ||
    senior.universityName?.trim() ||
    work1?.company?.trim() ||
    '';

  const extractPhoneCountryCode = (rawPhone: string, countryHint?: string): string => {
    const raw = (rawPhone || '').trim();
    if (!raw) return '';
    const cleaned = raw.replace(/[\s\-().]+/g, '');
    let digits = '';
    if (cleaned.startsWith('+')) {
      digits = cleaned.slice(1).replace(/\D+/g, '');
    } else if (cleaned.startsWith('00')) {
      digits = cleaned.slice(2).replace(/\D+/g, '');
    }
    if (digits.length >= 4) {
      if (digits[0] === '1' || digits[0] === '7') {
        return `+${digits[0]}`;
      }
      const twoDigitCodes = new Set([
        '20', '27', '30', '31', '32', '33', '34', '36', '39',
        '40', '41', '43', '44', '45', '46', '47', '48', '49',
        '51', '52', '53', '54', '55', '56', '57', '58',
        '60', '61', '62', '63', '64', '65', '66',
        '81', '82', '84', '86',
        '90', '91', '92', '93', '94', '95', '98',
      ]);
      const p2 = digits.slice(0, 2);
      if (twoDigitCodes.has(p2)) {
        return `+${p2}`;
      }
      return `+${digits.slice(0, 3)}`;
    }
    const cLower = (countryHint || '').trim().toLowerCase();
    const countryFallbackMap: Array<[RegExp, string]> = [
      [/bangladesh|bengal/, '+880'],
      [/iran|persia/, '+98'],
      [/pakistan/, '+92'],
      [/india/, '+91'],
      [/nepal/, '+977'],
      [/uganda/, '+256'],
      [/kenya/, '+254'],
      [/tanzania/, '+255'],
      [/ethiopia/, '+251'],
      [/ghana/, '+233'],
      [/nigeria/, '+234'],
      [/morocco/, '+212'],
      [/algeria/, '+213'],
      [/tunisia/, '+216'],
      [/libya/, '+218'],
      [/egypt/, '+20'],
      [/lebanon/, '+961'],
      [/jordan/, '+962'],
      [/syria/, '+963'],
      [/iraq/, '+964'],
      [/saudi/, '+966'],
      [/yemen/, '+967'],
      [/oman/, '+968'],
      [/united\s*arab\s*emirates|\buae\b/, '+971'],
      [/indonesia/, '+62'],
      [/malaysia/, '+60'],
      [/thailand/, '+66'],
      [/vietnam/, '+84'],
      [/myanmar|burma/, '+95'],
      [/cambodia/, '+855'],
      [/laos/, '+856'],
      [/philippines/, '+63'],
      [/uzbekistan/, '+998'],
      [/kazakhstan/, '+7'],
      [/russia/, '+7'],
      [/china/, '+86'],
      [/zimbabwe/, '+263'],
      [/zambia/, '+260'],
      [/sudan/, '+249'],
      [/cameroon/, '+237'],
      [/rwanda/, '+250'],
      [/somalia/, '+252'],
      [/sri\s*lanka/, '+94'],
      [/afghanistan/, '+93'],
      [/turkey/, '+90'],
    ];
    for (const [rx, code] of countryFallbackMap) {
      if (rx.test(cLower)) return code;
    }
    return '';
  };

  const extractStartSortKey = (dur: string): number => {
    const m = (dur || '').match(/(\d{4})(?:[-/.](\d{1,2})(?:[-/.](\d{1,2}))?)?/);
    if (!m) return Number.MAX_SAFE_INTEGER;
    return Number(
      `${m[1]}${(m[2] || '01').padStart(2, '0')}${(m[3] || '01').padStart(2, '0')}`
    );
  };

  const getEduStageRankAndLabel = (
    edu: PortfolioExtendedProfile['educationHistory'][number]
  ): { rank: number; label: string } => {
    const statusRaw = (edu.educationStatus || '').trim();
    const diplomaRaw = (edu.diplomaReceived || '').trim();
    const schoolRaw = (edu.universityName || '').trim();
    const combo = `${statusRaw} ${diplomaRaw} ${schoolRaw}`.toLowerCase();
    const isGenericStatus = /^(?:graduated|completed|studying|enrolled)$/i.test(statusRaw);

    let rank = 9;
    let fallbackLabel = '';
    if (/primary|elementary|小学/.test(combo)) {
      rank = 1;
      fallbackLabel = 'PRIMARY SCHOOL';
    } else if (/junior\s*high|middle\s*school|初中/.test(combo)) {
      rank = 2;
      fallbackLabel = 'JUNIOR HIGH';
    } else if (/senior\s*high|high\s*school|secondary\s*school|vocational|technical|高中|中专/.test(combo)) {
      rank = 3;
      fallbackLabel = 'SENIOR HIGH';
    } else if (/associate|专科|大专/.test(combo)) {
      rank = 4;
      fallbackLabel = 'ASSOCIATE';
    } else if (/bachelor|undergraduate|\bbs\b|\bba\b|beng|b\.?sc|本科/.test(combo)) {
      rank = 5;
      fallbackLabel = 'BACHELOR';
    } else if (/master|postgraduate|\bms\b|\bma\b|mba|meng|msc|硕士/.test(combo)) {
      rank = 6;
      fallbackLabel = 'MASTER';
    } else if (/phd|doctor|doctoral|博士/.test(combo)) {
      rank = 7;
      fallbackLabel = 'PHD';
    }

    const label = (!isGenericStatus && statusRaw ? statusRaw : diplomaRaw || fallbackLabel)
      .trim()
      .toUpperCase();
    return { rank, label };
  };

  const ascendingEduCandidates: Array<{
    duration: string;
    institution: string;
    diploma: string;
    rank: number;
    sortKey: number;
    seq: number;
  }> = [];
  mergedCtx.profileExt.educationHistory.forEach((edu, idx) => {
    const duration = (edu.studyDuration || '').trim();
    const institution = (edu.universityName || '').trim();
    if (!duration && !institution) return;
    const { rank, label } = getEduStageRankAndLabel(edu);
    ascendingEduCandidates.push({
      duration,
      institution,
      diploma: label,
      rank,
      sortKey: extractStartSortKey(duration),
      seq: idx,
    });
  });
  ascendingEduCandidates.sort((a, b) =>
    a.rank !== b.rank ? a.rank - b.rank : a.sortKey !== b.sortKey ? a.sortKey - b.sortKey : a.seq - b.seq
  );
  const ascendingEduList: Array<{ duration: string; institution: string; diploma: string }> = [];
  const seenAscEdu = new Set<string>();
  for (const item of ascendingEduCandidates) {
    const sig = `${item.duration.toUpperCase()}|${item.institution.toUpperCase()}|${item.diploma}`;
    if (seenAscEdu.has(sig)) continue;
    seenAscEdu.add(sig);
    ascendingEduList.push({
      duration: item.duration,
      institution: item.institution,
      diploma: item.diploma,
    });
  }

  const timelineCandidates: Array<{
    duration: string;
    institution: string;
    sortKey: number;
    seq: number;
  }> = [];
  mergedCtx.profileExt.educationHistory.forEach((edu, idx) => {
    const duration = (edu.studyDuration || '').trim();
    const institution = (edu.universityName || '').trim();
    if (!duration && !institution) return;
    timelineCandidates.push({
      duration,
      institution,
      sortKey: extractStartSortKey(duration),
      seq: idx,
    });
  });
  (mergedCtx.profileExt.workExperience || []).forEach((wk, idx) => {
    const duration = (wk.duration || '').trim();
    const institution = (wk.company || '').trim();
    if (!duration && !institution) return;
    timelineCandidates.push({
      duration,
      institution,
      sortKey: extractStartSortKey(duration),
      seq: 100 + idx,
    });
  });
  timelineCandidates.sort((a, b) =>
    a.sortKey !== b.sortKey ? a.sortKey - b.sortKey : a.seq - b.seq
  );
  const resumeTimeline: Array<{ duration: string; institution: string }> = [];
  const seenTimeline = new Set<string>();
  for (const item of timelineCandidates) {
    const sig = `${item.duration.toUpperCase()}|${item.institution.toUpperCase()}`;
    if (seenTimeline.has(sig)) continue;
    seenTimeline.add(sig);
    resumeTimeline.push({ duration: item.duration, institution: item.institution });
  }

  const seniorDurRaw = (senior.studyDuration || '').trim();
  const finalDegreeDate = (() => {
    const endFull = seniorDurRaw.match(
      /(?:to|至|-|~|—)\s*(\d{4}[-/.]\d{1,2}(?:[-/.]\d{1,2})?)\b/i
    )?.[1];
    if (endFull) return endFull.replace(/[/.]/g, '-');
    const allDates = Array.from(
      seniorDurRaw.matchAll(/\b(\d{4}[-/.]\d{1,2}[-/.]\d{1,2})\b/g)
    ).map((m) => m[1]);
    if (allDates.length > 0) return allDates[allDates.length - 1].replace(/[/.]/g, '-');
    return '';
  })();

  const hasSeniorRecord = Boolean(
    senior.universityName?.trim() || senior.studyDuration?.trim() || senior.diplomaReceived?.trim()
  );
  const hasJuniorRecord = Boolean(
    junior.universityName?.trim() || junior.studyDuration?.trim()
  );

  const findExtraFamilyMember = (rolePattern: RegExp) =>
    mergedCtx.profileExt.familyMembers.find((m) => rolePattern.test(m.relation || ''));
  const spouse = findExtraFamilyMember(/spouse|wife|husband|配偶/i);
  const sister = findExtraFamilyMember(/sister|姐妹|姐姐|妹妹/i);
  const brother = findExtraFamilyMember(/brother|兄弟|哥哥|弟弟/i);

  const hasFatherRecord = Boolean(father.name?.trim());
  const fatherPhoneVal = ov.fatherPhone?.trim() || father.phone?.trim() || '';
  const fatherEmailVal = ov.fatherEmail?.trim() || father.email?.trim() || '';
  const fatherAddressVal = ov.fatherAddress?.trim() || father.address?.trim() || '';
  const fatherAddressForCombined =
    fatherAddressVal || (hasFatherRecord || fatherPhoneVal ? mergedCtx.address?.trim() || '' : '');
  const fatherPhoneForCombined =
    fatherPhoneVal || (hasFatherRecord ? mergedCtx.phone?.trim() || '' : '');
  const fatherContactCombined = [fatherPhoneVal, fatherEmailVal].filter(Boolean).join(' & ');
  const fatherAddressPhone = [fatherAddressForCombined, fatherPhoneForCombined]
    .filter(Boolean)
    .join(' & ');

  const motherPhoneVal = ov.motherPhone?.trim() || mother.phone?.trim() || '';
  const motherEmailVal = ov.motherEmail?.trim() || mother.email?.trim() || '';
  const motherAddressVal = ov.motherAddress?.trim() || mother.address?.trim() || '';
  const hasMotherRecord = Boolean(mother.name?.trim());
  const motherAddressForCombined =
    motherAddressVal || (hasMotherRecord || motherPhoneVal ? mergedCtx.address?.trim() || '' : '');
  const motherPhoneForCombined =
    motherPhoneVal || (hasMotherRecord ? mergedCtx.phone?.trim() || '' : '');
  const motherContactCombined = [motherPhoneVal, motherEmailVal].filter(Boolean).join(' & ');
  const motherAddressPhone = [motherAddressForCombined, motherPhoneForCombined]
    .filter(Boolean)
    .join(' & ');
  const guarantorParent = hasFatherRecord ? father : hasMotherRecord ? mother : father;
  const guarantorPhoneVal = hasFatherRecord ? fatherPhoneVal : hasMotherRecord ? motherPhoneVal : fatherPhoneVal;
  const guarantorEmailVal = hasFatherRecord ? fatherEmailVal : hasMotherRecord ? motherEmailVal : fatherEmailVal;
  const guarantorRelationFallback = hasFatherRecord ? 'FATHER' : hasMotherRecord ? 'MOTHER' : '';

  const refProfile = mergedCtx.profileExt.referee;
  const runtimeRef = getRuntimeCrmConfig().referee;
  const refereeNameVal = refProfile?.name || runtimeRef.name || DEFAULT_REFEREE_PROFILE.name;
  const refereeInstVal =
    refProfile?.institution || runtimeRef.institution || DEFAULT_REFEREE_PROFILE.institution;
  const refereeTitleVal =
    refProfile?.title || runtimeRef.title || DEFAULT_REFEREE_PROFILE.title;
  const refereePhoneVal =
    refProfile?.phone || runtimeRef.phone || DEFAULT_REFEREE_PROFILE.phone;
  const refereeEmailVal =
    refProfile?.email || runtimeRef.email || DEFAULT_REFEREE_PROFILE.email;
  const refereeAddressVal =
    refProfile?.address || runtimeRef.address || DEFAULT_REFEREE_PROFILE.address;
  const refereeContactCombined = [refereePhoneVal, refereeEmailVal].filter(Boolean).join(' & ');
  const refereeNationalityVal =
    ov.refereeNationality?.trim() ||
    (refProfile as { nationality?: string } | undefined)?.nationality ||
    (/malisha|\+880/i.test(`${refereeNameVal} ${refereeInstVal} ${refereePhoneVal}`)
      ? 'BANGLADESHI'
      : '');

  const buildCombinedMemberContact = (m?: { phone?: string; email?: string }) =>
    m ? [m.phone || '', m.email || ''].filter(Boolean).join(' & ') : '';

  const directMap: Record<string, string> = {
    fullName: mergedCtx.fullName,
    surname: mergedCtx.surname,
    givenName: mergedCtx.givenName,
    gender: genderNorm,
    genderTitleCase,
    genderCheckText,
    sponsorGenderCheckText,
    maritalCheckText,
    religion: mergedCtx.profileExt.religion,
    maritalStatus: mergedCtx.profileExt.maritalStatus || '',
    dateOfBirth: mergedCtx.dateOfBirth,
    dobDmy,
    dobYear,
    dobMonth,
    dobDay,
    studentAge: computeAgeFromDob(mergedCtx.dateOfBirth),
    placeOfBirth: mergedCtx.placeOfBirth,
    birthCity,
    birthCountry,
    nationality: mergedCtx.nationality,
    country: resolvedCountry,
    countryTitleCase: toTitleCaseWords(resolvedCountry),
    nativeLanguage:
      ov.nativeLanguage?.trim() ||
      mergedCtx.profileExt.nativeLanguage?.trim() ||
      inferNativeLanguage(
        mergedCtx.nationality,
        resolvedCountry,
        mergedCtx.profileExt.addressCountry,
        mergedCtx.placeOfBirth
      ),
    currentOccupation: mergedCtx.profileExt.currentOccupation || 'STUDENT',
    currentInstitution,
    drugHistory: mergedCtx.profileExt.drugHistory || 'NO',
    physicalStatus: mergedCtx.profileExt.physicalStatus || '',
    studentPhoto: 'AUTO_PHOTO',
    address: mergedCtx.address,
    addressCountry: mergedCtx.profileExt.addressCountry || mergedCtx.profileExt.country,
    addressProvince: mergedCtx.profileExt.addressProvince || '',
    addressCity: mergedCtx.profileExt.addressCity || birthCity,
    addressZip: mergedCtx.profileExt.addressZip,
    email: mergedCtx.email,
    phone: mergedCtx.phone,
    phoneAndEmail: [mergedCtx.phone, mergedCtx.email].filter(Boolean).join(' & '),
    addressAndPhone: [mergedCtx.address, mergedCtx.phone].filter(Boolean).join(' & '),
    addressAmpSeparator: mergedCtx.address && mergedCtx.phone ? '&' : '',
    phoneCountryCode:
      ov.phoneCountryCode?.trim() ||
      extractPhoneCountryCode(mergedCtx.phone, resolvedCountry || mergedCtx.nationality),
    passportNumber: mergedCtx.passportNumber,
    passportIssueDate: mergedCtx.passportIssueDate,
    passportIssueYear,
    passportIssueMonth,
    passportIssueDay,
    passportExpiryDate: mergedCtx.passportExpiryDate,
    passportExpiryYear,
    passportExpiryMonth,
    passportExpiryDay,
    targetUniversity: mergedCtx.targetUniversity,
    targetMajor: mergedCtx.targetMajor,
    studyStartYear: studyStartYearVal,
    studyStartMonth: studyStartMonthVal,
    studyStartDay: studyStartDayVal,
    studyEndYear: studyEndYearVal,
    studyEndMonth: studyEndMonthVal,
    studyEndDay: studyEndDayVal,
    studyStartMmYyyy: `${studyStartMonthVal}-${studyStartYearVal}`,
    studyEndMmYyyy: `${studyEndMonthVal}-${studyEndYearVal}`,
    seniorHighSchool: senior.universityName,
    seniorHighDuration: senior.studyDuration,
    seniorHighStartYear: (senior.studyDuration || '').match(/(\d{4})[-/.]\d{1,2}/)?.[1] || '',
    seniorHighStartMonth: ((senior.studyDuration || '').match(/\d{4}[-/.](\d{1,2})/)?.[1] || '').padStart(2, '0').replace(/^00$/, ''),
    seniorHighEndYear: (senior.studyDuration || '').match(/(?:to|至|-|~|—)\s*(\d{4})[-/.]\d{1,2}/i)?.[1] || '',
    seniorHighEndMonth: ((senior.studyDuration || '').match(/(?:to|至|-|~|—)\s*\d{4}[-/.](\d{1,2})/i)?.[1] || '').padStart(2, '0').replace(/^00$/, ''),
    seniorHighMajor: senior.major,
    seniorHighStatus:
      senior.educationStatus && !/^(GRADUATED|COMPLETED)$/i.test(senior.educationStatus.trim())
        ? senior.educationStatus
        : hasSeniorRecord
        ? 'HIGH SCHOOL'
        : '',
    seniorHighCountry: hasSeniorRecord ? resolvedCountry : '',
    seniorHighDiploma: senior.diplomaReceived || (hasSeniorRecord ? 'HIGH SCHOOL DIPLOMA' : ''),
    finalDegreeDate,
    englishCheckText,
    englishScore,
    englishLevel,
    juniorHighSchool: junior.universityName,
    juniorHighDuration: junior.studyDuration,
    juniorHighMajor: junior.major,
    juniorHighStatus: junior.educationStatus || (hasJuniorRecord ? 'JUNIOR HIGH' : ''),
    juniorHighCountry: hasJuniorRecord ? resolvedCountry : '',
    eduAsc1Duration: ascendingEduList[0]?.duration || '',
    eduAsc1Institution: ascendingEduList[0]?.institution || '',
    eduAsc1Diploma: ascendingEduList[0]?.diploma || '',
    eduAsc2Duration: ascendingEduList[1]?.duration || '',
    eduAsc2Institution: ascendingEduList[1]?.institution || '',
    eduAsc2Diploma: ascendingEduList[1]?.diploma || '',
    eduAsc3Duration: ascendingEduList[2]?.duration || '',
    eduAsc3Institution: ascendingEduList[2]?.institution || '',
    eduAsc3Diploma: ascendingEduList[2]?.diploma || '',
    resume1Duration: resumeTimeline[0]?.duration || '',
    resume1Institution: resumeTimeline[0]?.institution || '',
    resume2Duration: resumeTimeline[1]?.duration || '',
    resume2Institution: resumeTimeline[1]?.institution || '',
    resume3Duration: resumeTimeline[2]?.duration || '',
    resume3Institution: resumeTimeline[2]?.institution || '',
    resume4Duration: resumeTimeline[3]?.duration || '',
    resume4Institution: resumeTimeline[3]?.institution || '',
    resume5Duration: resumeTimeline[4]?.duration || '',
    resume5Institution: resumeTimeline[4]?.institution || '',
    educationAchievement: ov.educationAchievement?.trim() || '',
    workExp1Duration: work1?.duration?.trim() || '',
    workExp1Company: work1?.company?.trim() || '',
    workExp1Work: work1?.workEngaged?.trim() || '',
    workExp1Position: work1?.position?.trim() || '',
    workExp1Achievements: work1?.achievements?.trim() || '',
    workExp2Duration: work2?.duration?.trim() || '',
    workExp2Company: work2?.company?.trim() || '',
    workExp2Work: work2?.workEngaged?.trim() || '',
    workExp2Position: work2?.position?.trim() || '',
    workExp2Achievements: work2?.achievements?.trim() || '',
    chineseStudyCity: ov.chineseStudyCity?.trim() || '',
    chineseStudyCountry: ov.chineseStudyCountry?.trim() || '',
    chineseStudyDuration: ov.chineseStudyDuration?.trim() || '',
    refereeName: refereeNameVal,
    refereeNationality: refereeNationalityVal,
    refereeInstitution: refereeInstVal,
    refereeTitle: refereeTitleVal,
    refereePhone: refereePhoneVal,
    refereeEmail: refereeEmailVal,
    refereeContactCombined,
    refereeAddress: refereeAddressVal,
    financialSupporterName:
      mergedCtx.profileExt.financialSupport?.supporterName || guarantorParent.name || '',
    financialSupporterRelation:
      mergedCtx.profileExt.financialSupport?.relation ||
      guarantorParent.relation ||
      guarantorRelationFallback,
    financialSupporterOccupation:
      mergedCtx.profileExt.financialSupport?.occupation || guarantorParent.occupation || '',
    financialSupporterWorkUnit:
      mergedCtx.profileExt.financialSupport?.workUnit || guarantorParent.organization || '',
    financialSupporterPhone:
      mergedCtx.profileExt.financialSupport?.phone || guarantorPhoneVal,
    financialSupporterEmail:
      mergedCtx.profileExt.financialSupport?.email || guarantorEmailVal,
    financialSupporterAddress:
      mergedCtx.profileExt.financialSupport?.address || guarantorParent.address || '',
    sponsorRelation: father.relation || (hasFatherRecord ? 'FATHER' : ''),
    fatherName: father.name || '',
    fatherGender:
      ov.fatherGender?.trim().toUpperCase() ||
      (hasFatherRecord ? (sponsorIsFemale ? 'FEMALE' : 'MALE') : ''),
    fatherNationality: hasFatherRecord
      ? ov.fatherNationality?.trim() || mergedCtx.nationality
      : '',
    fatherAge: ov.fatherAge?.trim() || computeAgeFromDob(father.dateOfBirth),
    fatherOccupation: father.occupation || '',
    fatherOrganization: father.organization || '',
    fatherDob: father.dateOfBirth || '',
    fatherDobYear,
    fatherDobMonth,
    fatherDobDay,
    fatherIdOrPassport: father.idOrPassportNumber || '',
    fatherPhone: fatherPhoneVal,
    fatherEmail: fatherEmailVal,
    fatherContactCombined,
    fatherAddressPhone,
    fatherAddress: fatherAddressVal,
    motherRelation: hasMotherRecord ? mother.relation || 'MOTHER' : '',
    motherName: mother.name || '',
    motherNationality: hasMotherRecord
      ? ov.motherNationality?.trim() || mergedCtx.nationality
      : '',
    motherAge: ov.motherAge?.trim() || computeAgeFromDob(mother.dateOfBirth),
    motherOccupation: mother.occupation || '',
    motherOrganization: mother.organization || '',
    motherDob: mother.dateOfBirth || '',
    motherIdOrPassport: mother.idOrPassportNumber || '',
    motherPhone: motherPhoneVal,
    motherEmail: motherEmailVal,
    motherContactCombined,
    motherAddressPhone,
    motherAddress: motherAddressVal,
    spouseName: spouse?.name?.trim() || '',
    spouseAge: spouse?.name ? computeAgeFromDob(spouse.dateOfBirth) : '',
    spouseOrganization: spouse?.organization?.trim() || '',
    spouseOccupation: spouse?.occupation?.trim() || '',
    spouseContactCombined: spouse?.name ? buildCombinedMemberContact(spouse) : '',
    sisterName: sister?.name?.trim() || '',
    sisterAge: sister?.name ? computeAgeFromDob(sister.dateOfBirth) : '',
    sisterOrganization: sister?.organization?.trim() || '',
    sisterOccupation: sister?.occupation?.trim() || '',
    sisterContactCombined: sister?.name ? buildCombinedMemberContact(sister) : '',
    brotherName: brother?.name?.trim() || '',
    brotherAge: brother?.name ? computeAgeFromDob(brother.dateOfBirth) : '',
    brotherOrganization: brother?.organization?.trim() || '',
    brotherOccupation: brother?.occupation?.trim() || '',
    brotherContactCombined: brother?.name ? buildCombinedMemberContact(brother) : '',
    checkboxMale: genderNorm.startsWith('M') ? 'CHECKED' : '',
    checkboxFemale: genderNorm.startsWith('F') ? 'CHECKED' : '',
    checkboxSponsorMale: sponsorIsFemale ? '' : 'CHECKED',
    checkboxSponsorFemale: sponsorIsFemale ? 'CHECKED' : '',
    checkboxSingle: maritalNorm.includes('SINGLE') ? 'CHECKED' : '',
    checkboxMarried: maritalNorm.includes('MARRIED') ? 'CHECKED' : '',
    checkboxBachelor: isBachelor ? 'CHECKED' : '',
    checkboxMaster: isMaster ? 'CHECKED' : '',
    checkboxPhd: isPhd ? 'CHECKED' : '',
    todayDate: today,
    todayDmy,
    todayYmdSlash,
    todayYmdSpacedUnits,
    todayYear,
    todayMonth,
    todayDay,
    clearMask: '',
  };

  for (const [k, v] of Object.entries(ov)) {
    if (k in directMap && typeof v === 'string' && v.trim() !== '') {
      directMap[k] = v.trim();
    }
  }

  const result: Record<string, string> = {};
  const customSlots: OfflineFormSlot[] = [];

const FULL_ISO_DATE_FIELD_KEYS = new Set([
  'dateOfBirth',
  'passportIssueDate',
  'passportExpiryDate',
  'fatherDob',
  'motherDob',
  'finalDegreeDate',
  'todayDate',
]);

function formatIsoDateForSlotLabel(val: string, slot: OfflineFormSlot): string {
  const m = (val || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return val;
  const [, y, mo, d] = m;
  const sample = (slot.docxTargetText || '').trim();
  const cjkUnitM = sample.match(
    /^\d{4}(\s*年\s*(?:\/?\s*(?:YY|Y|[Yy]ear)?)?)(\s*)\d{1,2}(\s*月\s*(?:\/?\s*(?:MM|M|[Mm]onth)?)?)(\s*)\d{1,2}(\s*日\s*(?:\/?\s*(?:DD|D|[Dd]ay)?)?)$/i
  );
  if (cjkUnitM) {
    return `${y}${cjkUnitM[1]}${cjkUnitM[2] || ' '}${mo}${cjkUnitM[3]}${cjkUnitM[4] || ' '}${d}${cjkUnitM[5]}`;
  }
  if (/^\d{4}\s*\/\s*Y\s+\d{1,2}\s*\/\s*M\s+\d{1,2}\s*\/\s*D$/i.test(sample)) {
    return `${y} /Y  ${mo} /M  ${d}/D`;
  }
  if (/^\d{4}\/\d{2}\/\d{2}$/.test(sample)) return `${y}/${mo}/${d}`;
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(sample)) return `${d}/${mo}/${y}`;
  if (/^\d{2}-\d{2}-\d{4}$/.test(sample)) return `${d}-${mo}-${y}`;
  if (/^\d{4}\.\d{2}\.\d{2}$/.test(sample)) return `${y}.${mo}.${d}`;

  const labelCtx = `${slot.detectedLabel || ''} ${slot.docxLabelPrefix || ''} ${slot.formatHint || ''}`.toLowerCase();
  if (/\/\s*y.*\/\s*m.*\/\s*d/i.test(labelCtx)) return `${y} /Y  ${mo} /M  ${d}/D`;
  if (/yyyy\s*\/\s*mm\s*\/\s*dd|date_ymd_slash/.test(labelCtx)) return `${y}/${mo}/${d}`;
  if (/dd\s*\/\s*mm\s*\/\s*yyyy|date_dmy_slash/.test(labelCtx)) return `${d}/${mo}/${y}`;
  if (/mm\s*\/\s*dd\s*\/\s*yyyy|date_mdy_slash/.test(labelCtx)) return `${mo}/${d}/${y}`;
  if (/yyyy\s*\.\s*mm\s*\.\s*dd/.test(labelCtx)) return `${y}.${mo}.${d}`;
  if (/dd\s*\.\s*mm\s*\.\s*yyyy/.test(labelCtx)) return `${d}.${mo}.${y}`;
  if (/dd\s*-\s*mm\s*-\s*yyyy/.test(labelCtx)) return `${d}-${mo}-${y}`;
  if (/yyyy\s*-\s*mm\s*-\s*dd/.test(labelCtx)) return `${y}-${mo}-${d}`;
  return val;
}

function formatDurationForSlotSample(val: string, slot: OfflineFormSlot): string {
  const sample = (slot.docxTargetText || '').trim();
  const sampleM = sample.match(
    /^\d{4}(\s*年\s*(?:\/?\s*(?:YY|Y|[Yy]ear)?)?)(\s*)\d{1,2}(\s*月\s*(?:\/?\s*(?:MM|M|[Mm]onth)?)?)(\s*(?:to|至|-|~|—)\s*)\d{4}(\s*年\s*(?:\/?\s*(?:YY|Y|[Yy]ear)?)?)(\s*)\d{1,2}(\s*月\s*(?:\/?\s*(?:MM|M|[Mm]onth)?)?)$/i
  );
  if (!sampleM) return val;
  const sM = val.match(/(\d{4})[-/.](\d{1,2})/);
  const eM = val.match(/(?:to|至|-|~|—)\s*(\d{4})[-/.](\d{1,2})/i);
  if (!sM || !eM) return val;
  const sY = sM[1];
  const sMo = sM[2].padStart(2, '0');
  const eY = eM[1];
  const eMo = eM[2].padStart(2, '0');
  return `${sY}${sampleM[1]}${sampleM[2] || ' '}${sMo}${sampleM[3]}${sampleM[4]}${eY}${sampleM[5]}${sampleM[6] || ' '}${eMo}${sampleM[7]}`;
}

  for (const slot of slots) {
    if (typeof ov[slot.id] === 'string' && ov[slot.id].trim() !== '') {
      result[slot.id] = ov[slot.id].trim();
      continue;
    }
    if (slot.mappedFieldKey && slot.mappedFieldKey !== 'custom' && slot.mappedFieldKey in directMap) {
      let resolvedVal = (directMap[slot.mappedFieldKey] || '').trim();
      if (resolvedVal && FULL_ISO_DATE_FIELD_KEYS.has(slot.mappedFieldKey)) {
        resolvedVal = formatIsoDateForSlotLabel(resolvedVal, slot);
      } else if (
        resolvedVal &&
        (slot.mappedFieldKey === 'seniorHighDuration' ||
          slot.mappedFieldKey === 'juniorHighDuration' ||
          /^eduAsc\d+Duration$/i.test(slot.mappedFieldKey))
      ) {
        resolvedVal = formatDurationForSlotSample(resolvedVal, slot);
      }
      if (resolvedVal) {
        result[slot.id] = resolvedVal;
      } else if (slot.mappedFieldKey === 'nativeLanguage') {
        customSlots.push(slot);
      } else {
        result[slot.id] = '';
      }
    } else {
      customSlots.push(slot);
    }
  }

  // Apply deterministic prompt rules first so standard formatting instructions always work offline/without quota
  if (fillPrompt?.trim()) {
    applyDeterministicFillPromptRules(slots, result, directMap, ov, fillPrompt);
  }

  // Run at most ONE consolidated AI call only when custom slots exist OR prompt instructions require nuanced text/overrides
  const needsAiPass =
    process.env.GEMINI_API_KEY &&
    (customSlots.length > 0 || (Boolean(fillPrompt?.trim()) && slots.length > 0));

  if (needsAiPass) {
    try {
      const targetSlots = slots.filter(
        (s) => s.mappedFieldKey !== 'studentPhoto' && s.mappedFieldKey !== 'clearMask'
      );
      if (targetSlots.length > 0) {
        const promptParts: string[] = [];
        if (fillPrompt?.trim()) {
          promptParts.push(
            `You are finalizing a University Offline Application Form using the user's saved filling prompt.`,
            `USER FILLING PROMPT (Apply strictly):`,
            `"""\n${fillPrompt.trim()}\n"""`
          );
        } else {
          promptParts.push(
            `Fill ONLY custom/composite form fields accurately using this student's CRM portfolio.`
          );
        }
        promptParts.push(
          `Rules:`,
          `- Do NOT erase valid auto-filled student values unless the user prompt explicitly says to change, replace, or leave blank.`,
          `- Do NOT modify slots where manualOverride is true.`,
          `- For checkboxes, use "CHECKED" or "".`,
          ``,
          `Student Portfolio JSON:\n${JSON.stringify(directMap, null, 2)}`,
          ``,
          `Slots:\n${JSON.stringify(
            targetSlots
              .filter((s) => fillPrompt?.trim() || customSlots.some((c) => c.id === s.id))
              .map((s) => ({
                id: s.id,
                label: s.detectedLabel,
                mappedFieldKey: s.mappedFieldKey,
                currentValue: result[s.id] ?? '',
                manualOverride: typeof ov[s.id] === 'string' && ov[s.id].trim() !== '',
              })),
            null,
            2
          )}`,
          ``,
          `Return STRICT JSON ONLY:\n{ "values": { "<slotId>": "<final exact string>" } }`
        );

        const respText = await callGeminiJsonWithQuotaFallback(
          [{ text: promptParts.join('\n') }],
          `fill_${slots.length}`
        );
        const parsed = safeParseJson<{ values?: Record<string, string> }>(respText, {});
        const PROTECTED_IDENTITY_KEYS = new Set([
          'fullName',
          'surname',
          'givenName',
          'passportNumber',
          'passportIssueDate',
          'passportExpiryDate',
          'dateOfBirth',
          'nationality',
        ]);
        for (const s of targetSlots) {
          if (typeof ov[s.id] === 'string' && ov[s.id].trim() !== '') continue;
          if (PROTECTED_IDENTITY_KEYS.has(s.mappedFieldKey) && (result[s.id] || '').trim() !== '') {
            continue;
          }
          const nextVal = parsed.values?.[s.id];
          if (typeof nextVal === 'string') {
            result[s.id] = nextVal.trim();
          }
        }
      }
    } catch (err) {
      if (!isGeminiSkippableError(err)) {
        console.warn('Prompt-guided fill adjustment skipped:', err instanceof Error ? err.message : String(err));
      }
    }
  }

  return result;
}

export function applyDeterministicFillPromptRules(
  slots: OfflineFormSlot[],
  result: Record<string, string>,
  directMap: Record<string, string>,
  ov: Record<string, string>,
  fillPrompt: string
): void {
  const lower = fillPrompt.toLowerCase();
  const wantsUpper = /\b(all\s*caps|uppercase|capital\s*letters?)\b/i.test(fillPrompt);
  const wantsLower = /\b(lowercase|small\s*letters?)\b/i.test(fillPrompt);
  const wantsDmySlash = /\bdd\/mm\/yyyy\b/i.test(fillPrompt);
  const wantsDmyDash = /\bdd-mm-yyyy\b/i.test(fillPrompt);
  const wantsYmdSlash = /\byyyy\/mm\/dd\b/i.test(fillPrompt);
  const motherSponsor = /mother\s+(?:as|is|=)\s+sponsor|use\s+mother\b/i.test(fillPrompt);

  for (const s of slots) {
    if (typeof ov[s.id] === 'string' && ov[s.id].trim() !== '') continue;
    const key = s.mappedFieldKey;
    if (key === 'studentPhoto' || key === 'clearMask' || key.startsWith('checkbox')) continue;

    let val = result[s.id] ?? '';

    if (motherSponsor && (key === 'fatherName' || key === 'sponsorRelation' || /sponsor/i.test(s.detectedLabel))) {
      if (key === 'fatherName' && directMap.motherName) val = directMap.motherName;
      if (key === 'sponsorRelation') val = 'MOTHER';
    }

    if (val && /^\d{4}-\d{2}-\d{2}$/.test(val)) {
      const [y, m, d] = val.split('-');
      if (wantsDmySlash) val = `${d}/${m}/${y}`;
      else if (wantsDmyDash) val = `${d}-${m}-${y}`;
      else if (wantsYmdSlash) val = `${y}/${m}/${d}`;
    }

    if (val && wantsUpper && key !== 'email' && !lower.includes('except email')) {
      val = val.toUpperCase();
    } else if (val && wantsLower && key !== 'passportNumber') {
      val = val.toLowerCase();
    }

    if (
      /\b(leave|keep)\s+(?:signature|remark|remarks|note|notes)\s+(?:blank|empty)\b/i.test(fillPrompt) &&
      /(signature|remark|note)/i.test(s.detectedLabel)
    ) {
      val = '';
    }

    result[s.id] = val;
  }
}

export function createEmptyStudentFillContext(
  targetUniversity = ''
): StudentPortfolioFillContext {
  return {
    fullName: '',
    surname: '',
    givenName: '',
    passportNumber: '',
    passportIssueDate: '',
    passportExpiryDate: '',
    nationality: '',
    placeOfBirth: '',
    dateOfBirth: '',
    phone: '',
    email: '',
    address: '',
    targetUniversity,
    targetMajor: '',
    profileExt: {
      gender: '',
      religion: '',
      maritalStatus: '',
      country: '',
      currentOccupation: '',
      drugHistory: 'NO',
      physicalStatus: 'HEALTHY',
      addressCountry: '',
      addressProvince: '',
      addressCity: '',
      addressZip: '',
      educationHistory: [],
      familyMembers: [],
      referee: { ...(getRuntimeCrmConfig().referee || DEFAULT_REFEREE_PROFILE) },
    },
  };
}

export function applyFieldOverridesToContext(
  base: StudentPortfolioFillContext,
  overrides: Record<string, string>
): StudentPortfolioFillContext {
  const pick = (key: string, fallback: string) =>
    typeof overrides[key] === 'string' && overrides[key].trim() !== ''
      ? overrides[key].trim()
      : fallback;

  const rawSurname = pick('surname', base.surname);
  const rawGiven = pick('givenName', base.givenName);
  let fullName = pick('fullName', base.fullName);
  let surname = rawSurname;
  let givenName = rawGiven;
  if (!fullName && (surname || givenName)) {
    fullName = [surname, givenName].filter(Boolean).join(' ').trim();
  } else if (fullName && (!surname || !givenName)) {
    const parts = fullName.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      if (!surname) surname = parts[0];
      if (!givenName) givenName = parts.slice(1).join(' ');
    } else if (parts.length === 1 && !surname) {
      surname = parts[0];
    }
  }

  const baseSenior = base.profileExt.educationHistory[0] || {
    universityName: '',
    studyDuration: '',
    major: '',
    educationStatus: 'SENIOR HIGH',
  };
  const baseJunior = base.profileExt.educationHistory[1] || {
    universityName: '',
    studyDuration: '',
    major: '',
    educationStatus: 'JUNIOR HIGH',
  };
  const baseFather = base.profileExt.familyMembers[0] || {
    relation: 'FATHER',
    name: '',
    occupation: '',
    organization: '',
    dateOfBirth: '',
    idOrPassportNumber: '',
  };
  const baseMother = base.profileExt.familyMembers[1] || {
    relation: 'MOTHER',
    name: '',
    occupation: '',
    organization: '',
    dateOfBirth: '',
    idOrPassportNumber: '',
  };

  return {
    fullName,
    surname,
    givenName,
    passportNumber: pick('passportNumber', base.passportNumber),
    passportIssueDate: pick('passportIssueDate', base.passportIssueDate),
    passportExpiryDate: pick('passportExpiryDate', base.passportExpiryDate),
    nationality: pick('nationality', base.nationality),
    placeOfBirth: pick('placeOfBirth', base.placeOfBirth),
    dateOfBirth: pick('dateOfBirth', base.dateOfBirth),
    phone: pick('phone', base.phone),
    email: pick('email', base.email),
    address: pick('address', base.address),
    targetUniversity: pick('targetUniversity', base.targetUniversity),
    targetMajor: pick('targetMajor', base.targetMajor),
    profileExt: {
      ...base.profileExt,
      gender: pick('gender', base.profileExt.gender),
      religion: pick('religion', base.profileExt.religion),
      maritalStatus: pick('maritalStatus', base.profileExt.maritalStatus),
      country: pick('country', base.profileExt.country),
      nativeLanguage: pick('nativeLanguage', base.profileExt.nativeLanguage || ''),
      currentOccupation: pick('currentOccupation', base.profileExt.currentOccupation),
      drugHistory: pick('drugHistory', base.profileExt.drugHistory || 'NO'),
      physicalStatus: pick('physicalStatus', base.profileExt.physicalStatus || ''),
      addressCountry: pick('addressCountry', base.profileExt.addressCountry),
      addressProvince: pick('addressProvince', base.profileExt.addressProvince || ''),
      addressCity: pick('addressCity', base.profileExt.addressCity),
      addressZip: pick('addressZip', base.profileExt.addressZip),
      educationHistory: [
        {
          universityName: pick('seniorHighSchool', baseSenior.universityName),
          studyDuration: pick('seniorHighDuration', baseSenior.studyDuration),
          major: pick('seniorHighMajor', baseSenior.major),
          educationStatus: pick('seniorHighStatus', baseSenior.educationStatus || 'SENIOR HIGH'),
          diplomaReceived: pick('seniorHighDiploma', baseSenior.diplomaReceived || ''),
        },
        {
          universityName: pick('juniorHighSchool', baseJunior.universityName),
          studyDuration: pick('juniorHighDuration', baseJunior.studyDuration),
          major: pick('juniorHighMajor', baseJunior.major),
          educationStatus: pick('juniorHighStatus', baseJunior.educationStatus || 'JUNIOR HIGH'),
          diplomaReceived: baseJunior.diplomaReceived || '',
        },
        ...base.profileExt.educationHistory.slice(2),
      ],
      familyMembers: [
        {
          relation: pick('sponsorRelation', baseFather.relation || 'FATHER'),
          name: pick('fatherName', baseFather.name),
          occupation: pick('fatherOccupation', baseFather.occupation),
          organization: pick('fatherOrganization', baseFather.organization),
          dateOfBirth: pick('fatherDob', baseFather.dateOfBirth),
          idOrPassportNumber: pick('fatherIdOrPassport', baseFather.idOrPassportNumber),
          phone: pick('fatherPhone', baseFather.phone || ''),
          email: pick('fatherEmail', baseFather.email || ''),
          address: pick('fatherAddress', baseFather.address || ''),
        },
        {
          relation: 'MOTHER',
          name: pick('motherName', baseMother.name),
          occupation: pick('motherOccupation', baseMother.occupation),
          organization: pick('motherOrganization', baseMother.organization),
          dateOfBirth: pick('motherDob', baseMother.dateOfBirth),
          idOrPassportNumber: pick('motherIdOrPassport', baseMother.idOrPassportNumber),
          phone: pick('motherPhone', baseMother.phone || ''),
          email: pick('motherEmail', baseMother.email || ''),
          address: pick('motherAddress', baseMother.address || ''),
        },
        ...base.profileExt.familyMembers.slice(2),
      ],
      workExperience: base.profileExt.workExperience,
      referee: {
        name: pick(
          'refereeName',
          base.profileExt.referee?.name ||
            getRuntimeCrmConfig().referee.name ||
            DEFAULT_REFEREE_PROFILE.name
        ),
        institution: pick(
          'refereeInstitution',
          base.profileExt.referee?.institution ||
            getRuntimeCrmConfig().referee.institution ||
            DEFAULT_REFEREE_PROFILE.institution
        ),
        title: pick(
          'refereeTitle',
          base.profileExt.referee?.title ||
            getRuntimeCrmConfig().referee.title ||
            DEFAULT_REFEREE_PROFILE.title
        ),
        phone: pick(
          'refereePhone',
          base.profileExt.referee?.phone ||
            getRuntimeCrmConfig().referee.phone ||
            DEFAULT_REFEREE_PROFILE.phone
        ),
        email: pick(
          'refereeEmail',
          base.profileExt.referee?.email ||
            getRuntimeCrmConfig().referee.email ||
            DEFAULT_REFEREE_PROFILE.email
        ),
        address: pick(
          'refereeAddress',
          base.profileExt.referee?.address ||
            getRuntimeCrmConfig().referee.address ||
            DEFAULT_REFEREE_PROFILE.address
        ),
      },
      financialSupport: {
        supporterName: pick(
          'financialSupporterName',
          base.profileExt.financialSupport?.supporterName || pick('fatherName', baseFather.name)
        ),
        relation: pick(
          'financialSupporterRelation',
          base.profileExt.financialSupport?.relation || 'FATHER'
        ),
        occupation: pick(
          'financialSupporterOccupation',
          base.profileExt.financialSupport?.occupation ||
            pick('fatherOccupation', baseFather.occupation)
        ),
        workUnit: pick(
          'financialSupporterWorkUnit',
          base.profileExt.financialSupport?.workUnit ||
            pick('fatherOrganization', baseFather.organization)
        ),
        phone: pick(
          'financialSupporterPhone',
          base.profileExt.financialSupport?.phone || pick('fatherPhone', baseFather.phone || base.phone)
        ),
        email: pick(
          'financialSupporterEmail',
          base.profileExt.financialSupport?.email || pick('fatherEmail', baseFather.email || base.email)
        ),
        address: pick(
          'financialSupporterAddress',
          base.profileExt.financialSupport?.address ||
            pick('fatherAddress', baseFather.address || base.address)
        ),
      },
    },
  };
}

export const DERIVED_TO_CANONICAL_KEY: Record<string, string> = {
  dobDmy: 'dateOfBirth',
  dobYear: 'dateOfBirth',
  dobMonth: 'dateOfBirth',
  dobDay: 'dateOfBirth',
  studentAge: 'dateOfBirth',
  birthCity: 'placeOfBirth',
  birthCountry: 'placeOfBirth',
  currentInstitution: 'seniorHighSchool',
  finalDegreeDate: 'seniorHighDuration',
  passportIssueYear: 'passportIssueDate',
  passportIssueMonth: 'passportIssueDate',
  passportIssueDay: 'passportIssueDate',
  passportExpiryYear: 'passportExpiryDate',
  passportExpiryMonth: 'passportExpiryDate',
  passportExpiryDay: 'passportExpiryDate',
  phoneCountryCode: 'phone',
  fatherNationality: 'nationality',
  fatherGender: 'sponsorRelation',
  fatherContactCombined: 'fatherPhone',
  fatherAddressPhone: 'fatherPhone',
  fatherDobYear: 'fatherDob',
  fatherDobMonth: 'fatherDob',
  fatherDobDay: 'fatherDob',
  fatherAge: 'fatherDob',
  fatherEmail: 'email',
  fatherAddress: 'address',
  motherNationality: 'nationality',
  motherContactCombined: 'motherPhone',
  motherAddressPhone: 'motherPhone',
  motherAge: 'motherDob',
  motherEmail: 'email',
  motherAddress: 'address',
  refereeContactCombined: 'refereePhone',
  genderTitleCase: 'gender',
  countryTitleCase: 'country',
  genderCheckText: 'gender',
  sponsorGenderCheckText: 'sponsorRelation',
  maritalCheckText: 'maritalStatus',
  checkboxMale: 'gender',
  checkboxFemale: 'gender',
  checkboxSponsorMale: 'sponsorRelation',
  checkboxSponsorFemale: 'sponsorRelation',
  checkboxSingle: 'maritalStatus',
  checkboxMarried: 'maritalStatus',
  checkboxBachelor: 'targetMajor',
  checkboxMaster: 'targetMajor',
  checkboxPhd: 'targetMajor',
};

export const AUTO_SKIP_KEYS = new Set([
  'clearMask',
  'todayDate',
  'todayDmy',
  'todayYmdSlash',
  'todayYmdSpacedUnits',
  'todayYear',
  'todayMonth',
  'todayDay',
  'targetUniversity',
  'seniorHighStatus',
  'juniorHighStatus',
  'eduAsc1Duration',
  'eduAsc1Institution',
  'eduAsc1Diploma',
  'eduAsc2Duration',
  'eduAsc2Institution',
  'eduAsc2Diploma',
  'eduAsc3Duration',
  'eduAsc3Institution',
  'eduAsc3Diploma',
  'motherRelation',
  'studyStartYear',
  'studyStartMonth',
  'studyStartDay',
  'studyEndYear',
  'studyEndMonth',
  'studyEndDay',
  'englishCheckText',
  'englishScore',
  'englishLevel',
  'educationAchievement',
  'resume1Duration',
  'resume1Institution',
  'resume2Duration',
  'resume2Institution',
  'resume3Duration',
  'resume3Institution',
  'resume4Duration',
  'resume4Institution',
  'resume5Duration',
  'resume5Institution',
  'workExp1Duration',
  'workExp1Company',
  'workExp1Work',
  'workExp1Position',
  'workExp1Achievements',
  'workExp2Duration',
  'workExp2Company',
  'workExp2Work',
  'workExp2Position',
  'workExp2Achievements',
  'chineseStudyCity',
  'chineseStudyCountry',
  'chineseStudyDuration',
  'refereeNationality',
  'spouseName',
  'spouseAge',
  'spouseOrganization',
  'spouseOccupation',
  'spouseContactCombined',
  'sisterName',
  'sisterAge',
  'sisterOrganization',
  'sisterOccupation',
  'sisterContactCombined',
  'brotherName',
  'brotherAge',
  'brotherOrganization',
  'brotherOccupation',
  'brotherContactCombined',
]);

export interface BundleFieldDescriptor {
  key: string;
  label: string;
  group: string;
  value: string;
  missingInPortfolio: boolean;
  requiredByForms: string[];
}

export function inspectRequiredFieldsForBundle(
  formEntries: Array<{ formTitle: string; slots: OfflineFormSlot[] }>,
  baseCtx?: StudentPortfolioFillContext,
  hasStudentPhoto = false
): BundleFieldDescriptor[] {
  const optionByKey = new Map(OFFLINE_FORM_FIELD_OPTIONS.map((o) => [o.key, o]));
  const needed = new Map<string, Set<string>>();

  for (const entry of formEntries) {
    for (const s of entry.slots) {
      const rawKey = s.mappedFieldKey || 'custom';
      if (AUTO_SKIP_KEYS.has(rawKey)) continue;
      if (rawKey === 'custom') continue;
      const canonical = DERIVED_TO_CANONICAL_KEY[rawKey] || rawKey;
      if (!needed.has(canonical)) needed.set(canonical, new Set());
      needed.get(canonical)!.add(entry.formTitle);
    }
  }

  const rawValues: Record<string, string> = {};
  if (baseCtx) {
    const f = baseCtx.profileExt.familyMembers[0];
    const m = baseCtx.profileExt.familyMembers[1];
    const sh = baseCtx.profileExt.educationHistory[0];
    const jh = baseCtx.profileExt.educationHistory[1];
    Object.assign(rawValues, {
      fullName: baseCtx.fullName,
      surname: baseCtx.surname,
      givenName: baseCtx.givenName,
      gender: baseCtx.profileExt.gender,
      religion: baseCtx.profileExt.religion,
      maritalStatus: baseCtx.profileExt.maritalStatus,
      dateOfBirth: baseCtx.dateOfBirth,
      placeOfBirth: baseCtx.placeOfBirth,
      nationality: baseCtx.nationality,
      country: baseCtx.profileExt.country || baseCtx.nationality,
      nativeLanguage:
        baseCtx.profileExt.nativeLanguage?.trim() ||
        inferNativeLanguage(
          baseCtx.nationality,
          baseCtx.profileExt.country,
          baseCtx.profileExt.addressCountry,
          baseCtx.placeOfBirth
        ),
      currentOccupation: baseCtx.profileExt.currentOccupation || 'STUDENT',
      drugHistory: baseCtx.profileExt.drugHistory || 'NO',
      physicalStatus: baseCtx.profileExt.physicalStatus || 'HEALTHY',
      studentPhoto: hasStudentPhoto ? 'PHOTO_ATTACHED' : '',
      address: baseCtx.address,
      addressCountry: baseCtx.profileExt.addressCountry || baseCtx.profileExt.country,
      addressProvince: baseCtx.profileExt.addressProvince || '',
      addressCity: baseCtx.profileExt.addressCity,
      addressZip: baseCtx.profileExt.addressZip,
      email: baseCtx.email,
      phone: baseCtx.phone,
      passportNumber: baseCtx.passportNumber,
      passportIssueDate: baseCtx.passportIssueDate,
      passportExpiryDate: baseCtx.passportExpiryDate,
      targetMajor: baseCtx.targetMajor,
      seniorHighSchool: sh?.universityName || '',
      seniorHighDuration: sh?.studyDuration || '',
      seniorHighMajor: sh?.major || '',
      seniorHighDiploma: sh?.diplomaReceived || 'HIGH SCHOOL DIPLOMA',
      juniorHighSchool: jh?.universityName || '',
      juniorHighDuration: jh?.studyDuration || '',
      juniorHighMajor: jh?.major || '',
      refereeName:
        baseCtx.profileExt.referee?.name ||
        getRuntimeCrmConfig().referee.name ||
        DEFAULT_REFEREE_PROFILE.name,
      refereeInstitution:
        baseCtx.profileExt.referee?.institution ||
        getRuntimeCrmConfig().referee.institution ||
        DEFAULT_REFEREE_PROFILE.institution,
      refereeTitle:
        baseCtx.profileExt.referee?.title ||
        getRuntimeCrmConfig().referee.title ||
        DEFAULT_REFEREE_PROFILE.title,
      refereePhone:
        baseCtx.profileExt.referee?.phone ||
        getRuntimeCrmConfig().referee.phone ||
        DEFAULT_REFEREE_PROFILE.phone,
      refereeEmail:
        baseCtx.profileExt.referee?.email ||
        getRuntimeCrmConfig().referee.email ||
        DEFAULT_REFEREE_PROFILE.email,
      refereeAddress:
        baseCtx.profileExt.referee?.address ||
        getRuntimeCrmConfig().referee.address ||
        DEFAULT_REFEREE_PROFILE.address,
      financialSupporterName: baseCtx.profileExt.financialSupport?.supporterName || f?.name || '',
      financialSupporterRelation:
        baseCtx.profileExt.financialSupport?.relation || f?.relation || 'FATHER',
      financialSupporterOccupation:
        baseCtx.profileExt.financialSupport?.occupation || f?.occupation || '',
      financialSupporterWorkUnit:
        baseCtx.profileExt.financialSupport?.workUnit || f?.organization || '',
      financialSupporterPhone:
        baseCtx.profileExt.financialSupport?.phone || f?.phone || baseCtx.phone,
      financialSupporterEmail:
        baseCtx.profileExt.financialSupport?.email || f?.email || baseCtx.email,
      financialSupporterAddress:
        baseCtx.profileExt.financialSupport?.address || f?.address || baseCtx.address,
      sponsorRelation: f?.relation || (f?.name ? 'FATHER' : ''),
      fatherName: f?.name || '',
      fatherDob: f?.dateOfBirth || '',
      fatherOccupation: f?.occupation || '',
      fatherOrganization: f?.organization || '',
      fatherIdOrPassport: f?.idOrPassportNumber || '',
      fatherPhone: f?.phone || (f?.name ? baseCtx.phone : ''),
      fatherEmail: f?.email || (f?.name ? baseCtx.email : ''),
      fatherAddress: f?.address || (f?.name ? baseCtx.address : ''),
      motherName: m?.name || '',
      motherDob: m?.dateOfBirth || '',
      motherOccupation: m?.occupation || '',
      motherOrganization: m?.organization || '',
      motherIdOrPassport: m?.idOrPassportNumber || '',
      motherPhone: m?.phone || (m?.name ? baseCtx.phone : ''),
      motherEmail: m?.email || (m?.name ? baseCtx.email : ''),
      motherAddress: m?.address || (m?.name ? baseCtx.address : ''),
    });
  }

  const orderedCatalogKeys = OFFLINE_FORM_FIELD_OPTIONS.map((o) => o.key).filter((k) =>
    needed.has(k)
  );

  return orderedCatalogKeys.map((key) => {
    const opt = optionByKey.get(key);
    const val = (rawValues[key] || '').trim();
    return {
      key,
      label: opt?.label || key,
      group: opt?.group || 'Other',
      value: val,
      missingInPortfolio: Boolean(baseCtx) && val.length === 0,
      requiredByForms: Array.from(needed.get(key) || []),
    };
  });
}

export async function parseQuickTextToOfflineFieldValues(
  rawText: string,
  targetKeys: string[]
): Promise<Record<string, string>> {
  const cleaned = rawText.trim();
  if (!cleaned) return {};

  const out: Record<string, string> = {};

  if (process.env.GEMINI_API_KEY) {
    try {
      const prompt = `Extract student and sponsor details from this pasted text/notes into exact field keys.
Requested keys: ${targetKeys.join(', ')}

Rules:
- Dates (dateOfBirth, fatherDob, motherDob, passportIssueDate, passportExpiryDate) MUST be normalized to YYYY-MM-DD when possible.
- gender MUST be MALE or FEMALE if detectable.
- nationality in UPPERCASE (e.g. BANGLADESHI, IRANIAN, MOROCCAN).
- If fullName is found without surname/givenName, split or include fullName clearly.
- Only include keys that have a clear value found in the text.

Pasted Text:
"""
${cleaned.slice(0, 8000)}
"""

Return STRICT JSON ONLY:
{ "fields": { "<key>": "<value>" } }`;

      const respText = await callGeminiJsonWithQuotaFallback(
        [{ text: prompt }],
        'quick_text_parse'
      );
      const parsed = safeParseJson<{ fields?: Record<string, string> }>(respText, {});
      for (const [k, v] of Object.entries(parsed.fields || {})) {
        if (typeof v === 'string' && v.trim()) {
          out[k] = v.trim();
        }
      }
      if (Object.keys(out).length > 0) return out;
    } catch {
      // Fall through to deterministic parser
    }
  }

  // Deterministic regex fallback for key:value lines or common patterns
  const emailM = cleaned.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  if (emailM) out.email = emailM[0];

  const phoneM = cleaned.match(/(?:\+?\d[\d\s-]{7,16}\d)/);
  if (phoneM) out.phone = phoneM[0].replace(/\s+/g, '');

  const lines = cleaned.split(/\r?\n|;/).map((l) => l.trim()).filter(Boolean);
  for (const line of lines) {
    const kv = line.match(/^([^:：=]{2,42})\s*[:：=]\s*(.+)$/);
    if (!kv) continue;
    const rawKey = kv[1].trim().toLowerCase();
    const val = kv[2].trim();
    if (!val) continue;
    if (/surname|family\s*name|last\s*name/.test(rawKey)) out.surname = val.toUpperCase();
    else if (/given\s*name|first\s*name/.test(rawKey)) out.givenName = val.toUpperCase();
    else if (/father.*occup|sponsor.*occup/.test(rawKey)) out.fatherOccupation = val.toUpperCase();
    else if (/father.*(org|company)|sponsor.*(org|company)/.test(rawKey))
      out.fatherOrganization = val.toUpperCase();
    else if (/father.*(dob|birth)/.test(rawKey)) out.fatherDob = val;
    else if (/father.*phone|sponsor.*phone/.test(rawKey)) out.fatherPhone = val;
    else if (/father|sponsor\s*name/.test(rawKey)) out.fatherName = val.toUpperCase();
    else if (/mother.*name/.test(rawKey)) out.motherName = val.toUpperCase();
    else if (/relation/.test(rawKey)) out.sponsorRelation = val.toUpperCase();
    else if (/passport/.test(rawKey)) out.passportNumber = val.toUpperCase();
    else if (/nationality/.test(rawKey)) out.nationality = val.toUpperCase();
    else if (/place\s*of\s*birth|birth\s*place/.test(rawKey)) out.placeOfBirth = val.toUpperCase();
    else if (/dob|birth|date\s*of\s*birth/.test(rawKey)) out.dateOfBirth = val;
    else if (/gender|sex/.test(rawKey)) out.gender = val.toUpperCase();
    else if (/religion/.test(rawKey)) out.religion = val.toUpperCase();
    else if (/address/.test(rawKey)) out.address = val;
    else if (/major/.test(rawKey)) out.targetMajor = val;
    else if (/high\s*school|school/.test(rawKey)) out.seniorHighSchool = val;
    else if (/name/.test(rawKey)) out.fullName = val.toUpperCase();
  }

  return out;
}

export interface PortalScanPagePayload {
  url?: string;
  title?: string;
  scannedAt?: string;
  fields?: Array<{ label: string; name?: string; value: string }>;
  tables?: string[][][];
}

export async function normalizePortalScanToPortfolio(params: {
  portalUrl?: string;
  pages: PortalScanPagePayload[];
}): Promise<{
  context: StudentPortfolioFillContext;
  flatOverrides: Record<string, string>;
  portalDomain: string;
  scannedPagesCount: number;
}> {
  const portalUrl = params.portalUrl || params.pages[0]?.url || '';
  let portalDomain = '';
  try {
    if (portalUrl) {
      portalDomain = new URL(/^https?:\/\//i.test(portalUrl) ? portalUrl : `http://${portalUrl}`).hostname;
    }
  } catch {
    portalDomain = portalUrl.slice(0, 60);
  }

  const allLines: string[] = [];
  const deterministicOverrides: Record<string, string> = {};

  for (let pIdx = 0; pIdx < params.pages.length; pIdx++) {
    const page = params.pages[pIdx];
    allLines.push(`=== Page ${pIdx + 1}: ${page.title || page.url || ''} ===`);
    for (const f of page.fields || []) {
      const lbl = (f.label || f.name || '').trim();
      const val = (f.value || '').trim();
      if (!lbl || !val) continue;
      allLines.push(`${lbl}: ${val}`);

      const mappedKey = heuristicFieldMap(`${lbl} ${f.name || ''}`);
      if (mappedKey && mappedKey !== 'custom' && !deterministicOverrides[mappedKey]) {
        deterministicOverrides[mappedKey] = val;
      }
    }
    if (Array.isArray(page.tables)) {
      for (const tbl of page.tables) {
        for (const row of tbl) {
          if (row.length >= 2) {
            allLines.push(row.join(' | '));
          }
        }
      }
    }
  }

  const combinedText = allLines.join('\n').slice(0, 12000);
  const allTargetKeys = OFFLINE_FORM_FIELD_OPTIONS.map((o) => o.key).filter(
    (k) =>
      k !== 'custom' &&
      k !== 'clearMask' &&
      !k.startsWith('checkbox') &&
      !k.startsWith('today')
  );

  let aiOverrides: Record<string, string> = {};
  if (combinedText.trim()) {
    aiOverrides = await parseQuickTextToOfflineFieldValues(combinedText, allTargetKeys);
  }

  const mergedOverrides: Record<string, string> = {
    ...deterministicOverrides,
    ...aiOverrides,
  };

  // Preserve university/domain fallback if not explicitly scraped
  if (!mergedOverrides.targetUniversity && portalDomain) {
    mergedOverrides.targetUniversity = portalDomain;
  }

  const base = createEmptyStudentFillContext(mergedOverrides.targetUniversity || '');
  const context = applyFieldOverridesToContext(base, mergedOverrides);

  return {
    context,
    flatOverrides: mergedOverrides,
    portalDomain,
    scannedPagesCount: params.pages.length,
  };
}

