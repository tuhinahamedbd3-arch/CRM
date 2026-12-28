import path from 'node:path';
import JSZip from 'jszip';
import type { DocxCellPreview, DocxFormBlock, OfflineFormSlot } from '../../types/crm.ts';
import { CURRENT_DOCX_PARSER_VERSION } from './templates/index.ts';
import {
  decodeXmlEntities,
  extractDirectNodesByTags,
  extractTextFromXmlFragment,
  extractTextWithBlankMarkersFromXmlFragment,
  extractXmlContainerSlice,
  findMatchingTagEnd,
  findOpenTagEnd,
  getHeaderFooterPathsFromZip,
  hasBlankUnderscoreOrBracket,
  hasDocxCheckboxMarkup,
  hasHighlightedRunInXml,
  hasRunUnderline,
  hasWordHighlightMarker,
  isPortraitOrPhotoFrameXml,
  maskXmlSubtrees,
} from './docxXmlUtils.ts';
import {
  advanceDocxSectionContext,
  heuristicFieldMap,
  isUniversityStaticContactText,
  resolveContextualFieldKey,
} from './fieldMapping.ts';

export function extractSplitDateSlotsFromParagraph(
  pXml: string,
  pLocator: string,
  sectionCtx: string,
  labelHint = ''
): OfflineFormSlot[] {
  const plainText = extractTextFromXmlFragment(pXml);
  const markedText = extractTextWithBlankMarkersFromXmlFragment(pXml);
  if (isUniversityStaticContactText(plainText)) return [];
  // Ignore pure header strings like "年/月/日 Date of Birth(YYYY/MM/DD): 2008-07-23" or "出生日期 年 月 日" where no blanks precede 年/月/日
  if (
    (/年\/月\/日/.test(plainText) ||
      /(?:出生日期|签发日期|有效期)\s+年\s+月\s+日\s*$/.test(plainText.trim())) &&
    !/(?:\[___\]|_{2,}|[ \t\u00A0]{2,})(?:年|月|日)/.test(markedText)
  ) {
    return [];
  }

  const lower = `${sectionCtx} ${labelHint} ${plainText}`.toLowerCase();
  let family: 'dob' | 'fatherDob' | 'passportExpiry' | 'passportIssue' | 'seniorHigh' | 'study' | null =
    null;
  if (/出生|date\s*of\s*birth|\bdob\b/.test(lower)) {
    family = sectionCtx === 'father' ? 'fatherDob' : 'dob';
  } else if (/有效|valid\s*(?:until|to)|expir/.test(lower)) {
    family = 'passportExpiry';
  } else if (/签发|issue\s*date|date\s*of\s*issue/.test(lower)) {
    family = 'passportIssue';
  } else if (
    sectionCtx !== 'education' &&
    /计划学习时间|来华时间|学习期限|学习时间|study\s*period|study\s*duration/.test(lower)
  ) {
    family = 'study';
  } else if (/在校时间|dates\s*of\s*attendance/.test(lower) || sectionCtx === 'education') {
    family = 'seniorHigh';
  }
  if (!family) return [];

  // Find unit tokens preceded by blank marker / spaces / underscores / digits (or CJK date unit tokens 月 日 年 separated by spaces/colons/blanks)
  const unitTokenRegex =
    /((?:\[___\]|_{2,}|[ \t\u00A0]{2,}|\d{1,4})(?:\[___\]|_{2,}|[ \t\u00A0]*))(年(?:\s*\/\s*(?:YY|[Yy]ear))?|月(?:\s*\/\s*(?:MM|[Mm]onth))?|日(?:\s*\/\s*(?:DD|[Dd]ay))?|(?<![/A-Za-z])[YMD](?![/A-Za-z]))/g;
  const blankMatches = Array.from(markedText.matchAll(unitTokenRegex)).map((m) => {
    const rawUnit = m[2];
    const u0 = rawUnit.charAt(0).toUpperCase();
    const unitChar =
      u0 === 'Y' ? '年' : u0 === 'M' ? '月' : u0 === 'D' ? '日' : rawUnit.charAt(0);
    return {
      index: m.index || 0,
      unitChar,
      rawUnit,
    };
  });

  const cjkUnitMatches =
    blankMatches.length >= 2 || /年\s*\/\s*月|月\s*\/\s*日|月\s*\/\s*年/.test(plainText)
      ? []
      : Array.from(
          markedText.matchAll(/(?:^|[:：\s\u00A0_\]\d])(年|月|日)(?=$|[\s\u00A0(（至])/g)
        ).map((m) => ({
          index: m.index || 0,
          unitChar: m[1],
          rawUnit: m[1],
        }));

  const matches = blankMatches.length >= 2 ? blankMatches : cjkUnitMatches;

  if (matches.length >= 2) {
    const slots: OfflineFormSlot[] = [];
    const unitOccurrences = new Map<string, number>();
    const firstMatchPos = matches[0].index;
    const relToPos = markedText.slice(firstMatchPos).search(/(?:至|\bto\b)/i);
    const toSplitPos = relToPos >= 0 ? firstMatchPos + relToPos : -1;

    matches.forEach((m, idx) => {
      const unitChar = m.unitChar; // '年' | '月' | '日'
      const nextOcc = (unitOccurrences.get(unitChar) || 0) + 1;
      unitOccurrences.set(unitChar, nextOcc);
      const matchPos = m.index;
      const isSecondHalf = toSplitPos >= 0 && matchPos > toSplitPos;
      const unitKind = unitChar === '年' ? 'Year' : unitChar === '月' ? 'Month' : 'Day';

      let key = '';
      if (family === 'dob') key = `dob${unitKind}`;
      else if (family === 'fatherDob') key = `fatherDob${unitKind}`;
      else if (family === 'passportExpiry') key = `passportExpiry${unitKind}`;
      else if (family === 'passportIssue') key = `passportIssue${unitKind}`;
      else if (family === 'seniorHigh' && (unitKind === 'Year' || unitKind === 'Month')) {
        key = `${isSecondHalf ? 'seniorHighEnd' : 'seniorHighStart'}${unitKind}`;
      } else if (family === 'study') {
        key = `${isSecondHalf ? 'studyEnd' : 'studyStart'}${unitKind}`;
      }

      if (!key) return;
      slots.push({
        id: `slot_${pLocator}_dt_${idx}`,
        page: 1,
        xPct: 0,
        yPct: 0,
        wPct: 0,
        hPct: 0,
        docxLocator: pLocator,
        docxTargetText: `__BEFORE_UNIT__:${m.rawUnit}#${nextOcc}`,
        docxReplaceMode: 'replace_sample',
        detectedLabel: `${family} ${unitKind}`,
        mappedFieldKey: key,
        highlightSource: 'ai_detected',
      });
    });

    if (slots.length >= 2) return slots;
  }

  return [];
}

export function cleanInlineLabelCandidate(raw: string): string {
  let cleaned = raw
    .replace(/^.*?(?:[☐□☑☒✔✓■]\s*[A-Za-z\u4e00-\u9fa50-9/()（）.-]{1,28}\s*)+/, '')
    .trim();
  if (!cleaned) cleaned = raw.trim();
  return cleaned.replace(/[\s:：]+$/, '').trim();
}

export function isPureSectionHeaderText(raw: string): boolean {
  const cleaned = (raw || '')
    .replace(/^[\s●•◆▪○■□▶►▸★☆※\d.、()（）-]+/, '')
    .replace(/[:：]\s*$/, '')
    .trim();
  return /^(?:推荐人信息|推荐人情况|information\s*of\s*referees|the\s*person\s*who\s*recommends\s*you\s*to\s*apply|经济担保人或机构|source\s*of\s*financial\s*support|紧急联系人|学习期间紧急事件联系人|emergency\s*contact|申请者基本资料|申请人基本资料|basic\s*information|永久通[讯信]地址|permanent\s*address|申请者最后受教育情况|申请人最后受教育情况|latest\s*education|education\s*background|work\s*experience|工作经历|family\s*members|申请人亲属情况|(?:一\s*、\s*)?家长信息|parent[\u2019']?s?\s*information|(?:二\s*、\s*)?学生信息|student[\u2019']?s?\s*information)/i.test(
    cleaned
  );
}

