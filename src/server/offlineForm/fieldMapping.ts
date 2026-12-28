import { OFFLINE_FORM_FIELD_OPTIONS, type OfflineFormFormat, type OfflineFormSlot } from '../../types/crm.ts';
import { callGeminiJsonWithQuotaFallback, isGeminiQuotaError, isGeminiSkippableError, safeParseJson } from './aiClient.ts';
import { healSlotsWithTemplateProfiles, type UniversityFormMeta } from './templates/index.ts';

export const VALID_FIELD_KEYS = new Set(OFFLINE_FORM_FIELD_OPTIONS.map((f) => f.key));

export function isUniversityStaticContactText(text: string): boolean {
  const s = (text || '').toLowerCase();
  return (
    /admissions@|admission@|gjjyxy@|international@|@[\w.-]+\.(?:edu(?:\.[a-z]{2})?|ac\.[a-z]{2})\b|\.edu\.cn\b|sjzmc\.cn\b|官网\s*[/:：]?|website\s*[/:：]?|https?:\/\//i.test(
      s
    ) ||
    /^(?:注意|notes?|申请人保证|i hereby affirm)\b/i.test(s.trim()) ||
    /^(?:联系方式\s*contact\s*information|联系方式|contact\s*information)\s*[:：]?$/i.test(s.trim()) ||
    (/(?:百色市|石家庄|shijiazhuang|guangxi|hebei|chengxiang\s*road|tongxin\s*road)/i.test(s) &&
      /china|邮编|postcode|533000|050599/i.test(s))
  );
}