export function findNthLabelMatch(
  haystack: string,
  needle: string,
  occ = 1
): { start: number; end: number } | null {
  const n = (needle || '').trim();
  if (!n) return null;
  const targetOcc = Math.max(1, occ);
  if (/^[a-z]{2,16}$/i.test(n)) {
    const escaped = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?<![a-z])${escaped}(?![a-z])`, 'gi');
    let m: RegExpExecArray | null;
    let count = 0;
    while ((m = re.exec(haystack)) !== null) {
      count++;
      if (count === targetOcc) return { start: m.index, end: m.index + m[0].length };
    }
    return null;
  }
  const lowerH = haystack.toLowerCase();
  const lowerN = n.toLowerCase();
  let fromIdx = 0;
  for (let c = 1; c <= targetOcc; c++) {
    const idx = lowerH.indexOf(lowerN, fromIdx);
    if (idx < 0) break;
    if (c === targetOcc) return { start: idx, end: idx + n.length };
    fromIdx = idx + Math.max(1, lowerN.length);
  }
  // Whitespace-normalized and optional-repeated-colon fallback (e.g. 1 vs 2 spaces between Signature ___ and Date: :)
  const flexPattern = n
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\s+/g, '\\s+')
    .replace(/(?:[:：]\s*){2,}/g, '[:：]\\s*[:：]?');
  try {
    const flexRe = new RegExp(flexPattern, 'gi');
    let fm: RegExpExecArray | null;
    let count = 0;
    while ((fm = flexRe.exec(haystack)) !== null) {
      count++;
      if (count === targetOcc) return { start: fm.index, end: fm.index + fm[0].length };
    }
  } catch {
    // ignore malformed pattern
  }
  return null;
}

export function findNthLabelIndex(haystack: string, needle: string, occ = 1): number {
  return findNthLabelMatch(haystack, needle, occ)?.start ?? -1;
}

export function countLabelOccurrencesBefore(prefixHaystack: string, needle: string): number {
  const n = (needle || '').trim();
  if (!n || !prefixHaystack) return 0;
  if (/^[a-z]{2,16}$/i.test(n)) {
    const escaped = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const matches = prefixHaystack.match(new RegExp(`(?<![a-z])${escaped}(?![a-z])`, 'gi'));
    return matches ? matches.length : 0;
  }
  const lowerH = prefixHaystack.toLowerCase();
  const lowerN = n.toLowerCase();
  let count = 0;
  let pos = 0;
  while (pos < lowerH.length) {
    const idx = lowerH.indexOf(lowerN, pos);
    if (idx < 0) break;
    count++;
    pos = idx + Math.max(1, lowerN.length);
  }
  return count;
}

export function computeInlinePrefixAndOccurrence(
  segBeforeRaw: string,
  cleanedSeg: string,
  fullTextBefore: string
): { prefix: string; occurrence: number } {
  const segTrimmed = segBeforeRaw.trimEnd();
  const tail4 =
    cleanedSeg.trim().match(/([^\s|]{1,30}(?:\s+[^\s|]{1,25}){0,4}[:：]?)$/)?.[1]?.trim() ||
    cleanedSeg.trim();
  const tailWithColon =
    segTrimmed.match(/([^\s|]{1,30}(?:\s+[^\s|]{1,25}){0,4}[:：]?)$/)?.[1]?.trim() || tail4;
  let candidate = tailWithColon || tail4;
  if (candidate && countLabelOccurrencesBefore(fullTextBefore.slice(0, Math.max(0, fullTextBefore.length - segBeforeRaw.length)), candidate) > 0) {
    const wider = segTrimmed.match(/([^\s|]{1,40}(?:\s+[^\s|]{1,30}){0,8}[:：]?)$/)?.[1]?.trim();
    if (wider && wider.length > candidate.length) {
      candidate = wider;
    }
  }
  const trimmedFullBefore = fullTextBefore.trimEnd();
  const priorSlice = trimmedFullBefore.slice(0, Math.max(0, trimmedFullBefore.length - candidate.length));
  const priorCount = countLabelOccurrencesBefore(priorSlice, candidate);
  return {
    prefix: candidate,
    occurrence: priorCount + 1,
  };
}

export function collectUnhighlightedUnderlinedValueSlots(
  pXml: string,
  pLocator: string,
  sectionCtx: string,
  existingSlots: OfflineFormSlot[]
): OfflineFormSlot[] {
  const rNodes = extractDirectNodesByTags(pXml, ['w:r']);
  const extra: OfflineFormSlot[] = [];
  const emittedTargets = new Set(
    existingSlots.map((s) => `${s.mappedFieldKey}:${(s.docxTargetText || '').toLowerCase()}`)
  );
  let cumBeforeRun = '';
  for (let rIdx = 0; rIdx < rNodes.length; rIdx++) {
    const rXml = rNodes[rIdx].xml;
    const rTxt = extractTextFromXmlFragment(rXml);
    if (hasRunUnderline(rXml) && !hasWordHighlightMarker(rXml)) {
      const tailLabelM = cumBeforeRun.match(/([^\n\r,，(（;；]{2,40}[:：])\s*$/);
      if (tailLabelM) {
        const rawPref = tailLabelM[1].trim();
        const supKey = resolveContextualFieldKey(rawPref, sectionCtx);
        if (['nationality', 'passportNumber', 'fatherIdOrPassport'].includes(supKey)) {
          let uText = rTxt;
          let lookIdx = rIdx + 1;
          while (
            lookIdx < rNodes.length &&
            hasRunUnderline(rNodes[lookIdx].xml) &&
            !hasWordHighlightMarker(rNodes[lookIdx].xml)
          ) {
            uText += extractTextFromXmlFragment(rNodes[lookIdx].xml);
            lookIdx++;
          }
          const trimmedU = uText.trim();
          const sig = `${supKey}:${trimmedU.toLowerCase()}`;
          if (
            trimmedU &&
            trimmedU.length <= 45 &&
            !/^[_\s\u00A0]+$/.test(trimmedU) &&
            !emittedTargets.has(sig) &&
            !existingSlots.some((s) => s.mappedFieldKey === supKey && s.docxLabelPrefix?.toLowerCase().includes(rawPref.toLowerCase().replace(/[:：]$/, '')))
          ) {
            emittedTargets.add(sig);
            extra.push({
              id: `slot_${pLocator}_ulv_${rIdx}`,
              page: 1,
              xPct: 0,
              yPct: 0,
              wPct: 0,
              hPct: 0,
              docxLocator: pLocator,
              docxLabelPrefix: rawPref,
              docxTargetText: trimmedU,
              docxReplaceMode: 'replace_after_label',
              detectedLabel: rawPref.replace(/[:：]\s*$/, '').trim(),
              mappedFieldKey: supKey,
              highlightSource: 'ai_detected',
            });
          }
        }
      }
    }
    cumBeforeRun += rTxt;
  }
  return extra;
}

export function extractInlineSlotsFromParagraphXml(
  pXml: string,
  pLocator: string,
  sectionCtx: string,
  labelHint = ''
): OfflineFormSlot[] {
  const plainText = extractTextFromXmlFragment(pXml);
  if (!plainText || isUniversityStaticContactText(plainText)) return [];
  if (sectionCtx === 'china_history' || sectionCtx === 'inconsistent_address') {
    return [];
  }
  if (
    sectionCtx === 'other' &&
    !(/(?:签署日期|申请日期|日期|\bdate\b)/i.test(plainText) && !/birth|\bdob\b|出生|valid|expir|issue/i.test(plainText))
  ) {
    return [];
  }

  const workingMarkedInit = extractTextWithBlankMarkersFromXmlFragment(pXml);

  // 1. Split-date line detection (plus any non-date fields/blanks sharing the same line BEFORE the date label, e.g. "Passport No.:   Valid Until: 月 日 年" or LNPU guardian letter)
  const splitDates = extractSplitDateSlotsFromParagraph(pXml, pLocator, sectionCtx, labelHint);
  if (splitDates.length > 0) {
    const preDateSlots: OfflineFormSlot[] = [];
    const dateHeadMatch = plainText.match(
      /(?:^|\s+|，|,)(有效期至|valid\s*(?:until|to)|出生日期|date\s*of\s*birth|签发日期|date\s*of\s*issue|学习期限自?|学习时间自?|study\s*period|在校时间)\s*[:：]?/i
    );
    const markedHeadMatch = workingMarkedInit.match(
      /(?:^|\s+|，|,)(有效期至|valid\s*(?:until|to)|出生日期|date\s*of\s*birth|签发日期|date\s*of\s*issue|学习期限自?|学习时间自?|study\s*period|在校时间)\s*[:：]?/i
    );
    if (dateHeadMatch && dateHeadMatch.index !== undefined && dateHeadMatch.index > 3) {
      const beforeDateRaw = plainText.slice(0, dateHeadMatch.index).trim();
      const beforeDateMarked =
        markedHeadMatch && markedHeadMatch.index !== undefined
          ? workingMarkedInit.slice(0, markedHeadMatch.index)
          : '';
      const preBlankRegex = /(\[___\]|_{2,})/g;
      const preBlankMatches = beforeDateMarked ? Array.from(beforeDateMarked.matchAll(preBlankRegex)) : [];

      if (preBlankMatches.length > 0) {
        let pEnd = 0;
        let ubOcc = 0;
        let usOcc = 0;
        preBlankMatches.forEach((bm, bIdx) => {
          const mStart = bm.index || 0;
          if (mStart < pEnd) return;
          const marker = bm[1];
          const segBefore = beforeDateMarked.slice(pEnd, mStart);
          const rawAfterPre = workingMarkedInit
            .slice(mStart + marker.length)
            .replace(/^[\s\u00A0_]+/, '');
          const nextBlankPre = rawAfterPre.search(/\[___\]|_{2,}|\n|。/);
          const afterRaw = (
            nextBlankPre >= 0 ? rawAfterPre.slice(0, nextBlankPre) : rawAfterPre
          ).slice(0, 40);
          pEnd = mStart + marker.length;
          const cleanedSeg = cleanInlineLabelCandidate(segBefore);
          if (!cleanedSeg) return;
          let key = resolveContextualFieldKey(cleanedSeg, sectionCtx, afterRaw);
          if (key === 'custom') {
            const fullPreWin = beforeDateMarked.slice(0, mStart).slice(-220);
            if (fullPreWin && fullPreWin.length > cleanedSeg.length) {
              key = resolveContextualFieldKey(fullPreWin, sectionCtx, afterRaw);
            }
          }
          if (key === 'custom') return;
          const { prefix: prefixTxt, occurrence: prefixOcc } = computeInlinePrefixAndOccurrence(
            segBefore,
            cleanedSeg,
            beforeDateMarked.slice(0, mStart)
          );
          if (marker === '[___]') {
            ubOcc++;
            preDateSlots.push({
              id: `slot_${pLocator}_preub_${bIdx}`,
              page: 1,
              xPct: 0,
              yPct: 0,
              wPct: 0,
              hPct: 0,
              docxLocator: pLocator,
              docxLabelPrefix: prefixTxt,
              docxLabelOccurrence: prefixOcc,
              docxTargetText: `__UNDERLINE_BLANK__#${ubOcc}`,
              docxReplaceMode: 'replace_sample',
              detectedLabel: cleanedSeg,
              mappedFieldKey: key,
              highlightSource: 'ai_detected',
            });
          } else {
            usOcc++;
            preDateSlots.push({
              id: `slot_${pLocator}_preus_${bIdx}`,
              page: 1,
              xPct: 0,
              yPct: 0,
              wPct: 0,
              hPct: 0,
              docxLocator: pLocator,
              docxLabelPrefix: prefixTxt,
              docxLabelOccurrence: prefixOcc,
              docxTargetText: `__UNDERSCORE_BLANK__#${usOcc}`,
              docxReplaceMode: 'replace_sample',
              detectedLabel: cleanedSeg,
              mappedFieldKey: key,
              highlightSource: 'ai_detected',
            });
          }
        });
      } else if (beforeDateRaw && /[:：]\s*$/.test(beforeDateRaw)) {
        const preKey = resolveContextualFieldKey(beforeDateRaw, sectionCtx);
        if (
          preKey !== 'custom' &&
          !splitDates.some((s) => s.mappedFieldKey === preKey)
        ) {
          const cleanLbl = beforeDateRaw.replace(/[:：]\s*$/, '').trim();
          const prefixTail = beforeDateRaw.split(/[:：]\s*$/)[0]?.trim() || cleanLbl;
          const sepMatch = beforeDateRaw.match(/[:：]\s*$/);
          preDateSlots.push({
            id: `slot_${pLocator}_pre`,
            page: 1,
            xPct: 0,
            yPct: 0,
            wPct: 0,
            hPct: 0,
            docxLocator: pLocator,
            docxLabelPrefix: `${prefixTail.split(/\s{2,}/).pop() || prefixTail}${sepMatch ? sepMatch[0].trim() : ':'}`,
            docxReplaceMode: 'replace_after_label',
            detectedLabel: cleanLbl,
            mappedFieldKey: preKey,
            highlightSource: 'ai_detected',
          });
        }
      }
    }
    const ulValueSlots = collectUnhighlightedUnderlinedValueSlots(
      pXml,
      pLocator,
      sectionCtx,
      [...preDateSlots, ...splitDates]
    );
    return [...preDateSlots, ...ulValueSlots, ...splitDates];
  }

  let workingMarked = extractTextWithBlankMarkersFromXmlFragment(pXml);
  let workingPlain = plainText;
  const hasCb = hasDocxCheckboxMarkup(pXml);

  // 2. Lines with checkboxes: NEVER emit checkbox slots, ONLY keep non-checkbox labeled fields on left/right (e.g. "Nationality ___" or "Religion ___")
  if (hasCb) {
    const stripCbExpr =
      /(?:(?:性别|gender|婚姻状况|marital\s*status|身份|status|经济来源|source\s*of\s*funding|汉语水平|chinese\s*level|有无吸毒史|history\s*of\s*drug\s*taking|身体状况|physical\s*status)\b[^☐□☑☒✔✓■]{0,16})?(?:[☐□☑☒✔✓■]\s*[A-Za-z\u4e00-\u9fa50-9/()（）.-]{1,26}\s*)+/gi;
    workingMarked = workingMarked.replace(stripCbExpr, '  ').replace(/\s{2,}/g, ' ').trim();
    workingPlain = workingPlain.replace(stripCbExpr, '  ').replace(/\s{2,}/g, ' ').trim();
    const hasRemainingBlankOrValue =
      workingMarked.includes('[___]') ||
      /_{2,}/.test(workingMarked) ||
      /[:：]\s*[A-Za-z0-9\u4e00-\u9fa5]{2,}/.test(workingPlain);
    if (!workingPlain || /[☐□☑☒]/.test(workingPlain) || !hasRemainingBlankOrValue) {
      return [];
    }
  }

  // 2b. Lines with Unicode √ tick options and blank option slots ("Single单身 √ Married已婚[___] ... Please check请打√"): leave completely untouched
  const isTickOptionLine =
    /(?:please\s*check|请打\s*√|请打勾|请在所选项)/i.test(plainText) ||
    (/[√✔]/.test(plainText) && /\[___\]|_{2,}/.test(workingMarked));
  if (isTickOptionLine) {
    return [];
  }

  // 3. Explicit multi-blank or underlined-tab/space / underscore lines
  const blankMarkerRegex = /(\[___\]|_{2,})/g;
  const blankMatches = Array.from(workingMarked.matchAll(blankMarkerRegex));
  if (blankMatches.length > 0) {
    const out: OfflineFormSlot[] = [];
    let prevEnd = 0;
    let underlineBlankOcc = 0;
    let underscoreOcc = 0;

    for (let bIdx = 0; bIdx < blankMatches.length; bIdx++) {
      const bm = blankMatches[bIdx];
      const mStart = bm.index || 0;
      if (mStart < prevEnd) continue;
      const marker = bm[1];
      const segmentBefore = workingMarked.slice(prevEnd, mStart);
      const rawAfterBlank = workingMarked
        .slice(mStart + marker.length)
        .replace(/^[\s\u00A0_]+/, '');
      const nextBlankBound = rawAfterBlank.search(/\[___\]|_{2,}|\n|。/);
      const afterBlankRaw = (
        nextBlankBound >= 0 ? rawAfterBlank.slice(0, nextBlankBound) : rawAfterBlank
      ).slice(0, 40);
      prevEnd = mStart + marker.length;

      // Skip false trailing marker when sample value was already right after "Country: REPUBLIQUE DE GUINEE [___]" unless there is an actual empty blank
      const cleanedSeg = cleanInlineLabelCandidate(segmentBefore);
      if (!cleanedSeg) continue;

      // If segmentBefore ended with "Label: SAMPLE_VAL" AND next marker was just trailing padding spaces, split out ONLY "Label:" and handle trailing values cleanly!
      const colonValM = cleanedSeg.match(/^([\s\S]{2,45}[:：])\s*([A-Za-z0-9@.+,'/ -]{2,})$/);
      const labelRaw = colonValM ? colonValM[1].replace(/[:：]\s*$/, '').trim() : cleanedSeg;
      let key = resolveContextualFieldKey(labelRaw, sectionCtx, afterBlankRaw);
      if (key === 'custom') {
        const fullPrefixWindow = workingMarked.slice(0, mStart).slice(-220);
        if (fullPrefixWindow && fullPrefixWindow.length > labelRaw.length) {
          key = resolveContextualFieldKey(fullPrefixWindow, sectionCtx, afterBlankRaw);
        }
      }
      if (key === 'custom') continue;

      if (colonValM && colonValM[2].trim()) {
        // Pre-filled sample value followed by trailing underlined spaces/underscores
        const prefixTail = colonValM[1].split(/[:：]/).pop()?.trim() || colonValM[1].trim();
        out.push({
          id: `slot_${pLocator}_pv_${bIdx}`,
          page: 1,
          xPct: 0,
          yPct: 0,
          wPct: 0,
          hPct: 0,
          docxLocator: pLocator,
          docxLabelPrefix: prefixTail.endsWith(':') || prefixTail.endsWith('：') ? prefixTail : `${prefixTail}:`,
          docxTargetText: colonValM[2].trim(),
          docxReplaceMode: 'replace_after_label',
          detectedLabel: labelRaw,
          mappedFieldKey: key,
          highlightSource: 'ai_detected',
        });
        continue;
      }

      const { prefix: tailLblWithColon, occurrence: prefixOcc } = computeInlinePrefixAndOccurrence(
        segmentBefore,
        labelRaw,
        workingMarked.slice(0, mStart)
      );

      if (marker === '[___]') {
        underlineBlankOcc++;
        out.push({
          id: `slot_${pLocator}_ub_${bIdx}`,
          page: 1,
          xPct: 0,
          yPct: 0,
          wPct: 0,
          hPct: 0,
          docxLocator: pLocator,
          docxLabelPrefix: tailLblWithColon,
          docxLabelOccurrence: prefixOcc,
          docxTargetText: `__UNDERLINE_BLANK__#${underlineBlankOcc}`,
          docxReplaceMode: 'replace_sample',
          detectedLabel: labelRaw,
          mappedFieldKey: key,
          highlightSource: 'ai_detected',
        });
      } else {
        // Check if an unhighlighted sample value sits inside underscores (e.g. "Occupation:____STUDENT_________________________________")
        const afterScore = workingMarked.slice(mStart + marker.length);
        const sandwichedSampleM = afterScore.match(/^\s*([^\n\r_:：\[\]☐□☑☒]{1,60}?)\s*(_{2,})/);
        const sampleCandidate = sandwichedSampleM?.[1]?.trim() || '';
        const looksLikeNextInlineLabel =
          !sampleCandidate ||
          /^[\/\-.,，;；、|]+$/.test(sampleCandidate) ||
          /(?:^|\s)(?:from|to|年|月|日|given\s*name|surname|nationality|email|phone|tel|address|occupation)\b/i.test(
            sampleCandidate
          );
        if (sandwichedSampleM && !looksLikeNextInlineLabel) {
          prevEnd = mStart + marker.length + sandwichedSampleM[0].length;
          out.push({
            id: `slot_${pLocator}_us_${bIdx}`,
            page: 1,
            xPct: 0,
            yPct: 0,
            wPct: 0,
            hPct: 0,
            docxLocator: pLocator,
            docxLabelPrefix: tailLblWithColon,
            docxLabelOccurrence: prefixOcc,
            docxTargetText: sampleCandidate,
            docxReplaceMode: 'replace_after_label',
            detectedLabel: labelRaw,
            mappedFieldKey: key,
            highlightSource: 'ai_detected',
          });
        } else {
          underscoreOcc++;
          out.push({
            id: `slot_${pLocator}_us_${bIdx}`,
            page: 1,
            xPct: 0,
            yPct: 0,
            wPct: 0,
            hPct: 0,
            docxLocator: pLocator,
            docxLabelPrefix: tailLblWithColon,
            docxLabelOccurrence: prefixOcc,
            docxTargetText: `__UNDERSCORE_BLANK__#${underscoreOcc}`,
            docxReplaceMode: 'replace_sample',
            detectedLabel: labelRaw,
            mappedFieldKey: key,
            highlightSource: 'ai_detected',
          });
        }
      }
    }

    // Catch any unhighlighted underlined values inside the narrative line (e.g. "Nationality: YEMENI")
    const ulValueSlots = collectUnhighlightedUnderlinedValueSlots(pXml, pLocator, sectionCtx, out);
    if (ulValueSlots.length > 0) {
      out.push(...ulValueSlots);
    }

    // Catch any trailing "Postal Code: 00000" after the last [___]/____ on the same line
    const tailAfterLastBlank = workingMarked.slice(prevEnd).trim();
    const tailKv = tailAfterLastBlank.match(/^([^:：]{2,45})([:：])\s*(.+)$/);
    if (tailKv) {
      const tLbl = tailKv[1].trim();
      const tSep = tailKv[2];
      const tVal = tailKv[3].trim();
      const tKey = resolveContextualFieldKey(tLbl, sectionCtx);
      if (tKey !== 'custom' && tVal) {
        out.push({
          id: `slot_${pLocator}_tail`,
          page: 1,
          xPct: 0,
          yPct: 0,
          wPct: 0,
          hPct: 0,
          docxLocator: pLocator,
          docxLabelPrefix: `${tLbl}${tSep}`,
          docxTargetText: tVal,
          docxReplaceMode: 'replace_after_label',
          detectedLabel: tLbl,
          mappedFieldKey: tKey,
          highlightSource: 'ai_detected',
        });
      }
    }

    if (out.length === 1) {
      out[0].id = `slot_${pLocator}`;
    }
    if (out.length > 0) return out;
  }

  // 4. Multi-field or single-field "Label:" / "Label: Value"
  const multiKvRegex = /([^\s:：][^:：]{1,48}?)([:：])\s*([^:：]*?)(?=\s+[^\s:：][^:：]{1,36}[:：]|$)/g;
  const multiMatches = Array.from(workingPlain.matchAll(multiKvRegex));
  if (multiMatches.length >= 2) {
    const out: OfflineFormSlot[] = [];
    multiMatches.forEach((m, idx) => {
      const lblPart = m[1].trim();
      const sep = m[2];
      const valPart = m[3].trim();
      if (/^https?$/i.test(lblPart) || isPureSectionHeaderText(lblPart)) return;
      const mappedKey = resolveContextualFieldKey(lblPart, sectionCtx);
      if (mappedKey === 'custom') return;
      const prefixTail = lblPart.split(/[:：]/).pop()?.trim() || lblPart;
      out.push({
        id: `slot_${pLocator}_kv_${idx}`,
        page: 1,
        xPct: 0,
        yPct: 0,
        wPct: 0,
        hPct: 0,
        docxLocator: pLocator,
        docxLabelPrefix: `${prefixTail}${sep}`,
        docxTargetText: valPart || undefined,
        docxReplaceMode: 'replace_after_label',
        detectedLabel: lblPart,
        mappedFieldKey: mappedKey,
        highlightSource: 'ai_detected',
      });
    });
    if (out.length === 1) {
      out[0].id = `slot_${pLocator}`;
    }
    if (out.length > 0) return out;
  }

  const kv = workingPlain.match(/^(.{2,90}?)([:：])\s*(.*)$/);
  if (kv) {
    const lastColonMatch = workingPlain.match(/^([\s\S]{2,90}?)([:：])\s*([^:：]*)$/);
    const lblPart = (lastColonMatch ? lastColonMatch[1] : kv[1]).trim();
    const sep = lastColonMatch ? lastColonMatch[2] : kv[2];
    const valPart = (lastColonMatch ? lastColonMatch[3] : kv[3]).trim();
    if (
      !/^https?$/i.test(lblPart) &&
      !isPureSectionHeaderText(lblPart) &&
      !/[☐□☑☒]/.test(valPart)
    ) {
      const mappedKey = resolveContextualFieldKey(lblPart, sectionCtx);
      if (mappedKey !== 'custom') {
        const prefixTail = lblPart.split(/[:：]/).pop()?.trim() || lblPart;
        return [
          {
            id: `slot_${pLocator}`,
            page: 1,
            xPct: 0,
            yPct: 0,
            wPct: 0,
            hPct: 0,
            docxLocator: pLocator,
            docxLabelPrefix: `${prefixTail}${sep}`,
            docxTargetText: valPart || undefined,
            docxReplaceMode: 'replace_after_label',
            detectedLabel: lblPart,
            mappedFieldKey: mappedKey,
            highlightSource: 'ai_detected',
          },
        ];
      }
    }
  }

  if (/^t:/.test(pLocator) && /^\*?\s*家庭电话\s*$/.test(workingPlain.trim())) {
    const cleanLbl = workingPlain.trim();
    return [
      {
        id: `slot_${pLocator}`,
        page: 1,
        xPct: 0,
        yPct: 0,
        wPct: 0,
        hPct: 0,
        docxLocator: pLocator,
        docxLabelPrefix: cleanLbl,
        docxReplaceMode: 'replace_after_label',
        detectedLabel: cleanLbl,
        mappedFieldKey: 'phone',
        highlightSource: 'ai_detected',
      },
    ];
  }

  return [];
}

export async function parseDocxFormStructure(buffer: Buffer): Promise<{
  blocks: DocxFormBlock[];
  suggestedSlots: OfflineFormSlot[];
  plainTextSummary: string;
}> {
  const zip = await JSZip.loadAsync(buffer);
  const docFile = zip.file('word/document.xml');
  if (!docFile) {
    throw new Error('Invalid DOCX file: word/document.xml not found.');
  }

  const docXml = await docFile.async('string');
  const bodySlice = extractXmlContainerSlice(docXml, /<w:body\b[^>]*>([\s\S]*?)<\/w:body>/);
  const bodyXml = bodySlice ? bodySlice.inner : docXml;
  const bodyPlainText = extractTextFromXmlFragment(bodyXml);
  const isGuangdongTechDocx = /\bguangdong\s*technology\s*college\b|广东理工学院/i.test(
    bodyPlainText
  );
  const isGuetDocx =
    /\bguilin\s*university\s*of\s*electronic\s*technology\b|桂林电子科技大学/i.test(
      bodyPlainText
    );
  const isYoujiangDocx = /youjiang\s*medical\s*university|右江民族医学院/i.test(
    bodyPlainText
  );
  let headerPlainText = '';
  for (const hp of getHeaderFooterPathsFromZip(zip)) {
    if (!/header/i.test(hp)) continue;
    const hf = zip.file(hp);
    if (hf) {
      headerPlainText += ' ' + extractTextFromXmlFragment(await hf.async('string'));
    }
  }
  const fullDocCheckText = `${headerPlainText} ${bodyPlainText}`;
  const isBeihangScholarshipDocx =
    /北航自费外国留学生奖学金|self-supported\s*foreign\s*students\s*scholarship\s*of\s*beihang/i.test(
      fullDocCheckText
    );
  const isBeihangIntegrityDocx =
    /integrity\s*commitment\s*letter|诚信承诺书/i.test(fullDocCheckText);

  const blocks: DocxFormBlock[] = [];
  const suggestedSlots: OfflineFormSlot[] = [];
  const textLines: string[] = [];
  let hasAnyPhotoSlot = false;
  let floatingPhotoCandidate: { locator: string; hasBlip: boolean } | null = null;
  let docSectionCtx = 'basic';
  let prevParaText = '';

  const scanTable = (tblXml: string, tblPrefix: string): void => {
    const tblGt = findOpenTagEnd(tblXml, 0);
    const tblStartOffset = tblGt >= 0 ? tblGt + 1 : 0;
    const rowNodes: Array<{ xml: string }> = [];

    const collectRows = (xml: string, offset: number): void => {
      const items = extractDirectNodesByTags(xml, ['w:tr', 'w:sdt'], offset);
      for (const item of items) {
        if (item.tag === 'w:tr') {
          rowNodes.push({ xml: item.xml });
        } else {
          const sdtContents = extractDirectNodesByTags(
            item.xml,
            ['w:sdtContent'],
            Math.max(0, findOpenTagEnd(item.xml, 0) + 1)
          );
          for (const sc of sdtContents) {
            const scGt = findOpenTagEnd(sc.xml, 0);
            const scEnd = sc.xml.lastIndexOf('</w:sdtContent>');
            if (scGt >= 0 && scEnd > scGt) {
              collectRows(sc.xml.slice(scGt + 1, scEnd), 0);
            }
          }
        }
      }
    };
    collectRows(tblXml, tblStartOffset);

    const tableRows: DocxCellPreview[][] = [];
    const vMergeColText: string[] = [];
    let tblSectionCtx = docSectionCtx;
    let isAscendingEducation = false;
    let activeColHeaders: Array<{ gridStart: number; gridEnd: number; text: string }> = [];
    let sectionDataRowIdx = 0;

    const isColumnHeaderCellText = (txt: string): boolean => {
      const t = txt.trim().toLowerCase().replace(/\s+/g, ' ');
      if (!t || t.length > 90 || /[:：]\s*\S+/.test(t)) return false;
      return (
        /^(?:(?:members?|关系)|(?:姓名|name)|(?:年龄|age)|(?:国籍|nationality)|(?:职业|job|occup\w*)|(?:职务|position)|(?:contact\s*number|tel\s*number|phone\s*number|联系电话)|(?:工作\/学习单位|工作单位|工作机构|公司|单位|学校|institutions?|company\/institution|institution\/company|name\s*of\s*(?:the\s*)?school\s*or\s*(?:the\s*)?company(?:\s*you\s*worked\s*for)?|school\s*or\s*(?:the\s*)?company)|(?:联系电话和邮箱|tel\s*&?\s*e?-?mail)|(?:在校期间|在校时间|起止时间|起止日期|time\s*of\s*learning\s*\/?\s*working|learning\s*\/?\s*working|years?\s*attended(?:\s*\(from\/to\))?|time\s*\(from\/?to\))|(?:主修专业|从事工作|fields?\s*of\s*study|work\s*engaged)|(?:所获证书、学位|所获证书|所获学历|qualifications?\s*obtained|diploma\s*\/?\s*obtained)|(?:学术成就\/获奖情况|工作成绩\/获奖情况|academic\s*achievements\/awards|achievements\/awards))$/i.test(
          t
        ) ||
        (/[\u4e00-\u9fa5]/.test(t) &&
          /(?:称谓\s*\/?\s*appellation|姓名\s*\/?\s*name|name\s*\/?\s*姓名|full\s*name\s*全名|年龄\s*\/?\s*age|国籍\s*\/?\s*nationality|nationality\s*\/?\s*国籍|出生日期|date\s*of\s*birth|关系\s*\/?\s*relationship|relationship\s*\/?\s*关系|职业\s*\/?\s*occup|occup\w*\s*\/?\s*职业|职务\s*\/?\s*position|position\s*\/?\s*职务|工作\/学习单位|工作单位|工作机构|学校\s*(?:\/|\(|（)?\s*inst|学校名称|name\s*of\s*school|school\/institution|公司名称|company\s*name|公司地址|company\s*address|所在国家|country\s*where\s*school|联系电话和邮箱|联系方式|联系电话\s*\/?\s*(?:tel|phone)|电子邮件\s*\/?\s*e-?mail|address\s*(?:&|and)\s*tel|地址\s*\/?\s*address|phone\s*电话|电话\s*\/?\s*(?:tel|phone)|email\s*邮箱|邮箱\s*\/?\s*e-?mail|在校期间|在校时间|起止时间|起止日期|开始时间|结束时间|start\s*time|end\s*time|主修专业|专业\s*\/?\s*major|学习专业|major\/field|从事工作|所获证书|所获学历|教育阶段|学习阶段|education\s*stage|\bgpa\b|学术成就|工作成绩)/i.test(
            t
          ))
      );
    };

    const detectFamilyRowRole = (
      txt: string
    ): 'father' | 'mother' | 'spouse' | 'sister' | 'brother' | '' => {
      const t = txt.trim().toLowerCase();
      if (/\b(?:father|dad)\b|父亲/i.test(t)) return 'father';
      if (/\b(?:mother|mom)\b|母亲/i.test(t)) return 'mother';
      if (/\bspouse\b|配偶|丈夫|妻子/i.test(t)) return 'spouse';
      if (/\bsister\b|姐妹|姐姐|妹妹/i.test(t)) return 'sister';
      if (/\bbrother\b|兄弟|哥哥|弟弟/i.test(t)) return 'brother';
      return '';
    };

    for (let rIdx = 0; rIdx < rowNodes.length; rIdx++) {
      const trXml = rowNodes[rIdx].xml;
      const trGt = findOpenTagEnd(trXml, 0);
      const tcNodes: Array<{ xml: string }> = [];

      const collectCells = (xml: string, offset: number): void => {
        const items = extractDirectNodesByTags(xml, ['w:tc', 'w:sdt'], offset);
        for (const item of items) {
          if (item.tag === 'w:tc') {
            tcNodes.push({ xml: item.xml });
          } else {
            const sdtContents = extractDirectNodesByTags(
              item.xml,
              ['w:sdtContent'],
              Math.max(0, findOpenTagEnd(item.xml, 0) + 1)
            );
            for (const sc of sdtContents) {
              const scGt = findOpenTagEnd(sc.xml, 0);
              const scEnd = sc.xml.lastIndexOf('</w:sdtContent>');
              if (scGt >= 0 && scEnd > scGt) {
                collectCells(sc.xml.slice(scGt + 1, scEnd), 0);
              }
            }
          }
        }
      };
      collectCells(trXml, trGt >= 0 ? trGt + 1 : 0);

      // Pre-pass cells to capture grid column spans, vMerge state, and row-wide section context
      let rowMergedContext = '';
      let gridColCursor = 0;
      const cellMeta = tcNodes.map((tcNode) => {
        const tcXml = tcNode.xml;
        const tcGt = findOpenTagEnd(tcXml, 0);
        const tcStartOffset = tcGt >= 0 ? tcGt + 1 : 0;
        const { maskedXml: directTcXml } = maskXmlSubtrees(tcXml, ['w:tbl', 'w:txbxContent'], tcStartOffset);
        const text = extractTextFromXmlFragment(directTcXml);
        const markedText = extractTextWithBlankMarkersFromXmlFragment(directTcXml);
        const spanMatch = tcXml.match(/<w:gridSpan\b[^>]*w:val=["'](\d+)["']/i);
        const colSpan = spanMatch ? Number(spanMatch[1]) : 1;
        const tcPr = directTcXml.match(/<w:tcPr\b[\s\S]*?<\/w:tcPr>/i)?.[0] || '';
        const isVMergeRestart = /<w:vMerge\b[^>]*w:val=["']restart["']/i.test(tcPr);
        const isVMergeContinue = !isVMergeRestart && /<w:vMerge\b/i.test(tcPr);
        const gridStart = gridColCursor;
        const gridEnd = gridColCursor + colSpan;
        gridColCursor = gridEnd;

        let inheritedVMergeText = '';
        if (isVMergeRestart) {
          for (let g = gridStart; g < gridEnd; g++) vMergeColText[g] = text;
        } else if (isVMergeContinue) {
          inheritedVMergeText = vMergeColText[gridStart] || '';
        } else {
          for (let g = gridStart; g < gridEnd; g++) vMergeColText[g] = '';
        }

        const effectiveText = text || inheritedVMergeText;
        if (effectiveText) rowMergedContext += ` ${effectiveText}`;
        return {
          tcXml,
          tcStartOffset,
          directTcXml,
          text,
          markedText,
          colSpan,
          gridStart,
          gridEnd,
          isVMergeRestart,
          isVMergeContinue,
          inheritedVMergeText,
        };
      });

      const prevTblSectionCtx = tblSectionCtx;
      const nextRowSec = advanceDocxSectionContext(rowMergedContext, tblSectionCtx, {
        isGuangdongTechDocx,
      });
      if (nextRowSec !== prevTblSectionCtx) {
        activeColHeaders = [];
        sectionDataRowIdx = 0;
        tblSectionCtx = nextRowSec;
        isAscendingEducation =
          nextRowSec === 'education' &&
          /from\s*junior\s*school|从初中起|from\s*primary|从小学起/i.test(rowMergedContext);
      } else if (
        tblSectionCtx === 'education' &&
        /from\s*junior\s*school|从初中起|from\s*primary|从小学起/i.test(rowMergedContext)
      ) {
        isAscendingEducation = true;
      } else if (
        tblSectionCtx === 'family' &&
        activeColHeaders.length > 0 &&
        /住宿意向|accommodation\s*options|学习经费来源|financial\s*support/i.test(rowMergedContext) &&
        !detectFamilyRowRole(cellMeta[0]?.text || '')
      ) {
        activeColHeaders = [];
        sectionDataRowIdx = 0;
        tblSectionCtx = /学习经费来源|financial\s*support/i.test(rowMergedContext)
          ? 'financial'
          : 'other';
      } else if (
        (tblSectionCtx === 'emergency' ||
          tblSectionCtx === 'father' ||
          tblSectionCtx === 'mother' ||
          tblSectionCtx === 'family') &&
        activeColHeaders.length === 0 &&
        rowMergedContext.trim() &&
        !/emergency\s*contact|紧急联系人|紧急事件|关系|relationship|relation|tel|phone|mobile|contact|电话|手机|email|wechat|邮箱|姓名|name|父亲|母亲|father|mother|spouse|sister|brother|sponsor|guardian|担保人|监护|nationality|国籍|passport|id\s*(?:card|number|no)|身份证|护照|occup|职业|职务|position|company|work\s*unit|employer|单位|机构|address|地址|住址|dob|birth|出生|sex|gender|性别/i.test(
          rowMergedContext
        )
      ) {
        tblSectionCtx = 'basic';
      }

      const headerMatchCount = cellMeta.filter((m) => isColumnHeaderCellText(m.text)).length;
      const singleCellHasInputPrompt =
        cellMeta.length === 1 &&
        (/[:：]\s*$/.test(cellMeta[0].text.trim()) ||
          cellMeta[0].markedText.includes('[___]') ||
          /_{2,}/.test(cellMeta[0].text) ||
          hasHighlightedRunInXml(cellMeta[0].directTcXml));
      const isSectionBannerRow =
        cellMeta.length === 1 &&
        rowMergedContext.trim().length > 0 &&
        !singleCellHasInputPrompt &&
        (cellMeta[0].colSpan >= 3 ||
          /^(?:[一二三四五六七八九十]+[、.]|\d+[.、])?\s*(?:家长信息|parent[\u2019']?s?\s*information|学生信息|student[\u2019']?s?\s*information)\s*$/i.test(
            rowMergedContext.trim()
          ));
      const isColumnHeaderRow =
        !isSectionBannerRow &&
        ((cellMeta.length >= 3 && headerMatchCount >= 3) ||
          (cellMeta.length === 2 && headerMatchCount === 2));

      if (isColumnHeaderRow) {
        activeColHeaders = cellMeta
          .filter((m) => m.text.trim().length > 0)
          .map((m) => ({
            gridStart: m.gridStart,
            gridEnd: m.gridEnd,
            text: m.text.trim(),
          }));
        sectionDataRowIdx = 0;
      } else if (isSectionBannerRow) {
        activeColHeaders = [];
        sectionDataRowIdx = 0;
      }

      const rowRole =
        tblSectionCtx === 'family' || detectFamilyRowRole(cellMeta[0]?.text || '')
          ? detectFamilyRowRole(cellMeta[0]?.text || '')
          : '';
      const isColumnarDataRow =
        !isColumnHeaderRow &&
        !isSectionBannerRow &&
        ((tblSectionCtx === 'resume_timeline' && activeColHeaders.length >= 2) ||
          (activeColHeaders.length >= 3 &&
            (tblSectionCtx === 'education' ||
              tblSectionCtx === 'work_experience' ||
              tblSectionCtx === 'family' ||
              tblSectionCtx === 'referee' ||
              tblSectionCtx === 'emergency')));
      const currentDataRowIdx = isColumnarDataRow ? sectionDataRowIdx : 0;

      const getAlignedColHeader = (gridStart: number, gridEnd: number): string => {
        if (!isColumnarDataRow || activeColHeaders.length === 0) return '';
        let bestText = '';
        let bestOverlap = 0;
        for (const h of activeColHeaders) {
          const overlap = Math.min(gridEnd, h.gridEnd) - Math.max(gridStart, h.gridStart);
          if (overlap > bestOverlap) {
            bestOverlap = overlap;
            bestText = h.text;
          }
        }
        return bestText;
      };

      const rowPreview: DocxCellPreview[] = [];

      for (let cIdx = 0; cIdx < cellMeta.length; cIdx++) {
        const meta = cellMeta[cIdx];
        const {
          tcXml,
          tcStartOffset,
          directTcXml,
          text,
          markedText,
          colSpan,
          gridStart,
          gridEnd,
          isVMergeRestart,
          isVMergeContinue,
        } = meta;
        const nestedNodes = extractDirectNodesByTags(tcXml, ['w:tbl', 'w:txbxContent'], tcStartOffset);
        const hasNestedStructures = nestedNodes.length > 0;
        const hasEmbeddedImage = /<w:drawing\b|<w:pict\b|<v:imagedata\b/i.test(directTcXml);
        const hasPortraitPhoto = isPortraitOrPhotoFrameXml(directTcXml) && /<a:blip\b|<v:imagedata\b/i.test(directTcXml);
        const hasCheckboxXml = hasDocxCheckboxMarkup(directTcXml);

        const hasHighlight = hasHighlightedRunInXml(directTcXml);
        const hasBlank = hasBlankUnderscoreOrBracket(text) || markedText.includes('[___]');
        const isEmpty = text.length === 0;

        const prevCellText = cIdx > 0 ? rowPreview[cIdx - 1]?.text || '' : '';
        const alignedColHeader = getAlignedColHeader(gridStart, gridEnd);
        const aboveCellText =
          alignedColHeader ||
          (rIdx > 0 && tableRows[rIdx - 1]?.[cIdx] ? tableRows[rIdx - 1][cIdx].text : '');
        const contextHint = [alignedColHeader || prevCellText, aboveCellText]
          .filter(Boolean)
          .join(' | ');
        const locator = `${tblPrefix}:r:${rIdx}:c:${cIdx}`;

        const tcNoTblXml = maskXmlSubtrees(tcXml, ['w:tbl'], tcStartOffset).maskedXml;
        const pNodesNoTbl = extractDirectNodesByTags(tcNoTblXml, ['w:p']);
        const directParagraphs = extractDirectNodesByTags(directTcXml, ['w:p']).map((pNode, pIdx) => {
          const fullParaXml = pNodesNoTbl[pIdx]?.xml || pNode.xml;
          return {
            pIdx,
            xml: pNode.xml,
            text: extractTextFromXmlFragment(pNode.xml),
            markedText: extractTextWithBlankMarkersFromXmlFragment(pNode.xml),
            hasHighlight: hasHighlightedRunInXml(pNode.xml),
            hasEmbeddedImage: /<w:drawing\b|<w:pict\b|<v:imagedata\b/i.test(fullParaXml),
            hasPortraitPhoto:
              isPortraitOrPhotoFrameXml(fullParaXml) && /<a:blip\b|<v:imagedata\b/i.test(fullParaXml),
          };
        });

        const firstRowLabel = (cellMeta[0]?.text || '').trim();
        const cellRowRole = isColumnarDataRow
          ? rowRole
          : cIdx >= 2
          ? detectFamilyRowRole(prevCellText)
          : rowRole;
        const currentDataRowHint = {
          rowRole: cellRowRole,
          dataRowIdx: currentDataRowIdx,
          rowLabel: firstRowLabel,
          isColumnarDataRow,
          isAscendingEducation,
        };
        const isFormControlCell = /<w:control\b|<w:checkBox\b|<w14:checkbox\b|OptionButton/i.test(directTcXml);
        const isHandwrittenSigCell =
          /(?:handwritten\s*signature|手写签名|签名照片|签名扫描|insert\s+the\s+pic\s+of\s+the\s+applicant['’]?s\s+handwritten\s+signature)/i.test(
            `${prevCellText} ${text} ${tblSectionCtx}`
          );
        const isTopRightEmptyPhotoBox =
          !hasNestedStructures &&
          !isFormControlCell &&
          !isHandwrittenSigCell &&
          rIdx <= 4 &&
          cIdx === cellMeta.length - 1 &&
          isEmpty &&
          !hasEmbeddedImage &&
          isVMergeRestart;

        const isStandalonePhotoCell =
          !hasNestedStructures &&
          !isFormControlCell &&
          !isHandwrittenSigCell &&
          !(tblPrefix.includes(':tb:') && hasAnyPhotoSlot) &&
          (isTopRightEmptyPhotoBox ||
            /^(?:applicant\s*)?(?:photo|picture|portrait|照片|贴照片处|照片粘贴处)(?:\s*\(.*\))?$/i.test(
              text.trim()
            ) ||
            (hasEmbeddedImage && (isEmpty || /photo|picture|portrait|照片/i.test(text))));

        const cellPreview: DocxCellPreview = {
          locator,
          text: markedText || text,
          hasWordHighlight: hasHighlight,
          hasBlankPattern: hasBlank,
          isLikelyBlank:
            !isVMergeContinue &&
            !hasNestedStructures &&
            (isEmpty || hasBlank || hasHighlight || isStandalonePhotoCell),
          contextHint,
          colSpan,
        };
        rowPreview.push(cellPreview);

        const isEnglishScoreRow =
          /(?:^|\/|\s)(?:分数|score)\s*[:：]?$/i.test(prevCellText.trim()) &&
          rowPreview.some((rc) => /英文水平|english\s*proficiency|toefl|ielts/i.test(rc.text)) &&
          !rowPreview.slice(Math.max(0, cIdx - 3), cIdx).some((rc) => /中文水平|chinese\s*proficiency|hsk/i.test(rc.text));

        const firstParaUnitText = (directParagraphs[0]?.text || text).trim();
        const isRowSplitTodayUnit =
          !isStandalonePhotoCell &&
          /^(?:年\s*\/?\s*Y|月\s*\/?\s*M|日\s*\/?\s*D)(?:\b|\s|\d|$)/i.test(firstParaUnitText) &&
          /日期|\bdate\b/i.test(rowMergedContext) &&
          !/birth|dob|出生|valid|expir|issue/i.test(rowMergedContext);

        const isAgencyFixedPermanentBlock =
          /guangzhou|guangdong|广州市越秀区|mmarufbd@|\+8618613114366/i.test(text);

        const isGenderOrMaritalCheckboxCell =
          hasCheckboxXml &&
          directParagraphs.length <= 4 &&
          (/性别|gender|\bsex\b/i.test(`${prevCellText} ${text}`) ||
            /男.*male|女.*female/i.test(text) ||
            /婚姻|marital/i.test(`${prevCellText} ${text}`) ||
            /单身.*single|已婚.*married|未婚.*single/i.test(text) ||
            /英文水平|english\s*proficiency|toefl|ielts/i.test(`${prevCellText} ${text}`));

        const isBirthplaceCell =
          /出生地|birth\s*place|place\s*of\s*birth/i.test(prevCellText) &&
          (/城市|city/i.test(text) || /国家|country/i.test(text));
        const cellEffectiveCtx = isBirthplaceCell ? 'birthplace' : tblSectionCtx;
        const isFamilyRoleLabelCell =
          isColumnarDataRow &&
          cIdx === 0 &&
          (Boolean(rowRole) ||
            tblSectionCtx === 'family' ||
            /family\s*members|家庭成员|relationship|关系|education\s*stage|教育阶段|学习阶段/i.test(
              alignedColHeader
            ));

        const resolveCellOrParaKey = (
          primaryLabel: string,
          afterText = ''
        ): string => {
          // 1. In columnar tables (Education, Work Experience, Family, Referee, Emergency), ALWAYS use grid-aligned colHeader first!
          if (isColumnarDataRow && alignedColHeader) {
            const colKey = resolveContextualFieldKey(alignedColHeader, tblSectionCtx, afterText, currentDataRowHint);
            if (colKey !== 'custom') return colKey;
          }
          // 2. Evaluate specific paragraph/inline label FIRST so prevCellText ("出生地" / "永久住址和电话") never overrides City/Country/Address!
          if (primaryLabel && primaryLabel.trim().length >= 2) {
            const directKey = resolveContextualFieldKey(primaryLabel, cellEffectiveCtx, afterText, currentDataRowHint);
            if (directKey !== 'custom') return directKey;
          }
          // 3. Fall back to prevCellText only if not a columnar data cell with a data-value neighbor
          if (!isColumnarDataRow && prevCellText) {
            const prevKey = resolveContextualFieldKey(
              `${primaryLabel} ${prevCellText}`.trim(),
              cellEffectiveCtx,
              afterText,
              currentDataRowHint
            );
            if (prevKey !== 'custom') return prevKey;
          }
          if (alignedColHeader) {
            return resolveContextualFieldKey(alignedColHeader, cellEffectiveCtx, afterText, currentDataRowHint);
          }
          return 'custom';
        };

        if (isColumnHeaderRow || isSectionBannerRow || isFamilyRoleLabelCell) {
          // Printed headers and Father/Mother/Spouse/Sister/Brother row labels must never be overwritten!
        } else if (isStandalonePhotoCell) {
          hasAnyPhotoSlot = true;
          suggestedSlots.push({
            id: `slot_${locator}`,
            page: 1,
            xPct: 0,
            yPct: 0,
            wPct: 0,
            hPct: 0,
            docxLocator: locator,
            docxReplaceMode: 'photo',
            detectedLabel: 'Applicant Photo (照片)',
            mappedFieldKey: 'studentPhoto',
            highlightSource: hasHighlight ? 'word_highlight' : 'ai_detected',
          });
        } else if (isVMergeContinue && isEmpty && !hasHighlight && !hasEmbeddedImage) {
          // Merged vertical continuation cell (like rows 1-2 below top-right Photo box) must NEVER be treated as a separate field!
        } else if (isGenderOrMaritalCheckboxCell) {
          const comboCb = `${prevCellText} ${text}`;
          const cbKey = /英文水平|english\s*proficiency|toefl|ielts/i.test(comboCb)
            ? 'englishCheckText'
            : /婚姻|marital|单身|已婚|single|married/i.test(comboCb)
            ? 'maritalCheckText'
            : tblSectionCtx === 'father' || /guardian|sponsor|监护/i.test(comboCb)
            ? 'sponsorGenderCheckText'
            : 'genderCheckText';
          suggestedSlots.push({
            id: `slot_${locator}`,
            page: 1,
            xPct: 0,
            yPct: 0,
            wPct: 0,
            hPct: 0,
            docxLocator: locator,
            docxReplaceMode: 'checkbox',
            detectedLabel: prevCellText.replace(/[:：\n]+/g, ' ').trim() || cbKey,
            mappedFieldKey: cbKey,
            highlightSource: hasHighlight ? 'word_highlight' : 'ai_detected',
          });
        } else if (isEnglishScoreRow && !hasNestedStructures) {
          suggestedSlots.push({
            id: `slot_${locator}`,
            page: 1,
            xPct: 0,
            yPct: 0,
            wPct: 0,
            hPct: 0,
            docxLocator: locator,
            docxTargetText: text.trim() || undefined,
            docxReplaceMode: 'auto',
            detectedLabel: 'English Proficiency Score',
            mappedFieldKey: 'englishScore',
            highlightSource: hasHighlight ? 'word_highlight' : 'ai_detected',
          });
        } else if (isRowSplitTodayUnit) {
          const tTrim = text.trim();
          const unitKey = /^年/i.test(tTrim)
            ? 'todayYear'
            : /^月/i.test(tTrim)
            ? 'todayMonth'
            : 'todayDay';
          const unitLbl =
            unitKey === 'todayYear' ? 'Year' : unitKey === 'todayMonth' ? 'Month' : 'Day';
          if (directParagraphs.length >= 2) {
            const valPara = directParagraphs[1];
            suggestedSlots.push({
              id: `slot_${locator}:p:${valPara.pIdx}`,
              page: 1,
              xPct: 0,
              yPct: 0,
              wPct: 0,
              hPct: 0,
              docxLocator: `${locator}:p:${valPara.pIdx}`,
              docxTargetText: valPara.text || undefined,
              docxReplaceMode: 'auto',
              detectedLabel: `Today Date - ${unitLbl}`,
              mappedFieldKey: unitKey,
              highlightSource: valPara.hasHighlight || hasHighlight ? 'word_highlight' : 'ai_detected',
            });
          } else {
            suggestedSlots.push({
              id: `slot_${locator}`,
              page: 1,
              xPct: 0,
              yPct: 0,
              wPct: 0,
              hPct: 0,
              docxLocator: locator,
              docxLabelPrefix: tTrim.slice(0, 2),
              docxReplaceMode: 'replace_after_label',
              detectedLabel: `Today Date - ${unitLbl}`,
              mappedFieldKey: unitKey,
              highlightSource: hasHighlight ? 'word_highlight' : 'ai_detected',
            });
          }
        } else if (hasHighlight && directParagraphs.length >= 2) {
          let cellSecCtx = cellEffectiveCtx;
          let pendingCellLabelPara = '';
          const cellHas4ColEduHeader = (() => {
            const joined = directParagraphs.map((p) => p.text).join(' ');
            return (
              /最终毕业学校|latest\s*school\s*graduated|school\s*graduated/i.test(joined) &&
              /在\s*校\s*时\s*间|years\s*attended/i.test(joined) &&
              /主修专业|field\s*of\s*study/i.test(joined) &&
              /所获毕业证书|certificate\s*obtained/i.test(joined)
            );
          })();
          let inlineEduRowIdx = 0;

          for (let dIdx = 0; dIdx < directParagraphs.length; dIdx++) {
            const pItem = directParagraphs[dIdx];
            cellSecCtx = isBirthplaceCell
              ? 'birthplace'
              : advanceDocxSectionContext(pItem.text, cellSecCtx, { isGuangdongTechDocx });
            const pLoc = `${locator}:p:${pItem.pIdx}`;
            if (pItem.hasPortraitPhoto && (rIdx <= 4 || cellSecCtx === 'basic')) {
              hasAnyPhotoSlot = true;
              suggestedSlots.push({
                id: `slot_${pLoc}_photo`,
                page: 1,
                xPct: 0,
                yPct: 0,
                wPct: 0,
                hPct: 0,
                docxLocator: pLoc,
                docxReplaceMode: 'photo',
                detectedLabel: 'Applicant Photo (照片)',
                mappedFieldKey: 'studentPhoto',
                highlightSource: 'ai_detected',
              });
            }
            if (pItem.hasHighlight) {
              const sameCellPendingLbl = pendingCellLabelPara;
              pendingCellLabelPara = '';
              const pHlRuns = extractHighlightedGroups(pItem.xml);
              if (cellHas4ColEduHeader && pHlRuns.length === 4) {
                const isJunior = inlineEduRowIdx >= 1;
                const levelTag = isJunior ? 'Junior High' : 'Senior High';
                const eduCols: Array<{ key: string; label: string }> = isJunior
                  ? [
                      {
                        key: 'juniorHighSchool',
                        label: `the latest school graduated (${levelTag})`,
                      },
                      {
                        key: 'juniorHighDuration',
                        label: `Years attended (from / to) (${levelTag})`,
                      },
                      {
                        key: 'juniorHighMajor',
                        label: `Field of study (${levelTag})`,
                      },
                      {
                        key: 'juniorHighStatus',
                        label: `Certificate obtained (${levelTag})`,
                      },
                    ]
                  : [
                      {
                        key: 'seniorHighSchool',
                        label: `the latest school graduated (${levelTag})`,
                      },
                      {
                        key: 'seniorHighDuration',
                        label: `Years attended (from / to) (${levelTag})`,
                      },
                      {
                        key: 'seniorHighMajor',
                        label: `Field of study (${levelTag})`,
                      },
                      {
                        key: 'seniorHighStatus',
                        label: `Certificate obtained (${levelTag})`,
                      },
                    ];
                pHlRuns.forEach((grp, hlIdx) => {
                  const col = eduCols[hlIdx];
                  const hlLoc = `${pLoc}:hl:${hlIdx}`;
                  suggestedSlots.push({
                    id: `slot_${hlLoc}`,
                    page: 1,
                    xPct: 0,
                    yPct: 0,
                    wPct: 0,
                    hPct: 0,
                    docxLocator: hlLoc,
                    docxTargetText: grp.text || undefined,
                    docxReplaceMode: 'auto',
                    detectedLabel: col.label,
                    mappedFieldKey: col.key,
                    highlightSource: 'word_highlight',
                  });
                });
                inlineEduRowIdx += 1;
                continue;
              }
              if (pHlRuns.length >= 2) {
                pHlRuns.forEach((grp, hlIdx) => {
                  const hlLoc = `${pLoc}:hl:${hlIdx}`;
                  const immLbl = grp.contextBefore || '';
                  let mappedKey = resolveContextualFieldKey(
                    immLbl,
                    cellSecCtx,
                    grp.contextAfter,
                    currentDataRowHint
                  );
                  if (mappedKey === 'custom' && grp.fullBefore) {
                    mappedKey = resolveContextualFieldKey(
                      grp.fullBefore,
                      cellSecCtx,
                      grp.contextAfter,
                      currentDataRowHint
                    );
                  }
                  if (mappedKey === 'custom') {
                    mappedKey = resolveCellOrParaKey(immLbl || grp.text, grp.contextAfter);
                  }
                  if (!mappedKey.startsWith('checkbox') && mappedKey !== 'genderCheckText') {
                    const unitTag = /^(?:DD|MM|YY|YYYY)$/i.test(grp.contextAfter.trim())
                      ? grp.contextAfter.trim().toUpperCase()
                      : '';
                    suggestedSlots.push({
                      id: `slot_${hlLoc}`,
                      page: 1,
                      xPct: 0,
                      yPct: 0,
                      wPct: 0,
                      hPct: 0,
                      docxLocator: hlLoc,
                      docxTargetText: grp.text || undefined,
                      docxReplaceMode: 'auto',
                      detectedLabel:
                        unitTag && prevCellText
                          ? `${prevCellText.replace(/\s+/g, ' ').trim()} (${unitTag})`
                          : grp.contextBefore || alignedColHeader || prevCellText || pItem.text.slice(0, 48),
                      mappedFieldKey: mappedKey,
                      highlightSource: 'word_highlight',
                    });
                  }
                });
              } else if (pHlRuns.length === 1) {
                const sg = pHlRuns[0];
                const paraCleanLbl = pItem.text.replace(/_{2,}/g, '').replace(/[:：]\s*$/, '').trim();
                const cleanSameCellLbl =
                  !sg.contextBefore && sameCellPendingLbl
                    ? sameCellPendingLbl.replace(/_{2,}/g, '').replace(/[:：]\s*$/, '').trim()
                    : '';
                const label =
                  sg.contextBefore ||
                  (paraCleanLbl !== sg.text ? paraCleanLbl : '') ||
                  cleanSameCellLbl ||
                  alignedColHeader ||
                  prevCellText ||
                  aboveCellText;

                const nextMetaCell = cIdx + 1 < cellMeta.length ? cellMeta[cIdx + 1] : null;
                const nextCellIsTrulyEmpty =
                  Boolean(nextMetaCell) &&
                  nextMetaCell!.text.length === 0 &&
                  !/<w:tbl\b|<w:txbxContent\b|<w:drawing\b|<w:pict\b|<v:imagedata\b/i.test(
                    nextMetaCell!.directTcXml
                  );
                const prevNonHlPara =
                  dIdx > 0 && !directParagraphs[dIdx - 1].hasHighlight
                    ? directParagraphs[dIdx - 1].text.replace(/_{2,}/g, '').replace(/[:：]\s*$/, '').trim()
                    : '';
                const pendingSameCellClean =
                  (sameCellPendingLbl
                    ? sameCellPendingLbl.replace(/_{2,}/g, '').replace(/[:：]\s*$/, '').trim()
                    : '') || prevNonHlPara;
                const isCommonLangCellWithEmptyNeighbor =
                  /通用语言|common\s*language/i.test(
                    `${cleanSameCellLbl} ${pendingSameCellClean} ${paraCleanLbl}`
                  ) && nextCellIsTrulyEmpty;

                const ccMatch = pItem.text.match(/\(\s*(country\s*code)\s*\)/i);
                const isCellPhoneCountryCodeLine =
                  Boolean(ccMatch) &&
                  /手机|cell-?phone|phone|mobile|tel|电话/i.test(
                    `${pendingSameCellClean} ${cleanSameCellLbl} ${pItem.text} ${prevCellText}`
                  );

                if (isCommonLangCellWithEmptyNeighbor) {
                  suggestedSlots.push({
                    id: `slot_${pLoc}`,
                    page: 1,
                    xPct: 0,
                    yPct: 0,
                    wPct: 0,
                    hPct: 0,
                    docxLocator: pLoc,
                    docxTargetText: sg.text || undefined,
                    docxReplaceMode: 'clear',
                    detectedLabel: pendingSameCellClean || cleanSameCellLbl || '通用语言/Common Language',
                    mappedFieldKey: 'clearMask',
                    highlightSource: 'word_highlight',
                  });
                } else if (isCellPhoneCountryCodeLine && ccMatch) {
                  suggestedSlots.push({
                    id: `slot_${pLoc}_cc`,
                    page: 1,
                    xPct: 0,
                    yPct: 0,
                    wPct: 0,
                    hPct: 0,
                    docxLocator: pLoc,
                    docxTargetText: ccMatch[1],
                    docxReplaceMode: 'replace_sample',
                    detectedLabel: 'Cell-phone Country Code',
                    mappedFieldKey: 'phoneCountryCode',
                    highlightSource: 'ai_detected',
                  });
                  suggestedSlots.push({
                    id: `slot_${pLoc}`,
                    page: 1,
                    xPct: 0,
                    yPct: 0,
                    wPct: 0,
                    hPct: 0,
                    docxLocator: pLoc,
                    docxTargetText: sg.text || undefined,
                    docxReplaceMode: 'auto',
                    detectedLabel: pendingSameCellClean || cleanSameCellLbl || '手机/Cell-phone',
                    mappedFieldKey: 'phone',
                    highlightSource: 'word_highlight',
                  });
                } else {
                  let mappedKey = resolveContextualFieldKey(
                    sg.contextBefore || (paraCleanLbl !== sg.text ? paraCleanLbl : '') || cleanSameCellLbl,
                    cellSecCtx,
                    `${sg.contextAfter} ${sg.text}`.trim(),
                    currentDataRowHint
                  );
                  if (mappedKey === 'custom' && sg.fullBefore) {
                    mappedKey = resolveContextualFieldKey(
                      sg.fullBefore,
                      cellSecCtx,
                      `${sg.contextAfter} ${sg.text}`.trim(),
                      currentDataRowHint
                    );
                  }
                  if (mappedKey === 'custom') {
                    if (
                      pItem.pIdx >= 1 &&
                      /address|地址/i.test(directParagraphs[0]?.text || '') &&
                      /[:：]\s*$/.test((directParagraphs[0]?.text || '').trim()) &&
                      !/[:：]/.test(pItem.text)
                    ) {
                      mappedKey = 'clearMask';
                    } else {
                      mappedKey = resolveCellOrParaKey(
                        sg.contextBefore || cleanSameCellLbl || label,
                        `${sg.contextAfter} ${sg.text}`.trim()
                      );
                    }
                  }
                  if (!mappedKey.startsWith('checkbox') && mappedKey !== 'genderCheckText') {
                    suggestedSlots.push({
                      id: `slot_${pLoc}`,
                      page: 1,
                      xPct: 0,
                      yPct: 0,
                      wPct: 0,
                      hPct: 0,
                      docxLocator: pLoc,
                      docxTargetText: sg.text || undefined,
                      docxReplaceMode: 'auto',
                      detectedLabel: label,
                      mappedFieldKey: mappedKey,
                      highlightSource: 'word_highlight',
                    });
                  }
                }
              }
            } else {
              const pTrim = pItem.text.trim();
              const nextNonEmptyPara = directParagraphs
                .slice(dIdx + 1)
                .find((dp) => dp.text.trim().length > 0);
              const nextHlGroups =
                nextNonEmptyPara && nextNonEmptyPara.hasHighlight
                  ? extractHighlightedGroups(nextNonEmptyPara.xml)
                  : [];
              const nextIsStandaloneHlValue =
                Boolean(nextNonEmptyPara?.hasHighlight) &&
                nextHlGroups.length === 1 &&
                !nextHlGroups[0].contextBefore &&
                !/[:：]/.test(nextNonEmptyPara!.text);
              if (
                pTrim &&
                !hasDocxCheckboxMarkup(pItem.xml) &&
                !/_{3,}|\[\s*\]|\(\s{2,}\)/.test(pItem.text) &&
                !/[:：]\s*\S+/.test(pTrim) &&
                !/address|地址/i.test(pTrim) &&
                nextIsStandaloneHlValue
              ) {
                pendingCellLabelPara = pTrim;
                continue;
              }
              if (
                !isAgencyFixedPermanentBlock &&
                !(
                  /^\s*年\s*月\s*日\s*$/.test(pItem.text) &&
                  directParagraphs.some(
                    (dp) =>
                      dp.pIdx !== pItem.pIdx &&
                      dp.hasHighlight &&
                      /\b(?:dd|mm|yy)\b/i.test(dp.text)
                  )
                ) &&
                !(cellSecCtx === 'permanent_address' && isAgencyFixedPermanentBlock) &&
                !(cellSecCtx === 'referee' && /malishaedu|\+8618613114366|mmarufbd@/i.test(pItem.text))
              ) {
                const inlineSlots = extractInlineSlotsFromParagraphXml(
                  pItem.xml,
                  pLoc,
                  cellSecCtx,
                  alignedColHeader || prevCellText
                );
                suggestedSlots.push(...inlineSlots);
              }
            }
          }
        } else if (
          hasHighlight &&
          !(hasCheckboxXml && !/[A-Za-z0-9]/.test(text.replace(/[☐□☑☒✔✓■MaleFemaleYesNoSingleMarried]/gi, '')))
        ) {
          const hlRuns = extractHighlightedGroups(directTcXml);
          if (hlRuns.length >= 2) {
            hlRuns.forEach((grp, hlIdx) => {
              const hlLoc = `${locator}:hl:${hlIdx}`;
              const label =
                grp.contextBefore || alignedColHeader || prevCellText || aboveCellText || `Highlighted #${hlIdx + 1}`;
              let mappedKey = resolveContextualFieldKey(
                grp.contextBefore || '',
                cellEffectiveCtx,
                grp.contextAfter,
                currentDataRowHint
              );
              if (mappedKey === 'custom' && grp.fullBefore) {
                mappedKey = resolveContextualFieldKey(
                  grp.fullBefore,
                  cellEffectiveCtx,
                  grp.contextAfter,
                  currentDataRowHint
                );
              }
              if (mappedKey === 'custom') {
                const topicHead = text.split(/[:：]/)[0]?.trim() || '';
                mappedKey = resolveCellOrParaKey(
                  (grp.fullBefore || `${topicHead} ${grp.contextBefore || ''}`).trim() || label,
                  grp.contextAfter
                );
              }
              if (!mappedKey.startsWith('checkbox') && mappedKey !== 'genderCheckText') {
                suggestedSlots.push({
                  id: `slot_${hlLoc}`,
                  page: 1,
                  xPct: 0,
                  yPct: 0,
                  wPct: 0,
                  hPct: 0,
                  docxLocator: hlLoc,
                  docxTargetText: grp.text || undefined,
                  docxReplaceMode: 'auto',
                  detectedLabel: label,
                  mappedFieldKey: mappedKey,
                  highlightSource: 'word_highlight',
                });
              }
            });
          } else if (hlRuns.length === 1) {
            const singleGrp = hlRuns[0];
            const label =
              singleGrp.contextBefore ||
              alignedColHeader ||
              prevCellText ||
              text.replace(/_{2,}/g, '').replace(/[:：]\s*$/, '').trim() ||
              aboveCellText ||
              `Table Row ${rIdx + 1} Col ${cIdx + 1}`;
            const specificInlineLabel =
              singleGrp.contextBefore &&
              !/^(?:from|to|自|至|y|m|d|no\.?)$/i.test(singleGrp.contextBefore.trim())
                ? singleGrp.contextBefore
                : '';
            const mappedKey = resolveCellOrParaKey(
              specificInlineLabel || (isColumnarDataRow ? alignedColHeader : ''),
              singleGrp.contextAfter || singleGrp.text
            );
            if (!mappedKey.startsWith('checkbox') && mappedKey !== 'genderCheckText') {
              suggestedSlots.push({
                id: `slot_${locator}`,
                page: 1,
                xPct: 0,
                yPct: 0,
                wPct: 0,
                hPct: 0,
                docxLocator: locator,
                docxTargetText: singleGrp.text || undefined,
                docxReplaceMode: 'auto',
                detectedLabel: label,
                mappedFieldKey: mappedKey,
                highlightSource: 'word_highlight',
              });
            }
          }
        } else if (
          !hasNestedStructures &&
          isEmpty &&
          !hasEmbeddedImage &&
          isColumnarDataRow &&
          alignedColHeader &&
          !(tblSectionCtx === 'referee' && currentDataRowIdx >= 1)
        ) {
          const mappedKey = resolveContextualFieldKey(alignedColHeader, tblSectionCtx, '', currentDataRowHint);
          if (mappedKey !== 'custom' && mappedKey !== 'clearMask') {
            suggestedSlots.push({
              id: `slot_${locator}`,
              page: 1,
              xPct: 0,
              yPct: 0,
              wPct: 0,
              hPct: 0,
              docxLocator: locator,
              docxReplaceMode: 'auto',
              detectedLabel: alignedColHeader,
              mappedFieldKey: mappedKey,
              highlightSource: 'ai_detected',
            });
          }
        } else if (
          !hasNestedStructures &&
          isEmpty &&
          !hasEmbeddedImage &&
          prevCellText.length >= 2 &&
          !/[:：]\s*\S+/.test(prevCellText)
        ) {
          const isCommonLangNeighbor = /通用语言|common\s*language/i.test(prevCellText);
          const mappedKey = isCommonLangNeighbor
            ? 'nativeLanguage'
            : resolveContextualFieldKey(prevCellText, tblSectionCtx, '', currentDataRowHint);
          if (mappedKey !== 'custom') {
            suggestedSlots.push({
              id: `slot_${locator}`,
              page: 1,
              xPct: 0,
              yPct: 0,
              wPct: 0,
              hPct: 0,
              docxLocator: locator,
              docxReplaceMode: 'auto',
              detectedLabel: isCommonLangNeighbor
                ? '通用语言/Common Language'
                : prevCellText.replace(/[:：]\s*$/, '').trim(),
              mappedFieldKey: mappedKey,
              highlightSource: 'ai_detected',
            });
          }
        } else if (!hasNestedStructures || directParagraphs.some((p) => p.hasPortraitPhoto)) {
          const nextMeta = cIdx + 1 < cellMeta.length ? cellMeta[cIdx + 1] : null;
          const nextIsRightMergedPhoto =
            Boolean(nextMeta) &&
            rIdx <= 4 &&
            cIdx + 1 === cellMeta.length - 1 &&
            nextMeta!.text.length === 0 &&
            (nextMeta!.isVMergeRestart || nextMeta!.isVMergeContinue);
          const nextIsValueOrSplitDateCell =
            Boolean(nextMeta) &&
            !nextIsRightMergedPhoto &&
            (nextMeta!.text.length === 0 ||
              /(?:年.*月|月.*日|日.*年|month.*day.*year|year.*month.*day)/i.test(nextMeta!.text));
          const cellIsPureLabelForNextCell =
            nextIsValueOrSplitDateCell &&
            !markedText.includes('[___]') &&
            !/_{2,}/.test(text) &&
            !hasHighlight &&
            /[:：]\s*$/.test(text);

          if (!cellIsPureLabelForNextCell) {
            let cellSecCtx = cellEffectiveCtx;
            const useParaSubLoc = directParagraphs.length >= 2;
            for (const pItem of directParagraphs) {
              cellSecCtx = isBirthplaceCell
                ? 'birthplace'
                : advanceDocxSectionContext(pItem.text, cellSecCtx, { isGuangdongTechDocx });
              const pLoc = useParaSubLoc ? `${locator}:p:${pItem.pIdx}` : locator;
              if (pItem.hasPortraitPhoto && (rIdx <= 4 || cellSecCtx === 'basic')) {
                hasAnyPhotoSlot = true;
                suggestedSlots.push({
                  id: `slot_${pLoc}_photo`,
                  page: 1,
                  xPct: 0,
                  yPct: 0,
                  wPct: 0,
                  hPct: 0,
                  docxLocator: pLoc,
                  docxReplaceMode: 'photo',
                  detectedLabel: 'Applicant Photo (照片)',
                  mappedFieldKey: 'studentPhoto',
                  highlightSource: 'ai_detected',
                });
              }
              if (
                !hasNestedStructures &&
                !(cellSecCtx === 'permanent_address' && isAgencyFixedPermanentBlock) &&
                !(cellSecCtx === 'referee' && /malishaedu|\+8618613114366|mmarufbd@/i.test(pItem.text))
              ) {
                const inlineSlots = extractInlineSlotsFromParagraphXml(pItem.xml, pLoc, cellSecCtx, alignedColHeader || prevCellText);
                suggestedSlots.push(...inlineSlots);
              }
            }
            // If non-empty unhighlighted cell in an active columnar data row (e.g. Father/Mother/Education/WorkExp/Emergency sample text) wasn't captured inline, map it via alignedColHeader!
            // Keep unhighlighted non-empty referee rows (fixed agency referee blocks) untouched.
            const alreadyCaptured = suggestedSlots.some(
              (s) => s.docxLocator === locator || (s.docxLocator || '').startsWith(`${locator}:`)
            );
            if (
              !alreadyCaptured &&
              isColumnarDataRow &&
              alignedColHeader &&
              text.trim() &&
              tblSectionCtx !== 'referee'
            ) {
              const colKey = resolveContextualFieldKey(alignedColHeader, tblSectionCtx, '', currentDataRowHint);
              if (colKey !== 'custom') {
                suggestedSlots.push({
                  id: `slot_${locator}`,
                  page: 1,
                  xPct: 0,
                  yPct: 0,
                  wPct: 0,
                  hPct: 0,
                  docxLocator: locator,
                  docxTargetText: text.trim(),
                  docxReplaceMode: 'auto',
                  detectedLabel: alignedColHeader,
                  mappedFieldKey: colKey,
                  highlightSource: 'ai_detected',
                });
              }
            }
          }
        }

        // Recurse into nested tables & textboxes inside this cell
        let ntIdx = 0;
        let tbIdx = 0;
        for (const nested of nestedNodes) {
          if (nested.tag === 'w:tbl') {
            scanTable(nested.xml, `${locator}:nt:${ntIdx++}`);
          } else if (nested.tag === 'w:txbxContent') {
            const tbGt = findOpenTagEnd(nested.xml, 0);
            const tbEnd = nested.xml.lastIndexOf('</w:txbxContent>');
            if (tbGt >= 0 && tbEnd > tbGt) {
              scanContainer(nested.xml.slice(tbGt + 1, tbEnd), `${locator}:tb:${tbIdx++}`, {
                p: 0,
                t: 0,
              });
            }
          }
        }
      }

      if (isColumnarDataRow) {
        sectionDataRowIdx++;
      }

      tableRows.push(rowPreview);
      const rowSummary = rowPreview
        .map((c, cIndex) => {
          const m = cellMeta[cIndex];
          const tcXmlForMeta = m?.tcXml || '';
          const { maskedXml: directMeta } = maskXmlSubtrees(
            tcXmlForMeta,
            ['w:tbl', 'w:txbxContent'],
            Math.max(0, findOpenTagEnd(tcXmlForMeta, 0) + 1)
          );
          const hasImg = /<w:drawing\b|<w:pict\b|<v:imagedata\b/i.test(directMeta);
          const hasCb = hasDocxCheckboxMarkup(directMeta);
          const pNodes = extractDirectNodesByTags(directMeta, ['w:p'])
            .map((pNode, pIdx) => ({ pIdx, text: extractTextWithBlankMarkersFromXmlFragment(pNode.xml) }))
            .filter((p) => p.text.length > 0);
          const paraNote =
            pNodes.length >= 2
              ? ` {${pNodes.map((p) => `p:${p.pIdx}="${p.text}"`).join('; ')}}`
              : '';
          const colHdr = m ? getAlignedColHeader(m.gridStart, m.gridEnd) : '';
          const colHdrNote = colHdr ? `[colHeader="${colHdr}"]` : '';
          const tags = [
            c.hasWordHighlight ? '(HIGHLIGHTED)' : '',
            hasImg ? '(HAS_EMBEDDED_PHOTO)' : '',
            m?.isVMergeRestart && !m.text && cIndex === cellMeta.length - 1 ? '(PHOTO_BOX_VMERGE)' : '',
            m?.isVMergeContinue && !m.text ? '(VMERGE_CONT)' : '',
            hasCb ? '(CHECKBOX)' : '',
          ]
            .filter(Boolean)
            .join('');
          return `[${c.locator}]${colHdrNote} "${c.text || '<EMPTY>'}"${tags}${paraNote}`;
        })
        .join(' | ');
      textLines.push(rowSummary);
    }

    blocks.push({ kind: 'table', rows: tableRows });
  };

  const scanContainer = (
    containerXml: string,
    locPrefix: string,
    counters: { p: number; t: number }
  ): void => {
    const nodes = extractDirectNodesByTags(containerXml, ['w:p', 'w:tbl', 'w:sdt']);
    for (const node of nodes) {
      if (node.tag === 'w:sdt') {
        const sdtContents = extractDirectNodesByTags(
          node.xml,
          ['w:sdtContent'],
          Math.max(0, findOpenTagEnd(node.xml, 0) + 1)
        );
        for (const sc of sdtContents) {
          const scGt = findOpenTagEnd(sc.xml, 0);
          const scEnd = sc.xml.lastIndexOf('</w:sdtContent>');
          if (scGt >= 0 && scEnd > scGt) {
            scanContainer(sc.xml.slice(scGt + 1, scEnd), locPrefix, counters);
          }
        }
        continue;
      }

      if (node.tag === 'w:p') {
        const pIdx = counters.p++;
        const locator = locPrefix ? `${locPrefix}:p:${pIdx}` : `p:${pIdx}`;
        const pGt = findOpenTagEnd(node.xml, 0);
        const pStartOffset = pGt >= 0 ? pGt + 1 : 0;
        const { maskedXml: directPXml } = maskXmlSubtrees(
          node.xml,
          ['w:txbxContent'],
          pStartOffset
        );
        const text = extractTextFromXmlFragment(directPXml);
        const markedText = extractTextWithBlankMarkersFromXmlFragment(directPXml);
        const hasHighlight = hasHighlightedRunInXml(directPXml);
        const hasBlank = hasBlankUnderscoreOrBracket(text) || markedText.includes('[___]');
        const hasCb = hasDocxCheckboxMarkup(directPXml);
        const hasFloatingPhotoFrame =
          !locPrefix &&
          (pIdx <= 12 || (isGuetDocx && pIdx <= 80)) &&
          isPortraitOrPhotoFrameXml(directPXml);

        if (text) {
          docSectionCtx = advanceDocxSectionContext(text, docSectionCtx, { isGuangdongTechDocx });
        }

        if (hasFloatingPhotoFrame) {
          const hasBlip = /<a:blip\b|<v:imagedata\b/i.test(directPXml);
          if (!floatingPhotoCandidate || (!floatingPhotoCandidate.hasBlip && hasBlip)) {
            floatingPhotoCandidate = { locator, hasBlip };
          }
        }

        if (text || hasHighlight || hasCb || hasFloatingPhotoFrame) {
          blocks.push({
            kind: 'paragraph',
            locator,
            text: markedText || text,
            hasWordHighlight: hasHighlight,
            hasBlankPattern: hasBlank,
          });
          textLines.push(
            `[${locator}] ${markedText || text}${hasHighlight ? ' [WORD_HIGHLIGHT]' : ''}${hasCb ? ' [CHECKBOX]' : ''}${hasFloatingPhotoFrame ? ' [FLOATING_PHOTO_FRAME]' : ''}`
          );
        }

        if (hasHighlight) {
          const hlRuns = extractHighlightedGroups(directPXml);
          const emittedKeysInPara = new Set<string>();
          if (hlRuns.length >= 2) {
            hlRuns.forEach((grp, hlIdx) => {
              const hlLoc = `${locator}:hl:${hlIdx}`;
              const label = grp.contextBefore || text.slice(0, 60) || `Highlighted #${hlIdx + 1}`;
              let mappedKey = resolveContextualFieldKey(
                `${grp.contextBefore} ${grp.text}`.trim(),
                docSectionCtx,
                grp.contextAfter
              );
              if (mappedKey === 'custom' && grp.fullBefore) {
                mappedKey = resolveContextualFieldKey(
                  `${grp.fullBefore} ${grp.text}`.trim(),
                  docSectionCtx,
                  grp.contextAfter
                );
              }
              if (mappedKey === 'custom' && prevParaText) {
                mappedKey = resolveContextualFieldKey(
                  `${prevParaText} ${grp.fullBefore || grp.contextBefore} ${grp.text}`.trim(),
                  docSectionCtx,
                  grp.contextAfter
                );
              }
              if (mappedKey === 'custom') {
                const topicHead = text.split(/[:：]/)[0]?.trim() || '';
                if (topicHead && topicHead !== text.trim()) {
                  mappedKey = resolveContextualFieldKey(
                    `${topicHead} ${label} ${grp.text}`,
                    docSectionCtx,
                    grp.contextAfter
                  );
                }
              }
              if (!mappedKey.startsWith('checkbox') && mappedKey !== 'genderCheckText') {
                emittedKeysInPara.add(mappedKey);
                suggestedSlots.push({
                  id: `slot_${hlLoc}`,
                  page: 1,
                  xPct: 0,
                  yPct: 0,
                  wPct: 0,
                  hPct: 0,
                  docxLocator: hlLoc,
                  docxTargetText: grp.text || undefined,
                  docxReplaceMode: 'auto',
                  detectedLabel: label,
                  mappedFieldKey: mappedKey,
                  highlightSource: 'word_highlight',
                });
              }
            });
          } else if (hlRuns.length === 1) {
            const singleGrp = hlRuns[0];
            let mappedKey = resolveContextualFieldKey(
              singleGrp.contextBefore || text,
              docSectionCtx,
              singleGrp.contextAfter || singleGrp.text
            );
            if (mappedKey === 'custom' && singleGrp.fullBefore) {
              mappedKey = resolveContextualFieldKey(
                `${singleGrp.fullBefore} ${singleGrp.text}`.trim(),
                docSectionCtx,
                singleGrp.contextAfter || singleGrp.text
              );
            }
            if (!mappedKey.startsWith('checkbox') && mappedKey !== 'genderCheckText') {
              emittedKeysInPara.add(mappedKey);
              suggestedSlots.push({
                id: `slot_${locator}`,
                page: 1,
                xPct: 0,
                yPct: 0,
                wPct: 0,
                hPct: 0,
                docxLocator: locator,
                docxTargetText: singleGrp.text || undefined,
                docxReplaceMode: 'auto',
                detectedLabel:
                  singleGrp.contextBefore ||
                  text.replace(/_{2,}/g, '').replace(/[:：]\s*$/, '').trim() ||
                  'Highlighted Field',
                mappedFieldKey: mappedKey,
                highlightSource: 'word_highlight',
              });
            }
          }

          // Catch mixed narrative lines where a field after "Label:" is underlined but accidentally left unhighlighted (e.g. "Nationality: YEMENI)" inside a highlighted paragraph)
          const rNodes = extractDirectNodesByTags(directPXml, ['w:r']);
          let cumBeforeRun = '';
          for (let rIdx = 0; rIdx < rNodes.length; rIdx++) {
            const rXml = rNodes[rIdx].xml;
            const rTxt = extractTextFromXmlFragment(rXml);
            if (hasRunUnderline(rXml) && !hasWordHighlightMarker(rXml)) {
              const tailLabelM = cumBeforeRun.match(/([^\n\r,，(（;；]{2,40}[:：])\s*$/);
              if (tailLabelM) {
                const rawPref = tailLabelM[1].trim();
                const supKey = resolveContextualFieldKey(rawPref, docSectionCtx);
                if (
                  !emittedKeysInPara.has(supKey) &&
                  ['nationality', 'passportNumber', 'fatherIdOrPassport', 'fatherName', 'fullName'].includes(supKey)
                ) {
                  let uText = rTxt;
                  let lookIdx = rIdx + 1;
                  while (
                    lookIdx < rNodes.length &&
                    hasRunUnderline(rNodes[lookIdx].xml) &&
                    !hasWordHighlightMarker(rNodes[lookIdx].xml)
                  ) {
                    uText += extractTextFromXmlFragment(rNodes[lookIdx].xml);
                    lookIdx++;
                  }
                  const trimmedU = uText.trim();
                  if (trimmedU && !/^[_\s\u00A0]+$/.test(trimmedU)) {
                    emittedKeysInPara.add(supKey);
                    suggestedSlots.push({
                      id: `slot_${locator}_sup_${rIdx}`,
                      page: 1,
                      xPct: 0,
                      yPct: 0,
                      wPct: 0,
                      hPct: 0,
                      docxLocator: locator,
                      docxLabelPrefix: rawPref,
                      docxTargetText: trimmedU,
                      docxReplaceMode: 'replace_after_label',
                      detectedLabel: rawPref.replace(/[:：]\s*$/, '').trim(),
                      mappedFieldKey: supKey,
                      highlightSource: 'ai_detected',
                    });
                  } else if (rTxt.length >= 2 || /<w:tab\b/i.test(rXml)) {
                    emittedKeysInPara.add(supKey);
                    suggestedSlots.push({
                      id: `slot_${locator}_sup_${rIdx}`,
                      page: 1,
                      xPct: 0,
                      yPct: 0,
                      wPct: 0,
                      hPct: 0,
                      docxLocator: locator,
                      docxLabelPrefix: rawPref,
                      docxTargetText: '__UNDERLINE_BLANK__#1',
                      docxReplaceMode: 'replace_sample',
                      detectedLabel: rawPref.replace(/[:：]\s*$/, '').trim(),
                      mappedFieldKey: supKey,
                      highlightSource: 'ai_detected',
                    });
                  }
                }
              }
            }
            cumBeforeRun += rTxt;
          }
        } else {
          const inlineSlots = extractInlineSlotsFromParagraphXml(directPXml, locator, docSectionCtx);
          suggestedSlots.push(...inlineSlots);
        }

        if (text) {
          prevParaText = text;
        }

        // Recurse into any <w:txbxContent> text boxes embedded inside this paragraph
        const tbNodes = extractDirectNodesByTags(node.xml, ['w:txbxContent'], pStartOffset);
        tbNodes.forEach((tb, tbIdx) => {
          const tbGt = findOpenTagEnd(tb.xml, 0);
          const tbEnd = tb.xml.lastIndexOf('</w:txbxContent>');
          if (tbGt >= 0 && tbEnd > tbGt) {
            scanContainer(tb.xml.slice(tbGt + 1, tbEnd), `${locator}:tb:${tbIdx}`, {
              p: 0,
              t: 0,
            });
          }
        });
      } else if (node.tag === 'w:tbl') {
        const tIdx = counters.t++;
        const tblPrefix = locPrefix ? `${locPrefix}:t:${tIdx}` : `t:${tIdx}`;
        scanTable(node.xml, tblPrefix);
      }
    }
  };

  scanContainer(bodyXml, '', { p: 0, t: 0 });

  if (isYoujiangDocx) {
    const tblNodes = extractDirectNodesByTags(bodyXml, ['w:tbl']);
    if (tblNodes.length > 0) {
      const trNodes = extractDirectNodesByTags(
        tblNodes[0].xml,
        ['w:tr'],
        Math.max(0, findOpenTagEnd(tblNodes[0].xml, 0) + 1)
      );
      if (trNodes.length > 0) {
        const tcNodes = extractDirectNodesByTags(
          trNodes[0].xml,
          ['w:tc'],
          Math.max(0, findOpenTagEnd(trNodes[0].xml, 0) + 1)
        );
        if (tcNodes.length > 0) {
          const pNodes = extractDirectNodesByTags(
            tcNodes[0].xml,
            ['w:p'],
            Math.max(0, findOpenTagEnd(tcNodes[0].xml, 0) + 1)
          );
          let inPermBlock = false;
          for (let pIdx = 0; pIdx < pNodes.length; pIdx++) {
            const pText = extractTextFromXmlFragment(pNodes[pIdx].xml);
            const pLoc = `t:0:r:0:c:0:p:${pIdx}`;
            if (/永久通讯地址|permanent\s*address\/address\s*for\s*receiving\s*jw202/i.test(pText)) {
              inPermBlock = true;
              continue;
            }
            if (!inPermBlock) continue;
            if (/city\s*:/i.test(pText) && /province\s*:/i.test(pText) && /country\s*:/i.test(pText)) {
              // Remove any stale generic slots previously attached to this line
              for (let i = suggestedSlots.length - 1; i >= 0; i--) {
                if (suggestedSlots[i].docxLocator === pLoc) suggestedSlots.splice(i, 1);
              }
              suggestedSlots.push(
                {
                  id: `slot_yj_perm_city`,
                  page: 1,
                  xPct: 0,
                  yPct: 0,
                  wPct: 0,
                  hPct: 0,
                  docxLocator: pLoc,
                  docxLabelPrefix: 'City:',
                  docxReplaceMode: 'replace_after_label',
                  detectedLabel: 'Permanent Address - City',
                  mappedFieldKey: 'addressCity',
                  highlightSource: 'ai_detected',
                },
                {
                  id: `slot_yj_perm_province`,
                  page: 1,
                  xPct: 0,
                  yPct: 0,
                  wPct: 0,
                  hPct: 0,
                  docxLocator: pLoc,
                  docxLabelPrefix: 'Province:',
                  docxReplaceMode: 'replace_after_label',
                  detectedLabel: 'Permanent Address - Province',
                  mappedFieldKey: 'addressProvince',
                  highlightSource: 'ai_detected',
                },
                {
                  id: `slot_yj_perm_country`,
                  page: 1,
                  xPct: 0,
                  yPct: 0,
                  wPct: 0,
                  hPct: 0,
                  docxLocator: pLoc,
                  docxLabelPrefix: 'Country:',
                  docxReplaceMode: 'replace_after_label',
                  detectedLabel: 'Permanent Address - Country',
                  mappedFieldKey: 'addressCountry',
                  highlightSource: 'ai_detected',
                },
                {
                  id: `slot_yj_perm_zip`,
                  page: 1,
                  xPct: 0,
                  yPct: 0,
                  wPct: 0,
                  hPct: 0,
                  docxLocator: pLoc,
                  docxLabelPrefix: 'Postal Code:',
                  docxReplaceMode: 'replace_after_label',
                  detectedLabel: 'Permanent Address - Postal Code',
                  mappedFieldKey: 'addressZip',
                  highlightSource: 'ai_detected',
                }
              );
            } else if (/^\s*address\s*:/i.test(pText)) {
              for (let i = suggestedSlots.length - 1; i >= 0; i--) {
                if (suggestedSlots[i].docxLocator === pLoc) suggestedSlots.splice(i, 1);
              }
              suggestedSlots.push({
                id: `slot_yj_perm_address`,
                page: 1,
                xPct: 0,
                yPct: 0,
                wPct: 0,
                hPct: 0,
                docxLocator: pLoc,
                docxLabelPrefix: 'Address:',
                docxReplaceMode: 'replace_after_label',
                detectedLabel: 'Permanent Address - Full Address',
                mappedFieldKey: 'address',
                highlightSource: 'ai_detected',
              });
            } else if (/phone\s*number\s*:/i.test(pText) && /email\s*:/i.test(pText)) {
              for (let i = suggestedSlots.length - 1; i >= 0; i--) {
                if (suggestedSlots[i].docxLocator === pLoc) suggestedSlots.splice(i, 1);
              }
              suggestedSlots.push(
                {
                  id: `slot_yj_perm_phone`,
                  page: 1,
                  xPct: 0,
                  yPct: 0,
                  wPct: 0,
                  hPct: 0,
                  docxLocator: pLoc,
                  docxLabelPrefix: 'Phone Number:',
                  docxReplaceMode: 'replace_after_label',
                  detectedLabel: 'Permanent Address - Phone Number',
                  mappedFieldKey: 'phone',
                  highlightSource: 'ai_detected',
                },
                {
                  id: `slot_yj_perm_email`,
                  page: 1,
                  xPct: 0,
                  yPct: 0,
                  wPct: 0,
                  hPct: 0,
                  docxLocator: pLoc,
                  docxLabelPrefix: 'Email:',
                  docxReplaceMode: 'replace_after_label',
                  detectedLabel: 'Permanent Address - Email',
                  mappedFieldKey: 'email',
                  highlightSource: 'ai_detected',
                }
              );
            } else if (/if\s*inconsistent|如不一致请写明/i.test(pText)) {
              for (const s of suggestedSlots) {
                if (s.docxLocator === pLoc || (s.docxLocator || '').startsWith(`${pLoc}:hl:`)) {
                  s.mappedFieldKey = 'clearMask';
                  s.docxReplaceMode = 'clear';
                  s.detectedLabel = '如不一致请写明 If inconsistent, please specify (keep empty)';
                }
              }
              inPermBlock = false;
            }
          }
        }
      }
    }
  }

  if (isBeihangScholarshipDocx) {
    // 1. Remove wrongly mapped GPA (r:12:c:3) and Awards (r:14:c:1) slots so they stay completely blank
    for (let i = suggestedSlots.length - 1; i >= 0; i--) {
      const s = suggestedSlots[i];
      if (
        s.docxLocator === 't:0:r:12:c:3' ||
        s.docxLocator === 't:0:r:14:c:1' ||
        s.docxLocator === 't:0:r:10:c:1' ||
        s.docxLocator === 't:0:r:10:c:3' ||
        (s.docxLocator || '').startsWith('t:0:r:11:c:3')
      ) {
        suggestedSlots.splice(i, 1);
      }
    }
    // 2. Fix Address (r:7:c:1) and Personal Statement high school (r:16:c:1)
    for (const s of suggestedSlots) {
      if (s.docxLocator === 't:0:r:7:c:1') {
        s.mappedFieldKey = 'address';
        s.detectedLabel = '联系地址 Address';
      } else if (s.docxLocator === 't:0:r:16:c:1') {
        s.mappedFieldKey = 'seniorHighSchool';
        s.detectedLabel = 'Personal Statement - High School';
      }
    }
    // 3. Add School Applied for (always rendered as BEIHANG UNIVERSITY), Major Applied for, and Study Duration split slots
    suggestedSlots.push(
      {
        id: 'slot_t:0:r:10:c:1',
        page: 1,
        xPct: 0,
        yPct: 0,
        wPct: 0,
        hPct: 0,
        docxLocator: 't:0:r:10:c:1',
        docxReplaceMode: 'auto',
        detectedLabel: '申请学院 School Applied for (Always BEIHANG UNIVERSITY)',
        mappedFieldKey: 'custom',
        highlightSource: 'ai_detected',
      },
      {
        id: 'slot_t:0:r:10:c:3',
        page: 1,
        xPct: 0,
        yPct: 0,
        wPct: 0,
        hPct: 0,
        docxLocator: 't:0:r:10:c:3',
        docxReplaceMode: 'auto',
        detectedLabel: '申请专业 Major Applied for',
        mappedFieldKey: 'targetMajor',
        docxTargetText: 'International Economics and Trade',
        highlightSource: 'ai_detected',
      },
      {
        id: 'slot_bh_study_start_year',
        page: 1,
        xPct: 0,
        yPct: 0,
        wPct: 0,
        hPct: 0,
        docxLocator: 't:0:r:11:c:3:p:0',
        docxTargetText: '__BEFORE_UNIT__:年#1',
        docxReplaceMode: 'replace_after_label',
        detectedLabel: 'Study Duration - Start Year',
        mappedFieldKey: 'studyStartYear',
        highlightSource: 'ai_detected',
      },
      {
        id: 'slot_bh_study_start_month',
        page: 1,
        xPct: 0,
        yPct: 0,
        wPct: 0,
        hPct: 0,
        docxLocator: 't:0:r:11:c:3:p:0',
        docxTargetText: '__BEFORE_UNIT__:月#1',
        docxReplaceMode: 'replace_after_label',
        detectedLabel: 'Study Duration - Start Month',
        mappedFieldKey: 'studyStartMonth',
        highlightSource: 'ai_detected',
      },
      {
        id: 'slot_bh_study_end_year',
        page: 1,
        xPct: 0,
        yPct: 0,
        wPct: 0,
        hPct: 0,
        docxLocator: 't:0:r:11:c:3:p:1',
        docxTargetText: '__BEFORE_UNIT__:年#1',
        docxReplaceMode: 'replace_after_label',
        detectedLabel: 'Study Duration - End Year',
        mappedFieldKey: 'studyEndYear',
        highlightSource: 'ai_detected',
      },
      {
        id: 'slot_bh_study_end_month',
        page: 1,
        xPct: 0,
        yPct: 0,
        wPct: 0,
        hPct: 0,
        docxLocator: 't:0:r:11:c:3:p:1',
        docxTargetText: '__BEFORE_UNIT__:月#1',
        docxReplaceMode: 'replace_after_label',
        detectedLabel: 'Study Duration - End Month',
        mappedFieldKey: 'studyEndMonth',
        highlightSource: 'ai_detected',
      }
    );
  }

  if (isBeihangIntegrityDocx) {
    const isIntroLbl = (s: OfflineFormSlot) =>
      /solemnly\s*understand|本人郑重承诺/i.test(`${s.detectedLabel || ''} ${s.docxLabelPrefix || ''}`);
    const isNameLbl = (s: OfflineFormSlot) => {
      const txt = `${s.detectedLabel || ''} ${s.docxLabelPrefix || ''}`;
      return /承诺人姓名|full\s*name\s*\(\s*as\s*in\s*your\s*passport\s*\)/i.test(txt) && !/签名|signature/i.test(txt);
    };
    const isPassportLbl = (s: OfflineFormSlot) =>
      /身份证件类型及号码|type\s*&\s*no\.?\s*of\s*identity\s*document/i.test(`${s.detectedLabel || ''} ${s.docxLabelPrefix || ''}`);

    for (let i = suggestedSlots.length - 1; i >= 0; i--) {
      if (isIntroLbl(suggestedSlots[i])) {
        suggestedSlots.splice(i, 1);
      }
    }
    let hasNameSlot = false;
    let hasPassportSlot = false;
    for (const s of suggestedSlots) {
      if (isPassportLbl(s)) {
        hasPassportSlot = true;
        s.docxLocator = s.docxLocator ? s.docxLocator.replace(/:hl:\d+$/, '') : s.docxLocator;
        s.docxReplaceMode = 'replace_after_label';
        s.docxTargetText = undefined;
        s.mappedFieldKey = 'passportNumber';
        s.docxLabelPrefix = s.docxLabelPrefix?.trim() || '身份证件类型及号码：';
        s.detectedLabel = '身份证件类型及号码 / Type & No. of Identity Document';
      } else if (isNameLbl(s)) {
        hasNameSlot = true;
        s.docxLocator = s.docxLocator ? s.docxLocator.replace(/:hl:\d+$/, '') : s.docxLocator;
        s.docxReplaceMode = 'replace_after_label';
        s.docxTargetText = undefined;
        s.mappedFieldKey = 'fullName';
        s.docxLabelPrefix = s.docxLabelPrefix?.trim() || '承诺人姓名（与护照一致）：';
        s.detectedLabel = '承诺人姓名（与护照一致） / Full Name (As in your passport)';
      }
    }
    if (!hasNameSlot || !hasPassportSlot) {
      const topParas = extractDirectNodesByTags(bodyXml, ['w:p', 'w:tbl', 'w:sdt']);
      let pIdx = 0;
      for (const node of topParas) {
        if (node.tag !== 'w:p') continue;
        const loc = `p:${pIdx++}`;
        const pTxt = extractTextFromXmlFragment(node.xml);
        if (!hasNameSlot && /承诺人姓名|full\s*name\s*\(\s*as\s*in\s*your\s*passport\s*\)/i.test(pTxt) && !/签名|signature/i.test(pTxt) && /[:：]/.test(pTxt)) {
          hasNameSlot = true;
          suggestedSlots.push({
            id: `slot_bh_integrity_name_${loc}`,
            page: 1,
            xPct: 0,
            yPct: 0,
            wPct: 0,
            hPct: 0,
            docxLocator: loc,
            docxLabelPrefix: '承诺人姓名（与护照一致）：',
            docxReplaceMode: 'replace_after_label',
            detectedLabel: '承诺人姓名（与护照一致） / Full Name (As in your passport)',
            mappedFieldKey: 'fullName',
            highlightSource: 'ai_detected',
          });
        } else if (!hasPassportSlot && /身份证件类型及号码|type\s*&\s*no\.?\s*of\s*identity\s*document/i.test(pTxt) && /[:：]/.test(pTxt)) {
          hasPassportSlot = true;
          suggestedSlots.push({
            id: `slot_bh_integrity_passport_${loc}`,
            page: 1,
            xPct: 0,
            yPct: 0,
            wPct: 0,
            hPct: 0,
            docxLocator: loc,
            docxLabelPrefix: '身份证件类型及号码：',
            docxReplaceMode: 'replace_after_label',
            detectedLabel: '身份证件类型及号码 / Type & No. of Identity Document',
            mappedFieldKey: 'passportNumber',
            highlightSource: 'ai_detected',
          });
        }
      }
    }
  }

  const fp = floatingPhotoCandidate as { locator: string; hasBlip: boolean } | null;
  if (!hasAnyPhotoSlot && fp) {
    suggestedSlots.push({
      id: `slot_${fp.locator}_photo`,
      page: 1,
      xPct: 0,
      yPct: 0,
      wPct: 0,
      hPct: 0,
      docxLocator: fp.locator,
      docxReplaceMode: 'photo',
      detectedLabel: 'Applicant Photo (照片)',
      mappedFieldKey: 'studentPhoto',
      highlightSource: 'ai_detected',
    });
  }

  // Also scan header/footer XML parts if highlights or blank patterns exist there
  const headerFooterPaths = getHeaderFooterPathsFromZip(zip);
  for (const partPath of headerFooterPaths) {
    const partFile = zip.file(partPath);
    if (!partFile) continue;
    const partXml = await partFile.async('string');
    const slice = extractXmlContainerSlice(partXml, /<w:(?:hdr|ftr)\b[^>]*>([\s\S]*?)<\/w:(?:hdr|ftr)>/);
    const partInner = slice ? slice.inner : partXml;
    if (!hasHighlightedRunInXml(partInner) && !/_{3,}/.test(extractTextFromXmlFragment(partInner))) {
      continue;
    }
    const baseName = path.posix.basename(partPath);
    scanContainer(partInner, baseName, { p: 0, t: 0 });
  }

  // Enforce Rule #5: keep Gender / Marital / English Proficiency option-group checkboxes; drop arbitrary unrequested checkboxes
  // For GUET forms, strictly keep ONLY yellow-highlighted slots and the applicant photo slot so red warnings, red headers, emails, checkboxes, and empty tables remain untouched.
  const filteredSlots = suggestedSlots.filter((s) => {
    if (
      isGuetDocx &&
      s.highlightSource !== 'word_highlight' &&
      s.mappedFieldKey !== 'studentPhoto'
    ) {
      return false;
    }
    const isManagedOptionCb =
      s.mappedFieldKey === 'genderCheckText' ||
      s.mappedFieldKey === 'sponsorGenderCheckText' ||
      s.mappedFieldKey === 'maritalCheckText' ||
      s.mappedFieldKey === 'englishCheckText';
    if (isManagedOptionCb) return true;
    return !s.mappedFieldKey.startsWith('checkbox');
  });

  return {
    blocks,
    suggestedSlots: filteredSlots.map((slot) => ({
      ...slot,
      parserVersion: CURRENT_DOCX_PARSER_VERSION,
    })),
    plainTextSummary: textLines.join('\n').slice(0, 28000),
  };
}

export function extractHighlightedGroups(xml: string): Array<{
  index: number;
  text: string;
  contextBefore: string;
  contextAfter: string;
  fullBefore: string;
}> {
  const { maskedXml } = maskXmlSubtrees(xml, ['w:tbl', 'w:txbxContent']);
  const groups: Array<{
    index: number;
    text: string;
    contextBefore: string;
    contextAfter: string;
    fullBefore: string;
  }> = [];
  const runRegex = /<w:r\b[\s\S]*?<\/w:r>/g;
  let m: RegExpExecArray | null;
  let runningText = '';
  let cumulativeText = '';
  let inGroup = false;
  let currentGroupText = '';
  let currentBefore = '';
  let currentFullBefore = '';
  let prevRunEnd = 0;
  let pendingAfterIdx = -1;

  while ((m = runRegex.exec(maskedXml)) !== null) {
    const between = maskedXml.slice(prevRunEnd, m.index);
    prevRunEnd = m.index + m[0].length;
    if (/<\/w:p>/.test(between)) {
      if (inGroup) {
        groups.push({
          index: groups.length,
          text: currentGroupText.trim(),
          contextBefore: currentBefore,
          contextAfter: '',
          fullBefore: currentFullBefore,
        });
        inGroup = false;
        currentGroupText = '';
      }
      pendingAfterIdx = -1;
      runningText = '';
      cumulativeText = '';
    }

    const runXml = m[0];
    const runRawTxt = (() => {
      const withBreaks = runXml.replace(/<w:br\b[^>]*\/>/g, ' ').replace(/<w:tab\b[^>]*\/>/g, ' ');
      let out = '';
      const tRe = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g;
      let tm: RegExpExecArray | null;
      while ((tm = tRe.exec(withBreaks)) !== null) {
        out += decodeXmlEntities(tm[1]);
      }
      return out;
    })();
    const runTxt = runRawTxt.trim();
    const isHl = hasWordHighlightMarker(runXml);
    if (isHl) {
      pendingAfterIdx = -1;
      if (!inGroup) {
        inGroup = true;
        currentBefore = runningText.replace(/[:：]\s*$/, '').trim().slice(-64);
        currentFullBefore = cumulativeText.replace(/\s+/g, ' ').trim().slice(-220);
        currentGroupText = runRawTxt;
      } else {
        currentGroupText += runRawTxt;
      }
      cumulativeText += runRawTxt;
    } else {
      if (inGroup) {
        groups.push({
          index: groups.length,
          text: currentGroupText.trim(),
          contextBefore: currentBefore,
          contextAfter: runTxt.slice(0, 24),
          fullBefore: currentFullBefore,
        });
        pendingAfterIdx = runTxt ? -1 : groups.length - 1;
        inGroup = false;
        currentGroupText = '';
        runningText = '';
      } else if (pendingAfterIdx >= 0 && runTxt) {
        groups[pendingAfterIdx].contextAfter = runTxt.slice(0, 24);
        pendingAfterIdx = -1;
      }
      runningText += runRawTxt;
      cumulativeText += runRawTxt;
    }
  }
  if (inGroup) {
    groups.push({
      index: groups.length,
      text: currentGroupText.trim(),
      contextBefore: currentBefore,
      contextAfter: '',
      fullBefore: currentFullBefore,
    });
  }
  return groups;
}