export function resolveContextualFieldKey(
  rawLabel: string,
  sectionCtx: string,
  afterUnit = '',
  rowHint?: {
    rowRole?: 'father' | 'mother' | 'spouse' | 'sister' | 'brother' | '';
    dataRowIdx?: number;
    rowLabel?: string;
    isColumnarDataRow?: boolean;
    isAscendingEducation?: boolean;
  }
): string {
  const s = (rawLabel || '').toLowerCase().trim();
  const after = (afterUnit || '').trim().toLowerCase();
  if (!s && !after) return 'custom';
  if (/教派|\bsect\b/.test(s)) return 'custom';
  if (sectionCtx === 'china_history') {
    if (/^(?:months?\s*\/\s*years?|months?|years?)\b/.test(after) || /months?\s*\/\s*years?/.test(s)) {
      return 'chineseStudyDuration';
    }
    if (/^(?:country|国家)(?:\b|[,，\s]|$)/.test(after) || /(?:studied|in)\s*$/.test(s) && /country/.test(after)) {
      return 'chineseStudyCountry';
    }
    if (/^(?:city|城市)(?:\b|[,，\s]|$)/.test(after) || /city|城市/.test(s)) {
      return 'chineseStudyCity';
    }
    return 'custom';
  }
  if (sectionCtx === 'inconsistent_address') {
    if (/if\s*inconsistent|如不一致|address|地址/.test(s)) return 'address';
    return 'custom';
  }
  if (sectionCtx === 'other') {
    if (
      /(?:填报日期|签署日期|签署时间|申请日期|日期|\bdate\b)/.test(s) &&
      !/birth|\bdob\b|出生|valid|expir|issue|annual\s*income|hobbies|兴趣爱好/.test(s)
    ) {
      return heuristicFieldMap(rawLabel, afterUnit);
    }
    if (/其他语言|other\s*languages?/.test(s)) {
      return 'nativeLanguage';
    }
    return 'custom';
  }
  if (sectionCtx === 'birthplace') {
    if (/^(?:city|城市)(?:\b|[:：\s,，]|$)/.test(after) || /城市|\bcity\b/.test(s)) {
      return 'birthCity';
    }
    if (/^(?:country|国家)(?:\b|[:：\s,，]|$)/.test(after) || /国家|\bcountry\b/.test(s)) {
      return 'birthCountry';
    }
    if (/place\s*of\s*birth|出生地/.test(s)) return 'placeOfBirth';
  }
  if (sectionCtx === 'resume_timeline') {
    const rowIdx = rowHint?.dataRowIdx ?? 0;
    if (rowIdx >= 0 && rowIdx < 5) {
      const n = rowIdx + 1;
      if (/time\s*of\s*learning|learning\s*\/?\s*working|starting\s*and\s*ending|起止时间|在校时间|时间|duration|from\s*\/?\s*to/.test(s)) {
        return `resume${n}Duration`;
      }
      if (/school|company|institution|employer|学校|公司|学习.*单位|工作.*单位/.test(s)) {
        return `resume${n}Institution`;
      }
    }
    if (/time\s*of\s*learning|learning\s*\/?\s*working|school|company|institution|employer|起止时间|学校|公司/.test(s)) {
      return 'clearMask';
    }
  }
  if (sectionCtx === 'work_experience') {
    const rowIdx = rowHint?.dataRowIdx ?? 0;
    const prefix = rowIdx === 0 ? 'workExp1' : rowIdx === 1 ? 'workExp2' : '';
    if (!prefix) return 'clearMask';
    if (/起止时间|time|from\s*\/?\s*to|duration|date|期间/.test(s)) return `${prefix}Duration`;
    if (/工作单位|company|institution|employer|unit|organization/.test(s)) return `${prefix}Company`;
    if (/从事工作|work\s*engaged|business|field|industry|duty/.test(s)) return `${prefix}Work`;
    if (/职务|position|title|post|role/.test(s)) return `${prefix}Position`;
    if (/成绩|获奖|achievement|award/.test(s)) return `${prefix}Achievements`;
    return 'clearMask';
  }
  if (sectionCtx === 'referee') {
    if (/姓名|\bname\b/.test(s)) return 'refereeName';
    if (/nationality|国籍/.test(s)) return 'refereeNationality';
    if (/电话.*邮箱|邮箱.*电话|tel\s*&?\s*e?-?mail|phone.*email/.test(s)) return 'refereeContactCombined';
    if (/机构|inst|org|unit|company|school/.test(s)) return 'refereeInstitution';
    if (/职务|title|relation|position/.test(s)) return 'refereeTitle';
    if (/电话|tel|phone|mobile/.test(s)) return 'refereePhone';
    if (/email|邮箱/.test(s)) return 'refereeEmail';
    if (/address|地址/.test(s)) return 'refereeAddress';
  }
  if (sectionCtx === 'emergency') {
    const isSecond = (rowHint?.dataRowIdx ?? 0) === 1;
    const isExtra = (rowHint?.dataRowIdx ?? 0) >= 2;
    if (isExtra) return 'clearMask';
    const famPrefix = isSecond ? 'mother' : 'father';
    if (/关系|relationship|relation/.test(s)) return isSecond ? 'motherRelation' : 'sponsorRelation';
    if (/性别|\bgender\b|\bsex\b/.test(s)) return isSecond ? 'gender' : 'fatherGender';
    if (/nationality|国籍/.test(s)) return isSecond ? 'motherNationality' : 'fatherNationality';
    if (/电话.*邮箱|邮箱.*电话|tel\s*&?\s*e?-?mail|phone.*email/.test(s)) {
      return `${famPrefix}ContactCombined`;
    }
    if (/email|wechat|邮箱|微信/.test(s)) return `${famPrefix}Email`;
    if (/address|地址|住址/.test(s)) return `${famPrefix}Address`;
    if (/机构|公司|工作|inst|org|unit|company|employer/.test(s)) return `${famPrefix}Organization`;
    if (/职务|职业|position|occup|title/.test(s)) return `${famPrefix}Occupation`;
    if (/电话|tel|phone|mobile/.test(s)) return `${famPrefix}Phone`;
    if (/姓名|\bname\b/.test(s)) return `${famPrefix}Name`;
  }
  if (sectionCtx === 'family') {
    const explicitRole: 'father' | 'mother' | 'spouse' | 'sister' | 'brother' | '' =
      /\b(?:mother|mom)\b|母亲/.test(s)
        ? 'mother'
        : /\b(?:father|dad|sponsor|guardian)\b|父亲/.test(s)
        ? 'father'
        : /\bspouse\b|配偶|丈夫|妻子/.test(s)
        ? 'spouse'
        : /\bsister\b|姐妹|姐姐|妹妹/.test(s)
        ? 'sister'
        : /\bbrother\b|兄弟|哥哥|弟弟/.test(s)
        ? 'brother'
        : '';
    const role = explicitRole || rowHint?.rowRole || '';
    if (role === 'spouse' || role === 'sister' || role === 'brother') {
      if (/姓名|\bname\b/.test(s)) return `${role}Name`;
      if (/年龄|\bage\b/.test(s)) return `${role}Age`;
      if (/工作|学习|单位|company|institution|org|employer/.test(s)) return `${role}Organization`;
      if (/职业|职务|occup|position|job/.test(s)) return `${role}Occupation`;
      if (/电话.*邮箱|邮箱.*电话|tel\s*&?\s*e?-?mail|phone.*email|tel|email|电话|邮箱/.test(s)) {
        return `${role}ContactCombined`;
      }
      return 'clearMask';
    }
    const targetCtx = role === 'mother' ? 'mother' : role === 'father' ? 'father' : '';
    if (targetCtx) {
      return resolveContextualFieldKey(rawLabel, targetCtx, afterUnit, rowHint);
    }
    if (rowHint?.isColumnarDataRow) {
      return 'clearMask';
    }
  }
  if (sectionCtx === 'father') {
    if (
      !/birth|\bdob\b|出生|expir|valid|有效|issue|签发|start|end|开始|结束/.test(s) &&
      /(?:签署日期|签署时间|申请日期|日期(?:\s*\/\s*\bdate\b)?|\bdate\s*\/\s*日期|\bdate\b)\s*(?:[:：]|\([^)]*\))*\s*(?:\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4})?\s*$/i.test(
        s
      )
    ) {
      return heuristicFieldMap('Date / 日期', afterUnit);
    }
    const afterUnitKind = /^(?:年|year\b|\/?\s*y(?:\b|\/|$))/.test(after)
      ? 'year'
      : /^(?:月|month\b|\/?\s*m(?:\b|\/|$))/.test(after)
      ? 'month'
      : /^(?:日|day\b|\/?\s*d(?:\b|\/|$))/.test(after)
      ? 'day'
      : '';
    if (/nationality|国籍/.test(s)) return 'fatherNationality';
    if (/性别|\bgender\b|\bsex\b/.test(s)) return 'fatherGender';
    if (/与申请者的关系|与被监护人的关系|与学生关系|与申请人的关系|relationship|relation/.test(s)) return 'sponsorRelation';
    if (/出生|birth|\bdob(?:\b|\d)/.test(s)) {
      if (afterUnitKind === 'year') return 'fatherDobYear';
      if (afterUnitKind === 'month') return 'fatherDobMonth';
      if (afterUnitKind === 'day') return 'fatherDobDay';
      return 'fatherDob';
    }
    if (/年龄|\bage\b/.test(s)) return 'fatherAge';
    if (
      /(?:given\s*name|first\s*name|护照名|(?:^|[\s/／(（])名(?:\s*\/\s*given|\s*[)）]|\s*$))/.test(s) &&
      !/family\s*name|surname|last\s*name|护照姓|姓名|full\s*name/.test(s)
    ) {
      return 'clearMask';
    }
    if (
      /surname|family\s*name|last\s*name|护照姓|护照姓名|护照用名|name\s*(?:as\s*)?in\s*passport|passport\s*name/.test(
        s
      )
    ) {
      return 'fatherName';
    }
    if (/passport|id\s*(?:card|number|no)|护照|身份证|证件/.test(s)) return 'fatherIdOrPassport';
    if (
      /address\s*(?:&|and|\/)\s*(?:tel|phone|mobile|电话|手机)|(?:tel|phone|mobile|电话|手机)\s*(?:&|and|\/)\s*address|联系方式[\s\S]{0,20}(?:address|tel|phone|地址|电话)/.test(
        s
      )
    ) {
      return 'fatherAddressPhone';
    }
    if (/电话.*邮箱|邮箱.*电话|tel\s*&?\s*e?-?mail|phone.*email/.test(s)) return 'fatherContactCombined';
    if (/email|e-mail|wechat|邮箱|微信/.test(s)) return 'fatherEmail';
    if (/address|地址|住址/.test(s)) return 'fatherAddress';
    if (/occup|\bjob\b|职业|职务|position/.test(s)) return 'fatherOccupation';
    if (/work\s*unit|employer|company|institution|工作单位|工作\/学习单位|公司|单位名称/.test(s)) return 'fatherOrganization';
    if (/tel|phone|mobile|contact(?:\s*(?:info\w*|number|no))?|电话|手机|联系电话/.test(s)) return 'fatherPhone';
    if (/^(?:father|dad|父亲)\s*[:：]?$/i.test(s) || /姓名|\bname\b/.test(s)) return 'fatherName';
  }
  if (sectionCtx === 'mother') {
    if (/关系|relationship|relation/.test(s)) return 'motherRelation';
    if (/nationality|国籍/.test(s)) return 'motherNationality';
    if (/年龄|\bage\b/.test(s)) return 'motherAge';
    if (
      /(?:given\s*name|first\s*name|护照名|(?:^|[\s/／(（])名(?:\s*\/\s*given|\s*[)）]|\s*$))/.test(s) &&
      !/family\s*name|surname|last\s*name|护照姓|姓名|full\s*name/.test(s)
    ) {
      return 'clearMask';
    }
    if (
      /surname|family\s*name|last\s*name|护照姓|护照姓名|护照用名|name\s*(?:as\s*)?in\s*passport|passport\s*name/.test(
        s
      )
    ) {
      return 'motherName';
    }
    if (/passport|id\s*(?:card|number|no)|护照|身份证|证件/.test(s)) return 'motherIdOrPassport';
    if (/出生|birth|\bdob(?:\b|\d)/.test(s)) return 'motherDob';
    if (
      /address\s*(?:&|and|\/)\s*(?:tel|phone|mobile|电话|手机)|(?:tel|phone|mobile|电话|手机)\s*(?:&|and|\/)\s*address|联系方式[\s\S]{0,20}(?:address|tel|phone|地址|电话)/.test(
        s
      )
    ) {
      return 'motherAddressPhone';
    }
    if (/电话.*邮箱|邮箱.*电话|tel\s*&?\s*e?-?mail|phone.*email/.test(s)) return 'motherContactCombined';
    if (/email|e-mail|wechat|邮箱|微信/.test(s)) return 'motherEmail';
    if (/address|地址|住址/.test(s)) return 'motherAddress';
    if (/occup|\bjob\b|职业|职务|position/.test(s)) return 'motherOccupation';
    if (/work\s*unit|employer|company|institution|工作单位|工作\/学习单位|公司|单位名称/.test(s)) return 'motherOrganization';
    if (/tel|phone|mobile|contact(?:\s*(?:info\w*|number|no))?|电话|手机|联系电话/.test(s)) return 'motherPhone';
    if (/^(?:mother|mom|母亲)\s*[:：]?$/i.test(s) || /姓名|\bname\b/.test(s)) return 'motherName';
  }
  if (sectionCtx === 'financial') {
    if (
      !/birth|\bdob\b|出生|expir|valid|有效|issue|签发|start|end|开始|结束/.test(s) &&
      /(?:签署日期|签署时间|申请日期|日期(?:\s*\/\s*\bdate\b)?|\bdate\s*\/\s*日期|\bdate\b)\s*(?:[:：]|\([^)]*\))*\s*(?:\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4})?\s*$/i.test(
        s
      )
    ) {
      return heuristicFieldMap('Date / 日期', afterUnit);
    }
    if (/姓名|\bname\b/.test(s)) return 'financialSupporterName';
    if (/relation|关系/.test(s)) return 'financialSupporterRelation';
    if (/occup|职业|职务|position/.test(s)) return 'financialSupporterOccupation';
    if (/work\s*unit|employer|company|institution|工作单位|机构|公司|单位/.test(s)) {
      return 'financialSupporterWorkUnit';
    }
    if (/tel|phone|mobile|电话|手机|联系电话/.test(s)) return 'financialSupporterPhone';
    if (/email|e-mail|wechat|邮箱|微信/.test(s)) return 'financialSupporterEmail';
    if (/address|地址|住址/.test(s)) return 'financialSupporterAddress';
  }
  if (sectionCtx === 'education') {
    const rowIdx = rowHint?.dataRowIdx ?? 0;
    const rowLabelLower = (rowHint?.rowLabel || '').toLowerCase();
    if (rowHint?.isAscendingEducation) {
      if (rowIdx >= 3) return 'clearMask';
      const ascNum = rowIdx + 1;
      if (/学校|\binstitutions?\b/.test(s)) return `eduAsc${ascNum}Institution`;
      if (/所获学历|所获证书|学位|qualifications?\s*obtained|diploma|certificate/.test(s)) {
        return `eduAsc${ascNum}Diploma`;
      }
      if (/duration|在校期间|在校时间|years\s*attended|from\s*\/?\s*to|start\s*time|end\s*time|开始时间|结束时间/.test(s)) {
        return `eduAsc${ascNum}Duration`;
      }
      return 'clearMask';
    }
    if (/bachelor|undergraduate|本科|master|硕士|doctor|phd|博士|previous\s*study|在华学习/.test(rowLabelLower)) {
      return 'custom';
    }
    if (rowIdx >= 2) {
      return 'clearMask';
    }
    const isJunior = rowIdx === 1 && !/high\s*school|高中|senior/.test(rowLabelLower);
    if (/country\s*where\s*school|所在国家|\bcountry\b|国家/.test(s)) return isJunior ? 'custom' : 'country';
    if (/学校|\binstitutions?\b/.test(s)) return isJunior ? 'juniorHighSchool' : 'seniorHighSchool';
    if (/主修专业|fields?\s*of\s*study|\bmajor\b|学习专业/.test(s)) return isJunior ? 'juniorHighMajor' : 'seniorHighMajor';
    if (/所获学历|所获证书|学位|qualifications?\s*obtained|diploma|certificate/.test(s)) {
      return isJunior ? 'juniorHighStatus' : 'seniorHighDiploma';
    }
    if (/\bgpa\b|绩点/.test(s)) return 'custom';
    if (/学术成就|获奖|achievements?|awards?/.test(s)) return 'educationAchievement';
    if (/duration|在校期间|在校时间|years\s*attended|from\s*\/?\s*to|start\s*time|end\s*time|开始时间|结束时间/.test(s)) {
      const afterUnitKind = /^(?:年|year\b|\/?\s*y(?:\b|\/|$))/.test(after)
        ? 'year'
        : /^(?:月|month\b|\/?\s*m(?:\b|\/|$))/.test(after)
        ? 'month'
        : '';
      if (afterUnitKind && !isJunior) {
        const isEnd = /(?:至|\bto\b)/.test(s);
        return afterUnitKind === 'year'
          ? isEnd
            ? 'seniorHighEndYear'
            : 'seniorHighStartYear'
          : isEnd
          ? 'seniorHighEndMonth'
          : 'seniorHighStartMonth';
      }
      return isJunior ? 'juniorHighDuration' : 'seniorHighDuration';
    }
  }
  if (sectionCtx === 'permanent_address') {
    if (
      /mailing\s*address|present\s*address|permanent\s*(?:residence\s*)?address|录取通知书邮寄地址|邮寄地址|永久居住地址|house\s*number[\s\S]{0,80}zip\s*code|district\s*name[\s\S]{0,60}zip\s*code|zip\s*code\s*and\s*contact\s*person|street\s*name[\s\S]{0,60}city\s*name/.test(
        s
      )
    ) {
      return 'address';
    }
    if (/^(?:city|城市)(?:\b|[,，\s]|$)/.test(after)) return 'addressCity';
    if (/^(?:country|国家)(?:\b|[,，\s]|$)/.test(after)) return 'country';
    if (/^(?:address|addr|地址|住址)/i.test(s) && !/tel|phone|电话/.test(s)) return 'address';
    if (/phone\s*number|tel|电话/.test(s) && !/address|住址|地址/.test(s)) return 'phone';
    if (/email|e-mail|邮箱/.test(s)) return 'email';
    if (/postal|zip|邮编/.test(s)) return 'addressZip';
    if (/province|state|省/.test(s)) return 'addressProvince';
    if (/city|城市/.test(s)) return 'addressCity';
    if (/country|国家/.test(s)) return 'country';
    if (/address|地址/.test(s)) return 'address';
  }
  const key = heuristicFieldMap(rawLabel, afterUnit);
  if (
    key.startsWith('checkbox') ||
    key === 'genderCheckText' ||
    key === 'sponsorGenderCheckText' ||
    key === 'maritalCheckText' ||
    key === 'englishCheckText'
  ) {
    return 'custom';
  }
  return key;
}

export function advanceDocxSectionContext(
  text: string,
  curCtx: string,
  opts?: { isGuangdongTechDocx?: boolean }
): string {
  const s = (text || '').toLowerCase();
  if (
    /申请者基本资料|申请人基本资料|申请人情况|personal\s*information|basic\s*information\s*of\s*the\s*applicant|applicant\s*information|来华学习计划|proposed\s*study\s*in\s*china|(?:二\s*、\s*)?学生信息|student[\u2019']?s?\s*information/.test(
      s
    )
  ) {
    return 'basic';
  }
  if (/chinese\s*embassy\s*\/?\s*consulate|中国驻外使领馆/.test(s)) return 'basic';
  if (/declaration|声明|郑重声明|担保人声明/.test(s)) return 'basic';
  if (/永久通[讯信]地址|permanent\s*address|本国永久住址/.test(s)) return 'permanent_address';
  if (/if\s*inconsistent,\s*please\s*specify|如不一致请写明/.test(s)) return 'inconsistent_address';
  if (
    /resume\b[\s\S]{0,80}(?:high\s*school|learning\/working|school\s*or[\s\S]{0,30}company|starting\s*and\s*ending)|个人简历/.test(
      s
    )
  ) {
    return 'resume_timeline';
  }
  if (
    !/please\s+clarify\s+your\s+work\s+experiences/.test(s) &&
    /工作经历|work\s*experience|employment\s*history|employment\s*record/.test(s)
  ) {
    return 'work_experience';
  }
  if (/受教育情况|教育背景|申请者最后受教育情况|申请人最后受教育情况|education\s*background|educational\s*background/.test(s)) return 'education';
  if (/是否曾在华学习或工作过|studied\s*\/\s*worked\s*in\s*china|是否学过汉语|have\s*you\s*ever\s*studied\s*chinese/.test(s)) return 'china_history';
  if (/推荐人信息|推荐人情况|information\s*of\s*referees|person\s*who\s*recommends|recommender/.test(s)) return 'referee';
  if (/学习期间紧急|紧急事件联系人|紧急联系人|emergency\s*contact|contact\s*in\s*case\s*of\s*emergency/.test(s)) return 'emergency';
  if (/亲属情况|家庭情况|family\s*members|family\s*background|family\s*status|家庭成员/.test(s)) return 'family';
  if (/特长及爱好|special\s*skills\s*or\s*interests|语言能力|language\s*proficiency/.test(s)) return 'other';
  if (
    opts?.isGuangdongTechDocx &&
    /在华事务担保人或机构|the\s*guarantor\s*in\s*china/i.test(s)
  ) {
    return 'financial';
  }
  if (/经济担保人或机构|source\s*of\s*financial\s*support|financial\s*support\s*will\s*be\s*provided/.test(s)) return 'financial';
  if (
    /父亲姓名|father[\u2019']?s\s*name|sponsor\s*information|guardian[\u2019']?s\s*personal\s*information|监护人资料|担保人信息|经济担保人信息|financial\s*supporter|经济担保人|(?:一\s*、\s*)?家长信息|parent[\u2019']?s?\s*information/.test(
      s
    )
  ) {
    return 'father';
  }
  if (/母亲姓名|mother[\u2019']?s\s*name/.test(s)) return 'mother';
  if (/在华监护人信息|in-?china\s*guardian\s*information/.test(s)) return 'other';
  if (/家庭年总收入|annual\s*income|financial\s*information|兴趣爱好|hobbies\s*and\s*interests|申请人保证|i\s*hereby\s*affirm/.test(s)) {
    return 'other';
  }
  if (/语言熟悉程度|申请类别|本科项目|研究生项目|非学历项目|申请来华时间/.test(s)) {
    return 'application';
  }
  return curCtx;
}


export function heuristicFieldMap(rawLabel: string, contextAfter = ''): string {
  // Strip leading checkbox options (e.g. "婚姻状况 Marital status □Married ☑Single 宗教信仰Religion ISLAM")
  // so an earlier unchecked/checked box never shadows the trailing non-checkbox field label.
  const strippedLeadingCb = rawLabel
    .replace(
      /^.*?(?:(?:性别|gender|婚姻状况|marital\s*status|身份|status)\s*[:：]?\s*)?(?:[☐□☑☒✔✓■]\s*[A-Za-z\u4e00-\u9fa50-9/()（）.-]{1,24}\s*)+(?=(?:宗教|religion|国籍|nationality|护照|passport|电话|tel|phone|email|地址|address|出生|birth|姓名|name|职业|occup|学校|inst|diploma|所获证书|在校时间|duration))/i,
      ''
    )
    .trim();
  const s = (strippedLeadingCb || rawLabel).toLowerCase();
  const after = (contextAfter || '').trim().toLowerCase();
  const afterUnit = /^(?:年|year\b|yyyy\b|yy\b|\/?\s*y(?:\b|\/|$))/.test(after)
    ? 'year'
    : /^(?:月|month\b|mm\b|\/?\s*m(?:\b|\/|$))/.test(after)
    ? 'month'
    : /^(?:日|day\b|dd\b|\/?\s*d(?:\b|\/|$))/.test(after)
    ? 'day'
    : '';

  if (
    /photo|picture|portrait|照片/.test(s) &&
    !/handwritten|手写|签名|\bsignature\b/.test(s)
  ) {
    return 'studentPhoto';
  }
  if (/years?\s*old/.test(after) || /student.*age|applicant.*age/.test(s)) {
    return 'studentAge';
  }
  if (/^(?:months?\s*\/\s*years?|months?|years?)(?:\b|$)(?!\s*old\b)/.test(after)) {
    return 'chineseStudyDuration';
  }
  if (/^(?:city|城市)(?:\b|[,，\s]|$)/.test(after)) {
    if (/studied/i.test(s)) return 'chineseStudyCity';
    if (/embassy|consulate|签证|使领馆/i.test(s)) return 'addressCity';
    return 'birthCity';
  }
  if (/^(?:country|国家)(?:\b|[,，\s]|$)/.test(after)) {
    if (/studied/i.test(s)) return 'chineseStudyCountry';
    if (/embassy|consulate|签证|使领馆/i.test(s)) return 'country';
    return 'birthCountry';
  }
  if (/embassy|consulate|使馆|领事馆/.test(s)) {
    return 'custom';
  }
  if (/chinese\s*name|中文名|中文姓名/.test(s)) {
    return 'custom';
  }
  if (/当前学习\/?工作单位|current\s*institution|current\s*school(?:\s*or\s*institution)?|目前所在学校|enrolled\s*\/?\s*employed|present\s*(?:school|institution|work\s*unit)/.test(s)) {
    return 'currentInstitution';
  }

  // Beihang Form #5 (Recommendation for Admission)
  if (
    /pleased\s+to\s+recommend|firmly\s+believe\s+that|we\s+trust\s+that/.test(s) ||
    /has\s+consistently\s+demonstrated|dedication\s+to\s+learning|will\s+excel/.test(`${s} ${after}`)
  ) {
    return 'fullName';
  }
  if (/^,?\s*student\s+of\b/.test(after)) {
    return 'genderTitleCase';
  }
  if (/student\s+of\b/.test(s) && /^[\s,]*passport/i.test(after)) {
    return 'countryTitleCase';
  }

  // Anchored English slash study-date range ("study at ... from YYYY / MM / DD to YYYY / MM / DD")
  const anchoredStudySlashMatch = s.match(
    /(?:study\s+at\b|university\b|study\s*(?:period|duration)\b)[\s\S]{0,80}(\bfrom\b(?:\s*(?:\[___\]|_{2,}|\d{1,4}|\/|\bto\b))*)$/i
  );
  if (anchoredStudySlashMatch) {
    const tail = anchoredStudySlashMatch[1];
    const kwMatches = Array.from(tail.matchAll(/\b(from|to)\b/gi));
    const lastKwMatch = kwMatches[kwMatches.length - 1];
    if (lastKwMatch && lastKwMatch.index !== undefined) {
      const isEnd = lastKwMatch[1].toLowerCase() === 'to';
      const afterLastKw = tail.slice(lastKwMatch.index + lastKwMatch[0].length);
      const slashCount = (afterLastKw.match(/\//g) || []).length;
      if (slashCount === 0) return isEnd ? 'studyEndYear' : 'studyStartYear';
      if (slashCount === 1) return isEnd ? 'studyEndMonth' : 'studyStartMonth';
      if (slashCount >= 2) return isEnd ? 'studyEndDay' : 'studyStartDay';
    }
  }

  // Bilingual Guardianship Letter ("本人 My name is [Father Name] (身份证号/护照号 ID No./ passport: [Father Passport])")
  if (
    /(?:^|[\s\n])本人\s*my\s*name\s*is(?:\s+[a-z .'-]+)?$/i.test(s.trim()) &&
    !/(?:student|applicant|child)\s*(?:'s)?\s*name/i.test(s)
  ) {
    return 'fatherName';
  }
  if (
    /(?:身份证号\s*\/\s*护照号|id\s*no\.?\s*\/\s*passport)\b/i.test(s) &&
    !/(?:student|child|applicant|留学生|学生|子女)/i.test(s)
  ) {
    return 'fatherIdOrPassport';
  }

  // LNPU & Bilingual Guardian Authorization Letter rules
  if (
    /^[)\s,，]*(?:（\s*(?:家长|在华监护人|监护人)姓名|\(\s*(?:parent|guardian)[\u2019']?s\s*name)/i.test(
      after
    ) ||
    (!afterUnit &&
      /(?:本人正式授权|i\s+authorize)\s*(?:[a-z\s.'-]{0,40})?$/i.test(s) &&
      !/（\s*学生姓名|\(\s*student[\u2019']?s\s*name|我的子女|my\s+child/i.test(after))
  ) {
    return 'fatherName';
  }
  if (
    /^[)\s,，]*(?:（\s*学生姓名|\(\s*student[\u2019']?s\s*name)/i.test(after) ||
    (!afterUnit && /(?:我的子女|send\s+my\s+child)\s*(?:[a-z\s.'-]{0,40})?$/i.test(s))
  ) {
    return 'fullName';
  }

  // Beihang Form #4 Part 1 (Guardian's Guarantee Letter) & Form #1 (Financial Guarantor Declaration)
  if (/（国籍）|\(nationality\)/.test(after)) {
    return 'nationality';
  }
  if (/（姓名）|\(name\)/.test(after) || (/留学生\b/.test(s) && /在华事务监护人/.test(after))) {
    return 'fullName';
  }
  if (/guardian\s+for\s+the\b/.test(s)) {
    return 'fullName';
  }
  if (/mr\.?\s*\/?\s*miss\b/i.test(s) && !/applicant|student\s*name/.test(s)) {
    return 'fatherName';
  }
  if (/^[,，\s]*(?:do\s+hereby\s+declare|特此声明|郑重声明)/.test(after)) {
    return 'fatherName';
  }
  if (
    /as\s+the\s+sponsor\s+of|act\s+as\s+sponsor\s+for|担任.*?的?(?:经济)?担保人|作为申请人.*?的?担保人/.test(
      s
    ) ||
    (/作为/.test(s) && /的?(?:经济)?担保人/.test(after))
  ) {
    return 'fullName';
  }
  if (/(?:^|[.\s])i\s*,/i.test(s) && !/sponsor\s+(?:of|for)/.test(s)) {
    return 'fatherName';
  }

  if (
    !afterUnit &&
    /passport\s*(no|num|#)|护照号|身份证号\/护照号|身份证件类型及号码|type\s*(?:&|and)\s*no\.?\s*of\s*identity\s*document|identity\s*document/.test(
      s
    )
  ) {
    const lastParentIdx = Math.max(
      s.lastIndexOf('家长'),
      s.lastIndexOf('监护'),
      s.lastIndexOf('父亲'),
      s.lastIndexOf('parent'),
      s.lastIndexOf('guardian'),
      s.lastIndexOf('father'),
      s.lastIndexOf('sponsor')
    );
    const lastStudentIdx = Math.max(
      s.lastIndexOf('学生'),
      s.lastIndexOf('子女'),
      s.lastIndexOf('student'),
      s.lastIndexOf('child'),
      s.lastIndexOf('applicant')
    );
    if (lastParentIdx > lastStudentIdx && lastParentIdx >= 0) {
      return 'fatherIdOrPassport';
    }
    return 'passportNumber';
  }
  const isFullDateFormatLabel =
    /(?:yyyy\s*[-/.]\s*mm\s*[-/.]\s*dd|dd\s*[-/.]\s*mm\s*[-/.]\s*yyyy|年\s*[-/.]\s*月\s*[-/.]\s*日|年\s*\/\s*月\s*\/\s*日|year\s*[-/.]\s*month\s*[-/.]\s*day)/.test(
      s
    );
  if (
    (!isFullDateFormatLabel || Boolean(afterUnit)) &&
    (/(issue\s*date|签发日期|date\s*of\s*issue).*year/.test(s) ||
      (/(issue\s*date|签发日期|date\s*of\s*issue)/.test(s) && afterUnit === 'year'))
  ) {
    return 'passportIssueYear';
  }
  if (
    (!isFullDateFormatLabel || Boolean(afterUnit)) &&
    (/(issue\s*date|签发日期|date\s*of\s*issue).*month/.test(s) ||
      (/(issue\s*date|签发日期|date\s*of\s*issue)/.test(s) && afterUnit === 'month'))
  ) {
    return 'passportIssueMonth';
  }
  if (
    (!isFullDateFormatLabel || Boolean(afterUnit)) &&
    (/(issue\s*date|签发日期|date\s*of\s*issue).*day/.test(s) ||
      (/(issue\s*date|签发日期|date\s*of\s*issue)/.test(s) && afterUnit === 'day'))
  ) {
    return 'passportIssueDay';
  }
  if (/issue\s*date|签发日期|date\s*of\s*issue/.test(s)) return 'passportIssueDate';
  if (
    (!isFullDateFormatLabel || Boolean(afterUnit)) &&
    (/(expir|valid\s*(until|to)|有效期).*year|有效期.*年(?!\s*[-/.]?\s*月)/.test(s) ||
      (/(expir|valid\s*(until|to)|有效期)/.test(s) && afterUnit === 'year'))
  ) {
    return 'passportExpiryYear';
  }
  if (
    (!isFullDateFormatLabel || Boolean(afterUnit)) &&
    (/(expir|valid\s*(until|to)|有效期).*month|有效期.*月(?!\s*[-/.]?\s*日)/.test(s) ||
      (/(expir|valid\s*(until|to)|有效期)/.test(s) && afterUnit === 'month'))
  ) {
    return 'passportExpiryMonth';
  }
  if (
    (!isFullDateFormatLabel || Boolean(afterUnit)) &&
    (/(expir|valid\s*(until|to)|有效期).*day|有效期.*日/.test(s) ||
      (/(expir|valid\s*(until|to)|有效期)/.test(s) && afterUnit === 'day'))
  ) {
    return 'passportExpiryDay';
  }
  if (/expir|valid\s*(until|to)|有效期/.test(s)) return 'passportExpiryDate';
  if (/given\s*name|first\s*name|\b名\b|名\s*\/\s*given/.test(s) && !/family\s*name|surname/.test(s.slice(-24))) {
    return 'givenName';
  }
  if (/surname|family\s*name|last\s*name|\b姓\b|姓\s*\/\s*surname/.test(s)) return 'surname';
  if (/given\s*name|first\s*name|\b名\b/.test(s)) return 'givenName';
  if (/sponsor.*relation|relationship.*to.*applicant|relation.*to.*student|与申请者的关系|与被监护人的关系|与学生关系|financial\s*support.*provided|support\s*will\s*be\s*provided\s*by/.test(s)) {
    return 'sponsorRelation';
  }
  if (/full\s*name\s*of\s*sponsor|sponsor.*name|经济担保人/.test(s)) return 'fatherName';
  if (/father.*name|父亲.*姓名/.test(s)) return 'fatherName';
  if (/father.*age|父亲.*年龄/.test(s)) return 'fatherAge';
  if (/father.*(occup|job|work)|sponsor.*occup|父亲.*职业/.test(s)) return 'fatherOccupation';
  if (/father.*(org|comp|unit|employer)|sponsor.*comp|父亲.*单位/.test(s)) return 'fatherOrganization';
  if (
    (!isFullDateFormatLabel || Boolean(afterUnit)) &&
    (/father.*(dob|birth).*year|父亲.*出生.*年(?!\s*[-/.]?\s*月)/.test(s) ||
      (/father.*(dob|birth)|父亲.*出生/.test(s) && afterUnit === 'year'))
  ) {
    return 'fatherDobYear';
  }
  if (
    (!isFullDateFormatLabel || Boolean(afterUnit)) &&
    (/father.*(dob|birth).*month|父亲.*出生.*月(?!\s*[-/.]?\s*日)/.test(s) ||
      (/father.*(dob|birth)|父亲.*出生/.test(s) && afterUnit === 'month'))
  ) {
    return 'fatherDobMonth';
  }
  if (
    (!isFullDateFormatLabel || Boolean(afterUnit)) &&
    (/father.*(dob|birth).*day|父亲.*出生.*日/.test(s) ||
      (/father.*(dob|birth)|父亲.*出生/.test(s) && afterUnit === 'day'))
  ) {
    return 'fatherDobDay';
  }
  if (/father.*(dob|birth)|父亲.*出生/.test(s)) return 'fatherDob';
  if (/father.*(phone|contact|tel|mobile)|父亲.*电话/.test(s)) return 'fatherPhone';
  if (/father.*(email|wechat|邮箱|微信)|父亲.*(邮箱|微信)/.test(s)) return 'fatherEmail';
  if (/father.*(address|地址|住址)|父亲.*(地址|住址)/.test(s)) return 'fatherAddress';
  if (/father.*(id|pass)|父亲.*(证件|护照)/.test(s)) return 'fatherIdOrPassport';
  if (/mother.*(relation|关系)|母亲.*关系/.test(s)) return 'motherRelation';
  if (/mother.*name|母亲.*姓名/.test(s)) return 'motherName';
  if (/mother.*age|母亲.*年龄/.test(s)) return 'motherAge';
  if (/mother.*(occup|job|work)|母亲.*职业/.test(s)) return 'motherOccupation';
  if (/mother.*(org|comp|unit|employer)|母亲.*单位/.test(s)) return 'motherOrganization';
  if (/mother.*(dob|birth)|母亲.*出生/.test(s)) return 'motherDob';
  if (/mother.*(phone|contact|tel|mobile)|母亲.*电话/.test(s)) return 'motherPhone';
  if (/mother.*(email|wechat|邮箱|微信)|母亲.*(邮箱|微信)/.test(s)) return 'motherEmail';
  if (/mother.*(address|地址|住址)|母亲.*(地址|住址)/.test(s)) return 'motherAddress';
  if (/mother.*(id|pass)|母亲.*(证件|护照)/.test(s)) return 'motherIdOrPassport';
  if (/emergency\s*contact|紧急联系人/.test(s)) {
    if (/relationship|relation|关系/.test(s)) return 'sponsorRelation';
    if (/tel|phone|mobile|电话/.test(s)) return 'fatherPhone';
    if (/email|wechat|邮箱|微信/.test(s)) return 'fatherEmail';
    if (/address|地址/.test(s)) return 'fatherAddress';
    return 'fatherName';
  }
  if (
    /(?:time|date)\s*of\s*(?:ab|ob)taining\s*(?:the\s*)?final\s*degree|graduation\s*date|毕业时间|获得最终学历时间/.test(
      s
    )
  ) {
    return 'finalDegreeDate';
  }
  if (/最高学历|最后学历|highest\s*academic\s*degree|academic\s*degree\s*obtained|\bfinal\s*degree\b/.test(s)) return 'seniorHighStatus';
  if (/applying.*major|anticipated\s*major|intended\s*major|major\s*applied|拟学专业|申请专业|来校学习专业|field\s*of\s*study\s*in\b|major\s*of\s*study|学习专业/.test(s)) {
    return 'targetMajor';
  }
  const studyKwMatch = s.match(/(?:计划学习时间|study\s*duration|study\s*period|学习期限|学习时间)/i);
  if (studyKwMatch && afterUnit) {
    const toMatches = Array.from(
      s.matchAll(/(?:至|\bto\b(?!\s+(?:study|send|attend|be|go|apply)\b))/gi)
    );
    const fromMatches = Array.from(s.matchAll(/(?:自|\bfrom\b)/gi));
    const lastToIdx = toMatches.length > 0 ? (toMatches[toMatches.length - 1].index ?? -1) : -1;
    const lastFromIdx =
      fromMatches.length > 0 ? (fromMatches[fromMatches.length - 1].index ?? -1) : -1;
    const isEnd = lastToIdx > lastFromIdx && lastToIdx >= 0;
    if (afterUnit === 'year') return isEnd ? 'studyEndYear' : 'studyStartYear';
    if (afterUnit === 'month') return isEnd ? 'studyEndMonth' : 'studyStartMonth';
    if (afterUnit === 'day') return isEnd ? 'studyEndDay' : 'studyStartDay';
  }
  if (/(?:study\s+at\b|university\b|study\s*(?:period|duration)\b)[\s\S]*\bfrom\b/i.test(s)) {
    const kwMatches = Array.from(s.matchAll(/\b(from|to)\b/gi));
    const lastKwMatch = kwMatches[kwMatches.length - 1];
    if (lastKwMatch && lastKwMatch.index !== undefined) {
      const isEnd = lastKwMatch[1].toLowerCase() === 'to';
      const afterLastKw = s.slice(lastKwMatch.index + lastKwMatch[0].length);
      const slashCount = (afterLastKw.match(/\//g) || []).length;
      if (slashCount === 0) return isEnd ? 'studyEndYear' : 'studyStartYear';
      if (slashCount === 1) return isEnd ? 'studyEndMonth' : 'studyStartMonth';
      if (slashCount >= 2) return isEnd ? 'studyEndDay' : 'studyStartDay';
    }
  }
  if (/(?:study\s*period|学习期限).*from(?:[^a-z]|$)/.test(s)) return 'studyStartMmYyyy';
  if (/(?:study\s*period|学习期限).*to(?:[^a-z]|$)/.test(s)) return 'studyEndMmYyyy';
  if (/junior.*(school|univ|inst)|初中/.test(s)) return 'juniorHighSchool';
  if (/junior.*(dur|date|period|from|to)/.test(s)) return 'juniorHighDuration';
  if (/junior.*(major|subj)/.test(s)) return 'juniorHighMajor';
  if (/senior.*(school|univ|inst)|high\s*school|高中|毕业学校|school\s*(name|affiliated)|学习单位/.test(s)) {
    return 'seniorHighSchool';
  }
  if (/(?:senior.*(dur|date|period)|在校时间|dates\s*of\s*attendance)/.test(s) && afterUnit) {
    const isEnd = /(?:至|\bto\b)/.test(s);
    if (afterUnit === 'year') return isEnd ? 'seniorHighEndYear' : 'seniorHighStartYear';
    if (afterUnit === 'month') return isEnd ? 'seniorHighEndMonth' : 'seniorHighStartMonth';
  }
  if (/senior.*(dur|date|period)|在校时间|dates\s*of\s*attendance/.test(s)) return 'seniorHighDuration';
  if (/senior.*(major|subj)|certificate\s*or\s*diploma/.test(s)) return 'seniorHighStatus';
  if (/^(?:城市\s*\/\s*city|城市|city)(?:\s*[:：]|\s+[a-z\u4e00-\u9fa5 .'-]+)?$/i.test(s.trim()) && !/address|地址|住址|embassy|consulate|使领馆/.test(s)) {
    return 'birthCity';
  }
  if (/^(?:国家\s*\/\s*country|国家|country)(?:\s*[:：]|\s+[a-z\u4e00-\u9fa5 .'-]+)?$/i.test(s.trim()) && !/address|地址|住址|embassy|consulate|使领馆/.test(s)) {
    return 'birthCountry';
  }
  if (/place\s*of\s*birth|birth\s*place|出生地/.test(s)) return 'placeOfBirth';
  if (/date\s*of\s*birth.*dd[-/.]mm[-/.]yyyy|出生日期\s*[（(]\s*日[-/.]月[-/.]年\s*[)）]/.test(s)) {
    return 'dobDmy';
  }
  if (
    afterUnit &&
    /(?:date\s*of\s*birth|\bdob\b|出生)/.test(s) &&
    !/expir|valid|有效|issue|签发|start|end|开始|结束|study|学习|填报日期|签署日期|签署时间|申请日期/.test(s)
  ) {
    if (afterUnit === 'year') return 'dobYear';
    if (afterUnit === 'month') return 'dobMonth';
    if (afterUnit === 'day') return 'dobDay';
  }
  if (
    (!isFullDateFormatLabel || Boolean(afterUnit)) &&
    (/(date\s*of\s*birth|dob|出生).*year|\b年\/year/.test(s) ||
      (/(date\s*of\s*birth|dob|出生)/.test(s) && afterUnit === 'year'))
  ) {
    return 'dobYear';
  }
  if (
    (!isFullDateFormatLabel || Boolean(afterUnit)) &&
    (/(date\s*of\s*birth|dob|出生).*month|\b月\/month/.test(s) ||
      (/(date\s*of\s*birth|dob|出生)/.test(s) && afterUnit === 'month'))
  ) {
    return 'dobMonth';
  }
  if (
    (!isFullDateFormatLabel || Boolean(afterUnit)) &&
    (/(date\s*of\s*birth|dob|出生).*day|\b日\/day/.test(s) ||
      (/(date\s*of\s*birth|dob|出生)/.test(s) && afterUnit === 'day'))
  ) {
    return 'dobDay';
  }
  if (/date\s*of\s*birth|birth\s*date|dob|出生日期/.test(s)) return 'dateOfBirth';
  if (
    !/birth|\bdob\b|出生|expir|valid|有效|issue|签发|start|end|开始|结束/.test(s) &&
    (/(?:填报日期|签署日期|签署时间|申请日期|日期(?:\s*\/\s*\bdate\b)?|\bdate\b)\s*(?:[:：]|[（(]\s*date\s*[)）])*$/i.test(s.trim()) ||
      /^(?:填报日期|签署日期|签署时间|申请日期|日期(?:\s*\/\s*\bdate\b)?|\bdate\b)\s*(?:[:：]|[（(]\s*date\s*[)）])*(?:\s+(?:\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}|\d{4}\s*\/\s*y.*|\d{2,4}))?$/i.test(
        s.trim()
      ) ||
      /(?:^|\s|signature\s*[:：]?\s*)(?:填报日期|签署日期|签署时间|申请日期|日期(?:\s*\/\s*\bdate\b)?)\s*(?:date\b|[（(]\s*date\s*[)）])?\s*[:：]*(?:\s*(?:\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}|\d{4}\s*\/\s*y.*|\d{2,4}))?$/i.test(
        s.trim()
      ) ||
      (/(?:fill\w*\s*date|填报日期)\s*[（(]?\s*date\s*[)）]?/i.test(s) &&
        /(?:yy|mm|dd|年|月|日)/.test(after)) ||
      (/(?:日期\s*\/\s*\bdate\b|申请日期)/i.test(s) &&
        /(?:applicant[\u2019']?s?\s*signature|申请人签[字名])/i.test(s)))
  ) {
    if (/^\d{4}\s*\/\s*y\s+\d{1,2}\s*\/\s*m/i.test(after)) return 'todayYmdSpacedUnits';
    if (/^\d{2}\/\d{2}\/\d{4}$/.test(after)) return 'todayDmy';
    if (/^\d{4}\/\d{2}\/\d{2}$/.test(after)) return 'todayYmdSlash';
    if (afterUnit === 'year') return 'todayYear';
    if (afterUnit === 'month') return 'todayMonth';
    if (afterUnit === 'day') return 'todayDay';
    return 'todayDate';
  }
  if (/native\s*language|official\s*language|母语|官方语言|other\s*languages?|其他语言/.test(s)) return 'nativeLanguage';
  if (/nationality|citizenship|国籍/.test(s)) return 'nationality';
  if (/if\s*inconsistent[\s\S]{0,20}specify|如不一致请写明/.test(s)) return 'address';
  if (/教派|\bsect\b/.test(s)) return 'custom';
  if (/religion|宗教/.test(s)) return 'religion';
  if (/marital|婚姻/.test(s) && !/[☐□☑☒✔✓]/.test(s)) return 'maritalStatus';
  if (/(?:checkbox|[□☐☑✔✓]).*female|女\/female/.test(s)) return 'checkboxFemale';
  if (/(?:checkbox|[□☐☑✔✓]).*male|男\/male/.test(s)) return 'checkboxMale';
  if (/(?:checkbox|[□☐☑✔✓]).*single|未婚/.test(s)) return 'checkboxSingle';
  if (/(?:checkbox|[□☐☑✔✓]).*married|已婚/.test(s)) return 'checkboxMarried';
  if (/(?:checkbox|[□☐☑✔✓]).*(bachelor|undergraduate|本科)/.test(s)) return 'checkboxBachelor';
  if (/(?:checkbox|[□☐☑✔✓]).*(master|硕士)/.test(s)) return 'checkboxMaster';
  if (/(?:checkbox|[□☐☑✔✓]).*(phd|doctor|博士)/.test(s)) return 'checkboxPhd';
  if (/gender|sex|性别/.test(s)) return 'gender';
  if (/english\s*level|english\s*proficiency\s*level|英语水平/.test(s) && !/[☐□☑☒✔✓]/.test(s)) {
    return 'englishLevel';
  }
  if (/marital|婚姻/.test(s)) return 'maritalStatus';
  if (/occupation|current\s*job|职业|身份/.test(s)) return 'currentOccupation';
  if (/drug\s*taking|history\s*of\s*drug|吸毒/.test(s)) return 'drugHistory';
  if (/physical\s*status|physical\s*condition|health\s*status|health\s*condition|健康状况|身体状况/.test(s)) return 'physicalStatus';
  if (/referee|recommender|recommend.*person|推荐人/.test(s)) {
    if (/nationality|国籍/.test(s)) return 'refereeNationality';
    if (/电话.*邮箱|邮箱.*电话|tel\s*&?\s*e?-?mail/.test(s)) return 'refereeContactCombined';
    if (/inst|org|unit|school|company|单位|学校|机构/.test(s)) return 'refereeInstitution';
    if (/title|relation|position|职务|关系/.test(s)) return 'refereeTitle';
    if (/phone|tel|mobile|电话/.test(s)) return 'refereePhone';
    if (/email|e-mail|邮箱/.test(s)) return 'refereeEmail';
    if (/address|地址/.test(s)) return 'refereeAddress';
    return 'refereeName';
  }
  if (/financial\s*(support|sponsor)|source\s*of\s*financial|经费来源|经济担保/.test(s)) {
    if (/relation|关系/.test(s)) return 'financialSupporterRelation';
    if (/occup|job|职业/.test(s)) return 'financialSupporterOccupation';
    if (/work\s*unit|employer|org|company|单位/.test(s)) return 'financialSupporterWorkUnit';
    if (/phone|tel|mobile|电话/.test(s)) return 'financialSupporterPhone';
    if (/email|e-mail|邮箱/.test(s)) return 'financialSupporterEmail';
    if (/address|地址/.test(s)) return 'financialSupporterAddress';
    return 'financialSupporterName';
  }
  if (/diploma\s*received|certificate\s*obtained|所获证书|毕业证书/.test(s)) return 'seniorHighDiploma';
  if (
    /mailing\s*address|present\s*address|permanent\s*(?:residence\s*)?address|录取通知书邮寄地址|邮寄地址|永久居住地址|house\s*number[\s\S]{0,80}zip\s*code|district\s*name[\s\S]{0,60}zip\s*code|zip\s*code\s*and\s*contact\s*person|street\s*name[\s\S]{0,60}city\s*name/.test(
      s
    )
  ) {
    return 'address';
  }
  if (/email|e-mail|邮箱|电子邮件/.test(s)) return 'email';
  if (/^(?:tel|phone|mobile|电话)\s*[:：]?$/i.test(s.trim())) return 'phone';
  if (/^(?:address|addr|地址|住址)\s*[:：]?$/i.test(s.trim())) return 'address';
  if (/address|residence|家庭地址|住址|通信地址|联系地址|永久通信地址|邮寄地址/.test(s)) return 'address';
  if (
    /phone|mobile|tel|电话|手机|联系方式/.test(s) ||
    (/(?:cell-?\s*phone|手机|\btel\b|\bphone\b|\bmobile\b)[\s\S]{0,40}\(\s*country\s*code\s*\)|\(\s*country\s*code\s*\)/.test(
      s
    ) &&
      (/^\+?\d/.test(after) || /cell|phone|mobile|tel|手机|电话/.test(s)))
  ) {
    return 'phone';
  }
  if (/province|state|省/.test(s)) return 'addressProvince';
  if (/zip|postal|邮编/.test(s)) return 'addressZip';
  if (/city|城市/.test(s)) return 'addressCity';
  if (/身份证件类型及号码|type\s*&\s*no\.?\s*of\s*identity\s*document/.test(s)) return 'passportNumber';
  if (/承诺人姓名|full\s*name\s*\(\s*as\s*in\s*your\s*passport\s*\)|name\s*as\s*(?:shown\s*)?(?:in|on)\s*(?:your\s*)?passport/.test(s) && !/签名|signature/.test(s)) {
    return 'fullName';
  }
  if (/applying.*univ|university|school\s*applied|申请院校|申请学院/.test(s)) return 'targetUniversity';
  if (/full\s*(?:english\s*)?name|english\s*name|applicant\s*name|name\s*as\s*in\s*passport|承诺人姓名|姓名|护照用名|^name\b/.test(s)) return 'fullName';
  if (/country|国家/.test(s) && !/country\s*code/.test(s)) return 'country';
  return 'custom';
}


export const CATALOG_PROMPT_LIST = OFFLINE_FORM_FIELD_OPTIONS.map(
  (o) => `- "${o.key}": ${o.label} (${o.group})`
).join('\n');


export async function analyzeOfflineFormSlotsWithAI(params: {
  fileFormat: OfflineFormFormat;
  fileBuffer: Buffer;
  mimeType: string;
  fileName: string;
  slots: OfflineFormSlot[];
  docxPlainText?: string;
  fillPrompt?: string;
}): Promise<OfflineFormSlot[]> {
  if (params.slots.length === 0) return [];

  const slotDescriptors = params.slots.map((s) => ({
    id: s.id,
    page: s.page,
    xPct: Number(s.xPct.toFixed(1)),
    yPct: Number(s.yPct.toFixed(1)),
    wPct: Number(s.wPct.toFixed(1)),
    hPct: Number(s.hPct.toFixed(1)),
    docxLocator: s.docxLocator || '',
    docxTargetText: s.docxTargetText || '',
    docxLabelPrefix: s.docxLabelPrefix || '',
    currentHint: s.detectedLabel || '',
    suggestedKey: s.mappedFieldKey || '',
  }));

  const userInstructionsBlock = params.fillPrompt?.trim()
    ? `\nMANDATORY USER FILLING PROMPT (Follow these exact instructions with highest priority when mapping fields, choosing keys, and setting formatHint/detectedLabel):\n"""\n${params.fillPrompt.trim()}\n"""\n`
    : '';

  const isDocx = params.fileFormat === 'docx';
  const promptText = `You are analyzing a University Offline Application Form ("${params.fileName}").
The user has highlighted/marked specific spots, boxes, or cells where student portfolio information must be inserted or replaced.
${userInstructionsBlock}
Your task: For EACH slot below, inspect the form right BEFORE, ABOVE, or AROUND that spot (whether in English, Chinese, or bilingual) to determine what title/field the form is asking for (for example: Name, Passport Number, Gender, Religion, Date of Birth, Father's Name, Senior High School, etc.), and map it to the best canonical key from this catalog:

${CATALOG_PROMPT_LIST}

Slots to analyze:
${JSON.stringify(slotDescriptors, null, 2)}

Rules (PERMANENT SYSTEM RULES FOR ALL NEWLY UPLOADED & ANALYZED FORMS):
- For PDF/Image coordinates: xPct/yPct is the TOP-LEFT corner in percentage (0-100 across width/height). Look immediately to the LEFT of (xPct, yPct) or ABOVE (xPct, yPct) — or at table column headers above that column (like Education History or Family Members rows) — to understand what data belongs inside that highlighted box!
- For DOCX locators (e.g. t:0:r:2:c:1, t:0:r:2:c:1:p:1, or p:14): look at the cell to the left, row context, or column header above it in the document structure.
- DATE FIELDS (PERMANENT RULE): ALWAYS split Date of Birth, Valid Until / Passport Expiry, and Study Duration into Year, Month, Day slots matching exact template units (e.g. "月/日/年" or "Month/Day/Year")${isDocx ? ' using "__BEFORE_UNIT__:月#1", "__BEFORE_UNIT__:日#1", "__BEFORE_UNIT__:年#1"' : ''}. NEVER dump a single YYYY-MM-DD into a split Month/Day/Year cell!
- LNPU (Liaoning Petrochemical University / 辽宁石油化工大学) GUARDIAN LETTER & TABLES: Page 1 parent/guardian name & ID/passport map to "fatherName" / "fatherIdOrPassport", Nationality -> "nationality", child/student name & passport -> "fullName" / "passportNumber", study period dates -> "studyStartYear"/"studyStartMonth"/"studyStartDay" and "studyEndYear"/"studyEndMonth"/"studyEndDay". Page 2 "签署日期 Date" -> "todayDate", Section I "一、家长信息 Parent Information" maps Name/Passport/Gender/Nationality/Relation/Phone/Email/Address -> "fatherName"/"fatherIdOrPassport"/"fatherGender"/"fatherNationality"/"sponsorRelation"/"fatherPhone"/"fatherEmail"/"fatherAddress", Section II "二、学生信息 Student Information" maps Name/Passport/DOB/Gender -> "fullName"/"passportNumber"/"dateOfBirth"/"gender".
- EMERGENCY CONTACT & SPONSOR (PERMANENT RULE): NEVER map Emergency Contact ("紧急联系人") or Sponsor to refereeName / refereeTitle (MALISHAEDU/AGENT). Always map Emergency Contact Name -> "fatherName", Relationship -> "sponsorRelation", Tel -> "fatherPhone", Email/WeChat -> "fatherEmail".
- ACADEMIC DEGREE, MAILING ADDRESS & STATIC FOOTERS (PERMANENT RULE): Map "Highest Academic Degree Obtained / 最后学历" -> "seniorHighStatus", "Mailing Address / 邮寄地址" -> "address", "Native Language / 母语" -> "nativeLanguage". Leave "教派(sect)" and static university emails/websites ("admissions@", ".edu.cn", "Website:") unmapped/skipped.
- CHECKBOXES (PERMANENT RULE): Do NOT auto-check or modify checkboxes (☐/☑) unless explicitly instructed in MANDATORY USER FILLING PROMPT — skip checkbox slots cleanly.
${isDocx ? `- IMPORTANT FOR WORD (.docx) IN-PLACE TYPING: If a cell/paragraph contains BOTH a static printed label AND an old/sample student value (e.g. "姓(Family name)：PAULA" or "Anticipated major: Computer Science"), ALWAYS preserve the printed label in "docxLabelPrefix" and put ONLY the old sample value in "docxTargetText" with "docxReplaceMode": "replace_after_label".
- For "[___]" underlined tab/space blanks, keep "docxLabelPrefix" right before the blank and "docxTargetText": "__UNDERLINE_BLANK__#N" with "docxReplaceMode": "replace_sample".
- PHOTO BOXES (PERMANENT RULE): For "(PHOTO_BOX_VMERGE)", "(HAS_EMBEDDED_PHOTO)", "[FLOATING_PHOTO_FRAME]", or "Photo/照片" cells, map to "studentPhoto" and set "docxReplaceMode": "photo". NEVER write text like surname into "(VMERGE_CONT)" or the photo box!` : '- PHOTO BOXES (PERMANENT RULE): Map top-right/portrait photo frame slots cleanly to "studentPhoto".'}
- If the user prompt specifies custom rules or fixed text for a slot, or if a box asks for something combined/custom not matching a single key, use "custom" and describe clearly in detectedLabel what is requested per the user's prompt.
- Return STRICT JSON ONLY:
{
  "analyzed": [
    {
      "id": "<exact slot id>",
      "detectedLabel": "<exact short label/title from the form in English, e.g. 'Passport Number (护照号码)'>",
      "mappedFieldKey": "<one key from the catalog>",
      "docxTargetText": "<optional exact old/sample text inside that slot to erase>",
      "docxLabelPrefix": "<optional exact static label prefix to preserve untouched>",
      "docxReplaceMode": "<optional: 'auto' | 'replace_after_label' | 'replace_sample' | 'checkbox' | 'photo' | 'clear'>",
      "formatHint": "<optional e.g. 'uppercase' | 'date_ymd' | 'normal'>",
      "confidence": 0.95
    }
  ]
}`;

  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
  if (params.fileFormat === 'docx') {
    parts.push({
      text: `${promptText}\n\n--- DOCX Form Structure & Text ---\n${(params.docxPlainText || '').slice(0, 26000)}`,
    });
  } else {
    const normalizedMime =
      params.mimeType === 'image/jpg'
        ? 'image/jpeg'
        : params.mimeType || (params.fileFormat === 'pdf' ? 'application/pdf' : 'image/png');
    parts.push({ text: promptText });
    parts.push({
      inlineData: {
        mimeType: normalizedMime,
        data: params.fileBuffer.toString('base64'),
      },
    });
  }

  let rawText = '';
  try {
    rawText = await callGeminiJsonWithQuotaFallback(parts, `analyze_${params.fileName}`);
  } catch (err) {
    if (isGeminiSkippableError(err)) {
      return params.slots;
    }
    throw err;
  }

  const parsed = safeParseJson<{
    analyzed?: Array<{
      id: string;
      detectedLabel?: string;
      mappedFieldKey?: string;
      docxTargetText?: string;
      docxLabelPrefix?: string;
      docxReplaceMode?: OfflineFormSlot['docxReplaceMode'];
      formatHint?: string;
      confidence?: number;
    }>;
  }>(rawText, {});

  const byId = new Map((parsed.analyzed || []).map((a) => [a.id, a]));
  const mappedSlots = params.slots.map((slot) => {
    const match = byId.get(slot.id);
    if (!match) return slot;
    const key =
      match.mappedFieldKey && VALID_FIELD_KEYS.has(match.mappedFieldKey)
        ? match.mappedFieldKey
        : heuristicFieldMap(match.detectedLabel || slot.detectedLabel);
    return {
      ...slot,
      detectedLabel: match.detectedLabel?.trim() || slot.detectedLabel,
      mappedFieldKey: key,
      docxTargetText: match.docxTargetText?.trim() || slot.docxTargetText,
      docxLabelPrefix: match.docxLabelPrefix?.trim() || slot.docxLabelPrefix,
      docxReplaceMode: match.docxReplaceMode || slot.docxReplaceMode,
      formatHint: match.formatHint || slot.formatHint || 'normal',
      confidence: typeof match.confidence === 'number' ? match.confidence : 0.9,
    };
  });
  return applyPermanentOfflineFormRulesToSlots(mappedSlots, params.fillPrompt);
}

export function applyPermanentOfflineFormRulesToSlots(
  slots: OfflineFormSlot[],
  fillPrompt?: string,
  formMeta?: UniversityFormMeta
): OfflineFormSlot[] {
  const allowCheckboxes = Boolean(
    fillPrompt && /(?:checkbox|check\s*box|tick\b|☑|打勾|勾选)/i.test(fillPrompt)
  );
  const out: OfflineFormSlot[] = [];
  for (const s of slots) {
    const labelText = `${s.detectedLabel || ''} ${s.docxLabelPrefix || ''} ${s.docxTargetText || ''}`;
    if (isUniversityStaticContactText(labelText)) continue;
    // Rule 3: Skip 教派(sect) unless explicitly mapped to religion
    if (/(?:\bsect\b|教派)/i.test(labelText) && !/religion|宗教/i.test(labelText)) {
      continue;
    }
    // Never insert passport portrait into handwritten signature boxes
    if (
      (s.mappedFieldKey === 'studentPhoto' || s.docxReplaceMode === 'photo') &&
      /(?:handwritten\s*signature|手写签名|签名照片|签名扫描|insert\s+the\s+pic\s+of\s+the\s+applicant['’]?s\s+handwritten\s+signature)/i.test(
        labelText
      )
    ) {
      continue;
    }
    // Never map Consulate / Embassy fields to student fullName/email/phone
    if (
      /(?:consulate|embassy|使馆|领事馆)/i.test(s.detectedLabel || '') &&
      !/(?:city|country|城市|国家)/i.test(s.detectedLabel || '') &&
      ['fullName', 'email', 'phone'].includes(s.mappedFieldKey)
    ) {
      continue;
    }
    // Never map Chinese Name (中文名) to student's English fullName
    if (/(?:chinese\s*name|中文名|中文姓名)/i.test(s.detectedLabel || '') && s.mappedFieldKey === 'fullName') {
      continue;
    }
    // Never overwrite printed Integrity Commitment Letter intro line (e.g. "I solemnly understand...")
    if (/(?:i\s*solemnly\s*understand|本人郑重承诺)/i.test(s.detectedLabel || '') || /(?:i\s*solemnly\s*understand|本人郑重承诺)/i.test(s.docxLabelPrefix || '')) {
      continue;
    }
    // Permanent identity-safety lock: passport-name & ID-number declaration lines MUST map to the student's own passport fullName / passportNumber
    if (
      /(?:承诺人姓名|full\s*name\s*\(\s*as\s*in\s*your\s*passport\s*\))/i.test(`${s.detectedLabel || ''} ${s.docxLabelPrefix || ''}`) &&
      !/(?:签名|signature)/i.test(`${s.detectedLabel || ''} ${s.docxLabelPrefix || ''}`)
    ) {
      out.push(
        healSlotsWithTemplateProfiles(
          {
            ...s,
            docxLocator: s.docxLocator ? s.docxLocator.replace(/:hl:\d+$/, '') : s.docxLocator,
            docxReplaceMode: 'replace_after_label',
            docxTargetText: undefined,
            mappedFieldKey: 'fullName',
          },
          slots,
          formMeta
        )
      );
      continue;
    }
    if (
      /(?:身份证件类型及号码|type\s*&\s*no\.?\s*of\s*identity\s*document)/i.test(
        `${s.detectedLabel || ''} ${s.docxLabelPrefix || ''}`
      )
    ) {
      out.push(
        healSlotsWithTemplateProfiles(
          {
            ...s,
            docxLocator: s.docxLocator ? s.docxLocator.replace(/:hl:\d+$/, '') : s.docxLocator,
            docxReplaceMode: 'replace_after_label',
            docxTargetText: undefined,
            mappedFieldKey: 'passportNumber',
          },
          slots,
          formMeta
        )
      );
      continue;
    }
    // Never fill tick-option blanks (e.g. "High school高中 √ Bachelor本科___") with school names
    if (
      /(?:please\s*check|请打\s*√|√)/i.test(labelText) &&
      s.mappedFieldKey === 'seniorHighSchool'
    ) {
      continue;
    }
    // Keep highlighted/grouped Gender / Marital / English Proficiency option selectors active; drop untouched ☐/arbitrary checkboxes unless explicitly requested
    const isManagedOptionCb =
      (s.mappedFieldKey === 'genderCheckText' && !/[☐□☑☒]/.test(s.detectedLabel || '')) ||
      s.mappedFieldKey === 'sponsorGenderCheckText' ||
      s.mappedFieldKey === 'maritalCheckText' ||
      s.mappedFieldKey === 'englishCheckText';
    if (
      !allowCheckboxes &&
      !isManagedOptionCb &&
      (s.mappedFieldKey.startsWith('checkbox') ||
        s.mappedFieldKey === 'genderCheckText' ||
        s.docxReplaceMode === 'checkbox')
    ) {
      continue;
    }
    // Drop Unicode-√ tick-option pseudo-slots like "Single单身" / "Healthy健康" / "None无"
    if (
      !allowCheckboxes &&
      /^(?:Single单身|Healthy健康|None无|Very good很好)$/i.test((s.docxLabelPrefix || '').trim())
    ) {
      continue;
    }
    // Correct full YYYY-MM-DD / 年-月-日 date slots mistakenly tagged as dobDmy or passportExpiryYear
    let fixedKey = s.mappedFieldKey;
    if (
      fixedKey === 'dobDmy' &&
      /(?:yyyy\s*[-/.]\s*mm\s*[-/.]\s*dd|年\s*[-/.]\s*月\s*[-/.]\s*日)/i.test(labelText)
    ) {
      fixedKey = 'dateOfBirth';
    } else if (
      fixedKey === 'passportExpiryYear' &&
      /(?:yyyy\s*[-/.]\s*mm\s*[-/.]\s*dd|年\s*[-/.]\s*月\s*[-/.]\s*日)/i.test(labelText)
    ) {
      fixedKey = 'passportExpiryDate';
    } else if (
      fixedKey === 'seniorHighSchool' &&
      /(?:country\s*where\s*school|所在国家)/i.test(labelText)
    ) {
      fixedKey = 'country';
    }
    const updatedSlot = healSlotsWithTemplateProfiles(
      fixedKey !== s.mappedFieldKey ? { ...s, mappedFieldKey: fixedKey } : s,
      slots,
      formMeta
    );
    out.push(updatedSlot);
  }
  return out;
}

