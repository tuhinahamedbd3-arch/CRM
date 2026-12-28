import path from 'node:path';
import JSZip from 'jszip';
import { PDFDocument, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import { PNG } from 'pngjs';
import type { OfflineFormFormat, OfflineFormSlot } from '../../types/crm.ts';
import { getRuntimeCrmConfig } from '../runtimeConfig.ts';
import { findNthLabelMatch } from './docxParser.ts';
import {
  buildConcatTextFromRuns,
  centerPadForBlank,
  centerStandaloneTableCellXml,
  decodeXmlEntities,
  encodeXmlEntities,
  enforceNumericOnlyDateUnderlinesInXml,
  ensureWhiteBackgroundPhotoBuffer,
  extractCleanRPrFromXml,
  extractDirectNodesByTags,
  extractTextFromXmlFragment,
  extractXmlContainerSlice,
  findMatchingTagEnd,
  findOpenTagEnd,
  fitAspectBox,
  getHeaderFooterPathsFromZip,
  getImagePixelDimensions,
  hasDocxCheckboxMarkup,
  hasRunUnderline,
  hasWordHighlightMarker,
  isCheckboxSymTag,
  getCheckboxSymToggledChar,
  isValidDateUnitOccurrence,
  maskXmlSubtrees,
  parseDocxExtentSize,
  replaceCharRangeWithStyledRunInMaskedXml,
  spliceTextRangeInMaskedDocxXml,
  stripBoldFromRPr,
  stripRunHighlightMarkers,
  unmaskXmlSubtrees,
} from './docxXmlUtils.ts';
import { embedSignaturesIntoDocxZip } from './signatureEmbedder.ts';
import {
  analyzeSlotTypography,
  extractPdfPageTextMetrics,
  stripYellowHighlightsAndCollectRules,
  type PdfHorizontalRule,
  type PdfTextMetric,
} from './pdfEngine.ts';

export function toggleCheckboxSymTagsInXml(
  xml: string,
  evaluateOption: (optText: string) => boolean | null
): { xml: string; toggledCount: number } {
  const symMatches: Array<{ start: number; end: number; tag: string }> = [];
  const symRe = /<w:sym\b[^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = symRe.exec(xml)) !== null) {
    if (isCheckboxSymTag(m[0])) {
      symMatches.push({ start: m.index, end: m.index + m[0].length, tag: m[0] });
    }
  }
  if (symMatches.length === 0) return { xml, toggledCount: 0 };

  let out = '';
  let cursor = 0;
  let toggledCount = 0;

  for (let i = 0; i < symMatches.length; i++) {
    const cur = symMatches[i];
    const pClose = xml.indexOf('</w:p>', cur.end);
    const nextSymStart = i + 1 < symMatches.length ? symMatches[i + 1].start : xml.length;
    const afterBound = pClose >= 0 ? Math.min(pClose, nextSymStart) : nextSymStart;
    const afterText = extractTextFromXmlFragment(xml.slice(cur.end, afterBound)).trim();

    let decision = afterText ? evaluateOption(afterText) : null;
    if (decision === null) {
      const prevSymEnd = i > 0 ? symMatches[i - 1].end : 0;
      const pOpen = xml.lastIndexOf('<w:p', cur.start);
      const beforeBound = Math.max(prevSymEnd, pOpen >= 0 ? pOpen : 0);
      const beforeText = extractTextFromXmlFragment(xml.slice(beforeBound, cur.start)).trim();
      if (beforeText) decision = evaluateOption(beforeText);
    }

    out += xml.slice(cursor, cur.start);
    if (decision !== null) {
      const nextChar = getCheckboxSymToggledChar(cur.tag, decision);
      const updatedTag = /\bw:char=["'][^"']*["']/i.test(cur.tag)
        ? cur.tag.replace(/(\bw:char=["'])[^"']*(["'])/i, `$1${nextChar}$2`)
        : cur.tag.replace(/\/?>$/, (endTok) => ` w:char="${nextChar}"${endTok}`);
      out += updatedTag;
      toggledCount++;
    } else {
      out += cur.tag;
    }
    cursor = cur.end;
  }

  out += xml.slice(cursor);
  return { xml: out, toggledCount };
}

export function stripAllCheckboxHighlights(xml: string): string {
  return xml.replace(/<w:rPr\b[\s\S]*?<\/w:rPr>/gi, (rPrXml) => stripRunHighlightMarkers(rPrXml));
}

export function toggleCheckboxesInDocxFragment(
  fragmentXml: string,
  slot: OfflineFormSlot,
  newValue: string
): string {
  const { maskedXml, placeholders } = maskXmlSubtrees(fragmentXml, ['w:tbl', 'w:txbxContent']);
  const restoreMasks = (xml: string): string => unmaskXmlSubtrees(xml, placeholders);

  let updated = maskedXml;

  if (slot.mappedFieldKey === 'genderCheckText' || slot.mappedFieldKey === 'sponsorGenderCheckText') {
    const trimmedGender = (newValue || '').trim();
    const femaleChecked =
      /\[X\]\s*(?:Female|女)/i.test(trimmedGender) ||
      (/^(?:female|f|女)$/i.test(trimmedGender) && !/\[X\]\s*Male/i.test(trimmedGender));
    const maleChecked =
      /\[X\]\s*(?:Male|男)/i.test(trimmedGender) ||
      (!femaleChecked && /^(?:male|m|男)$/i.test(trimmedGender));

    if (maleChecked || femaleChecked) {
      const symRes = toggleCheckboxSymTagsInXml(updated, (optText) => {
        if (/女|female/i.test(optText)) return femaleChecked;
        if (/男|\bmale\b/i.test(optText)) return maleChecked;
        return null;
      });
      updated = symRes.xml;
    }

    const { fullText } = buildConcatTextFromRuns(updated);
    const maleM = fullText.match(/([☐□☑☒✔✓■]|\[\s*[xX✓✔ ]?\s*\])\s*(?:男(?:\s*\/\s*Male)?|Male)/i);
    if (maleM && maleM.index !== undefined) {
      const sym = maleM[1];
      const repSym = sym.startsWith('[') ? (maleChecked ? '[X]' : '[ ]') : maleChecked ? '☑' : '☐';
      updated = spliceTextRangeInMaskedDocxXml(
        updated,
        maleM.index,
        maleM.index + sym.length,
        repSym
      );
    }
    const afterMale = buildConcatTextFromRuns(updated).fullText;
    const femaleM = afterMale.match(/([☐□☑☒✔✓■]|\[\s*[xX✓✔ ]?\s*\])\s*(?:女(?:\s*\/\s*Female)?|Female)/i);
    if (femaleM && femaleM.index !== undefined) {
      const sym = femaleM[1];
      const repSym = sym.startsWith('[')
        ? femaleChecked
          ? '[X]'
          : '[ ]'
        : femaleChecked
        ? '☑'
        : '☐';
      updated = spliceTextRangeInMaskedDocxXml(
        updated,
        femaleM.index,
        femaleM.index + sym.length,
        repSym
      );
    } else if (femaleChecked && !/<w:sym\b/i.test(updated)) {
      const bareFemale = afterMale.match(/(?:Female|女)/i);
      if (bareFemale && bareFemale.index !== undefined) {
        updated = spliceTextRangeInMaskedDocxXml(
          updated,
          bareFemale.index,
          bareFemale.index + bareFemale[0].length,
          `☑ ${bareFemale[0]}`
        );
      }
    }
    updated = stripAllCheckboxHighlights(updated);
    return restoreMasks(updated);
  }

  if (slot.mappedFieldKey === 'maritalCheckText') {
    const trimmed = (newValue || '').trim();
    const marriedChecked =
      /\[X\]\s*(?:Married|已婚)/i.test(trimmed) ||
      (/^(?:married|已婚)$/i.test(trimmed) && !/\[X\]\s*(?:Single|单身|未婚)/i.test(trimmed));
    const singleChecked = !marriedChecked;

    const symRes = toggleCheckboxSymTagsInXml(updated, (optText) => {
      if (/已婚|married/i.test(optText)) return marriedChecked;
      if (/单身|未婚|single/i.test(optText)) return singleChecked;
      return null;
    });
    updated = symRes.xml;

    const { fullText } = buildConcatTextFromRuns(updated);
    const singleM = fullText.match(
      /([☐□☑☒✔✓■]|\[\s*[xX✓✔ ]?\s*\])\s*(?:(?:单身|未婚)(?:\s*\/\s*Single)?|Single)/i
    );
    if (singleM && singleM.index !== undefined) {
      const sym = singleM[1];
      const repSym = sym.startsWith('[') ? (singleChecked ? '[X]' : '[ ]') : singleChecked ? '☑' : '☐';
      updated = spliceTextRangeInMaskedDocxXml(
        updated,
        singleM.index,
        singleM.index + sym.length,
        repSym
      );
    }
    const afterSingle = buildConcatTextFromRuns(updated).fullText;
    const marriedM = afterSingle.match(
      /([☐□☑☒✔✓■]|\[\s*[xX✓✔ ]?\s*\])\s*(?:已婚(?:\s*\/\s*Married)?|Married)/i
    );
    if (marriedM && marriedM.index !== undefined) {
      const sym = marriedM[1];
      const repSym = sym.startsWith('[') ? (marriedChecked ? '[X]' : '[ ]') : marriedChecked ? '☑' : '☐';
      updated = spliceTextRangeInMaskedDocxXml(
        updated,
        marriedM.index,
        marriedM.index + sym.length,
        repSym
      );
    }
    updated = stripAllCheckboxHighlights(updated);
    return restoreMasks(updated);
  }

  if (slot.mappedFieldKey === 'englishCheckText') {
    const val = (newValue || '').trim();
    if (!val) {
      updated = stripAllCheckboxHighlights(updated);
      return restoreMasks(updated);
    }
    const isToefl = /^TOEFL$/i.test(val);
    const isIelts = /^IELTS$/i.test(val);
    const isNone = /^NONE$/i.test(val);
    const otherM = val.match(/^OTHER:(.*)$/i);
    const otherLabel = (otherM?.[1] || '').trim();

    const symRes = toggleCheckboxSymTagsInXml(updated, (optText) => {
      if (/\bTOEFL\b/i.test(optText)) return isToefl;
      if (/\bIELTS\b/i.test(optText)) return isIelts;
      if (/other/i.test(optText)) return Boolean(otherM);
      if (/none|无/i.test(optText)) return isNone;
      return null;
    });
    updated = symRes.xml;

    const applyOpt = (re: RegExp, isChecked: boolean, suffixOverride?: string) => {
      const curText = buildConcatTextFromRuns(updated).fullText;
      const m = curText.match(re);
      if (!m || m.index === undefined) return;
      const sym = m[1];
      const repSym = sym.startsWith('[') ? (isChecked ? '[X]' : '[ ]') : isChecked ? '☑' : '☐';
      updated = spliceTextRangeInMaskedDocxXml(updated, m.index, m.index + sym.length, repSym);
      if (suffixOverride && m[2]) {
        const curText2 = buildConcatTextFromRuns(updated).fullText;
        const blankM = curText2.match(/Other\s*[:：]\s*(_{2,})/i);
        if (blankM && blankM.index !== undefined) {
          const uIdx = blankM.index + blankM[0].indexOf(blankM[1]);
          updated = spliceTextRangeInMaskedDocxXml(
            updated,
            uIdx,
            uIdx + blankM[1].length,
            suffixOverride
          );
        }
      }
    };

    applyOpt(/([☐□☑☒✔✓■]|\[\s*[xX✓✔ ]?\s*\])\s*(TOEFL)/i, isToefl);
    applyOpt(/([☐□☑☒✔✓■]|\[\s*[xX✓✔ ]?\s*\])\s*(IELTS)/i, isIelts);
    applyOpt(/([☐□☑☒✔✓■]|\[\s*[xX✓✔ ]?\s*\])\s*(Other)/i, Boolean(otherM), otherLabel);
    applyOpt(/([☐□☑☒✔✓■]|\[\s*[xX✓✔ ]?\s*\])\s*(None|无)/i, isNone);
    updated = stripAllCheckboxHighlights(updated);
    return restoreMasks(updated);
  }

  const shouldCheck = /^(checked|yes|true|1|✓|✔|☑|x)$/i.test((newValue || '').trim());

  // 0. Toggle <w:sym> Wingdings/Wingdings 2 checkbox symbols if present
  {
    const key = slot.mappedFieldKey;
    const optionPattern =
      key === 'checkboxMale' || key === 'checkboxSponsorMale'
        ? /(?:male|\b男\b|男male)/i
        : key === 'checkboxFemale' || key === 'checkboxSponsorFemale'
        ? /(?:female|\b女\b|女female)/i
        : key === 'checkboxSingle'
        ? /(?:single|单身|未婚)/i
        : key === 'checkboxMarried'
        ? /(?:married|已婚)/i
        : key === 'checkboxBachelor'
        ? /(?:bachelor|undergraduate|本科)/i
        : key === 'checkboxMaster'
        ? /(?:master|硕士)/i
        : key === 'checkboxPhd'
        ? /(?:phd|doctor|博士)/i
        : null;
    const symRes = toggleCheckboxSymTagsInXml(updated, (optText) => {
      if (!optionPattern) return shouldCheck;
      return optionPattern.test(optText) ? shouldCheck : null;
    });
    if (symRes.toggledCount > 0) {
      updated = stripAllCheckboxHighlights(symRes.xml);
      return restoreMasks(updated);
    }
  }

  // 1. Toggle Word XML <w14:checkbox> / <w:checkBox> content controls if present
  if (/<w14:checkbox\b|<w:checkBox\b/i.test(updated)) {
    updated = updated
      .replace(
        /(<w14:checked\b[^>]*w14:val=["'])[01](["'])/gi,
        `$1${shouldCheck ? '1' : '0'}$2`
      )
      .replace(/(<w:default\b[^>]*w:val=["'])[01](["'])/gi, `$1${shouldCheck ? '1' : '0'}$2`);
    if (/<w:checked\b/i.test(updated)) {
      updated = updated.replace(
        /<w:checked\b[^>]*\/?>/gi,
        `<w:checked w:val="${shouldCheck ? '1' : '0'}"/>`
      );
    }
  }

  // 2. Toggle Unicode checkbox glyphs (☐ / □ / ☑ / ☒) or [ ] / [X]
  const { fullText } = buildConcatTextFromRuns(updated);
  const cbRegex = /([☐□☑☒✔✓■]|\[\s*[xX✓✔ ]?\s*\])/g;
  const matches = Array.from(fullText.matchAll(cbRegex));
  if (matches.length === 0) {
    return restoreMasks(updated);
  }

  let targetMatch = matches[0];
  if (matches.length > 1) {
    const key = slot.mappedFieldKey;
    const optionPattern =
      key === 'checkboxMale' || key === 'checkboxSponsorMale'
        ? /(?:male|\b男\b)/i
        : key === 'checkboxFemale' || key === 'checkboxSponsorFemale'
        ? /(?:female|\b女\b)/i
        : key === 'checkboxSingle'
        ? /(?:single|单身|未婚)/i
        : key === 'checkboxMarried'
        ? /(?:married|已婚)/i
        : key === 'checkboxBachelor'
        ? /(?:bachelor|undergraduate|本科)/i
        : key === 'checkboxMaster'
        ? /(?:master|硕士)/i
        : key === 'checkboxPhd'
        ? /(?:phd|doctor|博士)/i
        : null;

    if (optionPattern) {
      const found = matches.find((m) => {
        const start = (m.index || 0) + m[0].length;
        const lookAhead = fullText.slice(start, start + 35);
        return optionPattern.test(lookAhead);
      });
      if (found) targetMatch = found;
    }
  }

  if (targetMatch && targetMatch.index !== undefined) {
    const sym = targetMatch[0];
    const replacementSym = sym.startsWith('[')
      ? shouldCheck
        ? '[X]'
        : '[ ]'
      : shouldCheck
      ? '☑'
      : '☐';
    updated = spliceTextRangeInMaskedDocxXml(
      updated,
      targetMatch.index,
      targetMatch.index + sym.length,
      replacementSym
    );
  }

  updated = stripAllCheckboxHighlights(updated);
  return restoreMasks(updated);
}


export function isClearableEmptyDocxSlot(slot?: OfflineFormSlot): boolean {
  if (!slot) return false;
  if (slot.mappedFieldKey === 'phoneCountryCode') return false;
  if (
    slot.mappedFieldKey.startsWith('workExp') ||
    slot.mappedFieldKey.startsWith('resume') ||
    slot.mappedFieldKey.startsWith('eduAsc') ||
    /^(?:spouse|sister|brother|father|mother|juniorHigh|seniorHigh|finalDegree|englishLevel)/.test(
      slot.mappedFieldKey
    )
  ) {
    return true;
  }
  return /:r:\d+:c:\d+/.test(slot.docxLocator || '');
}

export function replaceTextInsideDocxFragment(
  fragmentXml: string,
  newValue: string,
  slot?: OfflineFormSlot,
  fallbackRPr = ''
): string {
  if (
    slot &&
    (slot.mappedFieldKey.startsWith('checkbox') ||
      slot.mappedFieldKey === 'genderCheckText' ||
      slot.mappedFieldKey === 'sponsorGenderCheckText' ||
      slot.mappedFieldKey === 'maritalCheckText' ||
      slot.mappedFieldKey === 'englishCheckText' ||
      slot.docxReplaceMode === 'checkbox')
  ) {
    return toggleCheckboxesInDocxFragment(fragmentXml, slot, newValue);
  }

  const isOptionalClearableSample = !newValue?.trim() && isClearableEmptyDocxSlot(slot);

  const isClear =
    slot?.mappedFieldKey === 'clearMask' ||
    slot?.docxReplaceMode === 'clear' ||
    isOptionalClearableSample;

  if (!isClear && (!newValue || newValue.trim() === '')) {
    return fragmentXml;
  }

  const isChineseInlineBlank = Boolean(slot?.mappedFieldKey.startsWith('chineseStudy'));
  const outText = isClear
    ? isChineseInlineBlank
      ? '\u00A0\u00A0\u00A0\u00A0\u00A0\u00A0'
      : ''
    : newValue;
  const safeVal = encodeXmlEntities(outText);
  const { maskedXml, placeholders } = maskXmlSubtrees(fragmentXml, ['w:tbl', 'w:txbxContent']);
  const stripWsRunHighlights = (xml: string): string =>
    xml.replace(/<w:r\b[\s\S]*?<\/w:r>/g, (rXml) =>
      hasWordHighlightMarker(rXml) && extractTextFromXmlFragment(rXml).trim() === ''
        ? stripRunHighlightMarkers(rXml)
        : rXml
    );
  const restoreMasks = (xml: string): string => unmaskXmlSubtrees(xml, placeholders);

  // 0A. Split-date token (__BEFORE_UNIT__:<unit>#<occ>) -> replace only the blank/sample immediately before the nth valid date unit!
  const beforeUnitMatch = slot?.docxTargetText?.match(/^__BEFORE_UNIT__:(.+?)(?:#(\d+))?$/);
  if (beforeUnitMatch) {
    const unit = beforeUnitMatch[1];
    const occ = Math.max(1, Number(beforeUnitMatch[2] || 1));
    const { fullText, segments, runs } = buildConcatTextFromRuns(maskedXml);
    let searchIdx = 0;
    let foundUnitIdx = -1;
    let matchedCount = 0;
    while (searchIdx < fullText.length) {
      const idx = fullText.indexOf(unit, searchIdx);
      if (idx < 0) break;
      searchIdx = idx + unit.length;
      if (!isValidDateUnitOccurrence(fullText, idx, unit)) continue;
      matchedCount++;
      if (matchedCount === occ) {
        foundUnitIdx = idx;
        break;
      }
    }
    if (foundUnitIdx >= 0) {
      let gapStart = foundUnitIdx;
      while (gapStart > 0) {
        const ch = fullText[gapStart - 1];
        if (/[:：年月日自至mMyYdD()（）\[\]]/.test(ch)) break;
        gapStart--;
      }
      const rawGap = fullText.slice(gapStart, foundUnitIdx);
      const trimM = rawGap.match(/([_\s\u00A0\d]*)$/);
      const realGapLen = trimM ? trimM[1].length : 0;
      let spliceFrom = foundUnitIdx - realGapLen;
      let spliceTo = foundUnitIdx;

      const overlappingGapSegs = segments.filter(
        (sg) => sg.textEnd > spliceFrom && sg.textStart < spliceTo
      );
      const underlinedGapSegs = overlappingGapSegs.filter((sg) =>
        hasRunUnderline(runs[sg.runIdx].xml)
      );
      const hadUnderscores = /_{2,}/.test(fullText.slice(spliceFrom, spliceTo));
      const hadUnderline = hadUnderscores || underlinedGapSegs.length > 0;

      // Preserve short un-underlined spacer right after ':' / '至' when template explicitly underlined the blank run
      if (underlinedGapSegs.length > 0) {
        const firstUSeg = underlinedGapSegs[0];
        const lastUSeg = underlinedGapSegs[underlinedGapSegs.length - 1];
        if (
          firstUSeg.textStart > spliceFrom &&
          /^[\s\u00A0]+$/.test(fullText.slice(spliceFrom, firstUSeg.textStart))
        ) {
          const leadingNonU = firstUSeg.textStart - spliceFrom;
          const keepGap = Math.min(leadingNonU, 2);
          spliceFrom = firstUSeg.textStart - Math.max(0, leadingNonU - keepGap);
        }
        if (
          lastUSeg.textEnd < spliceTo &&
          /^[\s\u00A0]+$/.test(fullText.slice(lastUSeg.textEnd, spliceTo))
        ) {
          spliceTo = lastUSeg.textEnd;
        }
      }

      const paddedVal = outText
        ? hadUnderline
          ? `\u00A0${outText.trim()}\u00A0`
          : centerPadForBlank(outText, Math.max(outText.length + 2, Math.min(8, realGapLen)))
        : '';

      // Collapse any redundant leading non-underlined whitespace beyond keepGap before underlined run
      if (underlinedGapSegs.length > 0 && spliceFrom < underlinedGapSegs[0].textStart) {
        const trimmedXml = replaceCharRangeWithStyledRunInMaskedXml(
          maskedXml,
          spliceFrom,
          underlinedGapSegs[0].textStart,
          '',
          { underline: false }
        );
        const shift = underlinedGapSegs[0].textStart - spliceFrom;
        return restoreMasks(
          stripWsRunHighlights(
            replaceCharRangeWithStyledRunInMaskedXml(
              trimmedXml,
              spliceFrom,
              spliceTo - shift,
              paddedVal,
              { underline: hadUnderline }
            )
          )
        );
      }

      return restoreMasks(
        stripWsRunHighlights(
          replaceCharRangeWithStyledRunInMaskedXml(maskedXml, spliceFrom, spliceTo, paddedVal, {
            underline: hadUnderline,
          })
        )
      );
    }
    return fragmentXml;
  }

  // 0B. Underlined <w:tab/> or underlined-space blank (__UNDERLINE_BLANK__#N) -> center value inside underlined run & keep <w:tab/> aligned!
  if (slot?.docxTargetText?.startsWith('__UNDERLINE_BLANK__')) {
    const { fullText, segments, runs } = buildConcatTextFromRuns(maskedXml);
    let searchFrom = 0;
    if (slot.docxLabelPrefix) {
      const pMatch = findNthLabelMatch(fullText, slot.docxLabelPrefix, slot.docxLabelOccurrence || 1);
      if (!pMatch) return fragmentXml;
      searchFrom = pMatch.end;
    }

    const startSeg =
      segments.find((sg) => sg.textEnd > searchFrom) ||
      segments.find((sg) => sg.textEnd >= searchFrom);
    let rStartIdx = startSeg ? startSeg.runIdx : 0;
    if (startSeg && searchFrom === startSeg.textEnd) {
      rStartIdx = startSeg.runIdx + 1;
    } else if (
      startSeg &&
      searchFrom > startSeg.textStart &&
      searchFrom < startSeg.textEnd &&
      !hasRunUnderline(runs[rStartIdx]?.xml || '') &&
      /^[:：\s\u00A0]*$/.test(fullText.slice(searchFrom, startSeg.textEnd))
    ) {
      rStartIdx = startSeg.runIdx + 1;
    }

    while (rStartIdx < runs.length) {
      const r = runs[rStartIdx].xml;
      const rTxt = extractTextFromXmlFragment(r);
      if (hasRunUnderline(r) && (!/^[:：]+$/.test(rTxt.trim()) || /<w:tab\b/i.test(r))) break;
      if (/<w:fldChar\b[^>]*begin/i.test(r)) break;
      if (rTxt.trim() && !/^[:：\s\u00A0]+$/.test(rTxt)) break;
      rStartIdx++;
    }

    if (rStartIdx < runs.length) {
      let rEndIdx = rStartIdx;
      let sawTab = false;
      let insideHyperlink = false;
      while (rEndIdx < runs.length) {
        const r = runs[rEndIdx].xml;
        if (/<w:fldChar\b[^>]*begin/i.test(r)) insideHyperlink = true;
        if (/<w:tab\b/i.test(r)) {
          if (hasRunUnderline(r)) {
            sawTab = true;
            rEndIdx++;
            break;
          } else {
            break;
          }
        }
        const isFld = /<w:(?:fldChar|instrText)\b/i.test(r);
        const isHlRun = /<w:rStyle\b/i.test(r);
        if (!hasRunUnderline(r) && !insideHyperlink && !isFld && !isHlRun) {
          const tOnly = extractTextFromXmlFragment(r);
          if (tOnly.trim() !== '') break;
        }
        if (/<w:fldChar\b[^>]*end/i.test(r)) insideHyperlink = false;
        rEndIdx++;
      }

      if (rEndIdx > rStartIdx) {
        const templateRun = runs[rStartIdx].xml;
        const rPrMatch = templateRun.match(/<w:rPr\b[\s\S]*?<\/w:rPr>/i);
        let rPr = rPrMatch ? stripRunHighlightMarkers(rPrMatch[0]) : fallbackRPr;
        rPr = rPr.replace(/<w:rStyle\b[^>]*\/>/gi, '');
        if (!hasRunUnderline(`<w:r>${rPr}</w:r>`)) {
          rPr = rPr
            ? rPr.replace(/<\/w:rPr>/i, '<w:u w:val="single"/></w:rPr>')
            : '<w:rPr><w:u w:val="single"/></w:rPr>';
        }
        const centeredText = centerPadForBlank(outText, Math.max(outText.length + 4, 14));
        const newBlankXml = `<w:r>${rPr}<w:t xml:space="preserve">${encodeXmlEntities(centeredText)}</w:t></w:r>${
          sawTab ? `<w:r>${rPr}<w:tab/></w:r>` : ''
        }`;

        const replaceStart = runs[rStartIdx].start;
        const replaceEnd = runs[rEndIdx - 1].end;
        return restoreMasks(
          `${maskedXml.slice(0, replaceStart)}${newBlankXml}${maskedXml.slice(replaceEnd)}`
        );
      }
    }
    return fragmentXml;
  }

  // 0C. Literal underscore blank (__UNDERSCORE_BLANK__#N) -> absorb any sandwiched inline sample + trailing underscores, center value & apply <w:u w:val="single"/>!
  if (slot?.docxTargetText?.startsWith('__UNDERSCORE_BLANK__')) {
    const { fullText } = buildConcatTextFromRuns(maskedXml);
    let searchFrom = 0;
    if (slot.docxLabelPrefix) {
      const pMatch = findNthLabelMatch(fullText, slot.docxLabelPrefix, slot.docxLabelOccurrence || 1);
      if (!pMatch) return fragmentXml;
      searchFrom = pMatch.end;
    }
    const tailText = fullText.slice(searchFrom);
    const uM = tailText.match(/_{2,}/);
    if (uM && uM.index !== undefined) {
      const absStart = searchFrom + uM.index;
      let absEnd = absStart + uM[0].length;
      const afterU = fullText.slice(absEnd);
      const sandwichedSampleM = afterU.match(/^\s*([^\n\r_:：\[\]☐□☑☒]{1,60}?)\s*(_{2,})/);
      const sampleTxt = sandwichedSampleM?.[1]?.trim() || '';
      if (
        sandwichedSampleM &&
        sampleTxt &&
        !/(?:^|\s)(?:from|to|年|月|日|given\s*name|surname|nationality|email|phone|tel|address|occupation)\b/i.test(
          sampleTxt
        )
      ) {
        absEnd += sandwichedSampleM[0].length;
      }
      const centered = isClear ? '' : centerPadForBlank(outText, Math.min(absEnd - absStart, 16));
      return restoreMasks(
        replaceCharRangeWithStyledRunInMaskedXml(maskedXml, absStart, absEnd, centered, {
          underline: !isClear,
        })
      );
    }
    return fragmentXml;
  }

  // 0D. Exact target text / Label-Prefix precision replacement (removing any surrounding underscores & applying Word underline when underscores existed)
  if (slot?.docxTargetText || slot?.docxLabelPrefix || slot?.docxReplaceMode === 'replace_after_label') {
    const { fullText, segments: allSegs0D, runs: allRuns0D } = buildConcatTextFromRuns(maskedXml);
    let searchFrom = 0;
    let resolvedLabelPrefix = false;

    if (slot.docxLabelPrefix) {
      const pMatch = findNthLabelMatch(
        fullText,
        slot.docxLabelPrefix,
        slot.docxLabelOccurrence || 1
      );
      if (pMatch) {
        searchFrom = pMatch.end;
        resolvedLabelPrefix = true;
      }
    }

    // Safety net for multi-label signature+date lines (e.g. "申请人签字/Signature :____ 日期/Date: :") when label prefix didn't match verbatim
    if (
      !resolvedLabelPrefix &&
      (slot.mappedFieldKey.startsWith('today') ||
        /(?:日期|\bdate\b)/i.test(`${slot.docxLabelPrefix || ''} ${slot.detectedLabel || ''}`))
    ) {
      const dateLabelMatches = Array.from(
        fullText.matchAll(/(?:签署日期|申请日期|日期(?:\s*\/\s*date)?|\bdate\b)\s*[:：]+(?:\s*[:：]+)?/gi)
      );
      const lastDateLabel = dateLabelMatches[dateLabelMatches.length - 1];
      if (lastDateLabel && lastDateLabel.index !== undefined) {
        searchFrom = lastDateLabel.index + lastDateLabel[0].length;
        resolvedLabelPrefix = true;
      }
    }

    if (slot.docxTargetText && !slot.docxTargetText.startsWith('__')) {
      const hlCheckSegs = allSegs0D;
      const hlCheckRuns = allRuns0D;
      const isSingleHlSlot =
        slot.highlightSource === 'word_highlight' &&
        !slot.docxLabelPrefix &&
        hlCheckRuns.some((r) => hasWordHighlightMarker(r.xml));
      let tIdx = -1;
      const matchLen = slot.docxTargetText.length;

      if (isSingleHlSlot) {
        const hlSegs = hlCheckSegs.filter((sg) =>
          hasWordHighlightMarker(hlCheckRuns[sg.runIdx]?.xml || '')
        );
        if (hlSegs.length > 0) {
          const hlText = hlSegs.map((sg) => sg.decoded).join('');
          const localIdx = hlText.toLowerCase().indexOf(slot.docxTargetText.toLowerCase());
          if (localIdx >= 0) {
            tIdx = hlSegs[0].textStart + localIdx;
          }
        }
      }

      if (tIdx < 0 && !isSingleHlSlot) {
        tIdx = fullText.indexOf(slot.docxTargetText, searchFrom);
        if (tIdx < 0) {
          tIdx = fullText.toLowerCase().indexOf(slot.docxTargetText.toLowerCase(), searchFrom);
        }
        if (tIdx < 0 && searchFrom > 0 && !resolvedLabelPrefix) {
          tIdx = fullText.toLowerCase().indexOf(slot.docxTargetText.toLowerCase());
        }
      }
      if (tIdx >= 0) {
        let eStart = tIdx;
        let eEnd = tIdx + matchLen;
        while (eStart > 0 && fullText[eStart - 1] === '_') eStart--;
        while (eEnd < fullText.length && fullText[eEnd] === '_') eEnd++;
        const overlappingTargetSegs = hlCheckSegs.filter(
          (sg) => sg.textEnd > eStart && sg.textStart < eEnd
        );
        const hasUnderlineProp = overlappingTargetSegs.some((sg) =>
          hasRunUnderline(hlCheckRuns[sg.runIdx]?.xml || '')
        );
        const hadUnderscores = eStart < tIdx || eEnd > tIdx + matchLen || hasUnderlineProp;
        const formatted =
          !isClear && hadUnderscores
            ? centerPadForBlank(outText, Math.min(eEnd - eStart, 16))
            : outText;
        return restoreMasks(
          stripWsRunHighlights(
            replaceCharRangeWithStyledRunInMaskedXml(maskedXml, eStart, eEnd, formatted, {
              underline: !isClear && hadUnderscores,
            })
          )
        );
      }
    }

    if ((slot.docxLabelPrefix || resolvedLabelPrefix) && searchFrom > 0) {
      const afterPref = fullText.slice(searchFrom);
      // Detect when afterPref starts with whitespace gap directly before NextLabel: (e.g. "Passport No.:         Valid Until:")
      const startsWithGapBeforeNextLabel = afterPref.match(
        /^([\s\u00A0]+)([^\s:：][^:：]{1,36}[:：])/
      );
      if (startsWithGapBeforeNextLabel) {
        const gapLen = startsWithGapBeforeNextLabel[1].length;
        const keepTrailSpaces = gapLen >= 10 ? Math.max(3, gapLen - outText.length - 1) : 1;
        const valWithAlignment = isClear
          ? ''
          : ` ${outText}${' '.repeat(keepTrailSpaces)}`;
        return restoreMasks(
          replaceCharRangeWithStyledRunInMaskedXml(
            maskedXml,
            searchFrom,
            searchFrom + gapLen,
            valWithAlignment,
            { underline: false }
          )
        );
      }

      const nextLabelM = afterPref.match(/\s+[^\s:：][^:：]{1,36}[:：]/);
      const replaceEnd =
        nextLabelM && nextLabelM.index !== undefined
          ? searchFrom + nextLabelM.index
          : fullText.length;
      const hasUnderlineAfter = allSegs0D.some(
        (sg) =>
          sg.textEnd > searchFrom &&
          sg.textStart < Math.max(searchFrom + 1, replaceEnd) &&
          hasRunUnderline(allRuns0D[sg.runIdx]?.xml || '')
      );
      const hadUnderscores =
        /_{2,}/.test(fullText.slice(searchFrom, replaceEnd)) || hasUnderlineAfter;
      const leadingSpace =
        !hadUnderscores && /^\s+/.test(afterPref)
          ? afterPref.match(/^\s+/)![0].slice(0, 1)
          : '';
      const replaceStart = hadUnderscores ? searchFrom : searchFrom + leadingSpace.length;
      const formatted = isClear
        ? ''
        : hadUnderscores
        ? centerPadForBlank(outText, Math.max(outText.length + 4, Math.min(replaceEnd - replaceStart, 16)))
        : leadingSpace
        ? outText
        : ` ${outText}`;
      return restoreMasks(
        replaceCharRangeWithStyledRunInMaskedXml(
          maskedXml,
          replaceStart,
          Math.max(replaceStart, replaceEnd),
          formatted,
          { underline: !isClear && hadUnderscores }
        )
      );
    }

    if (slot.docxReplaceMode === 'replace_after_label' && !slot.docxLabelPrefix) {
      const kvM = fullText.match(/^(.{1,90}?[:：][ \t]*)(.*)$/);
      if (kvM && kvM[1]) {
        const replaceStart = kvM[1].length;
        const hasUnderlineAfter = allSegs0D.some(
          (sg) =>
            sg.textEnd > replaceStart &&
            sg.textStart < fullText.length &&
            hasRunUnderline(allRuns0D[sg.runIdx]?.xml || '')
        );
        const hadUnderscores = /_{2,}/.test(kvM[2]) || hasUnderlineAfter;
        const needSpace = !/[ \t]$/.test(kvM[1]) && !isClear && kvM[2].length === 0;
        const formatted = isClear
          ? ''
          : hadUnderscores
          ? centerPadForBlank(outText, Math.min(kvM[2].length, 16))
          : needSpace
          ? ` ${outText}`
          : outText;
        return restoreMasks(
          replaceCharRangeWithStyledRunInMaskedXml(
            maskedXml,
            replaceStart,
            fullText.length,
            formatted,
            { underline: !isClear && hadUnderscores }
          )
        );
      }
    }
  }

  // 1. Check yellow highlight (<w:highlight> or yellow <w:shd>) per individual <w:r> run (also removing surrounding '_' & adding Word underline!)
  const runMatches = Array.from(maskedXml.matchAll(/<w:r\b[\s\S]*?<\/w:r>/g));
  const highlightedRunIndices: number[] = [];
  runMatches.forEach((m, idx) => {
    if (hasWordHighlightMarker(m[0])) {
      highlightedRunIndices.push(idx);
    }
  });

  if (highlightedRunIndices.length > 0) {
    const spans: number[][] = [];
    let currentSpan: number[] = [];
    for (let i = 0; i < highlightedRunIndices.length; i++) {
      const idx = highlightedRunIndices[i];
      if (currentSpan.length === 0) {
        currentSpan = [idx];
      } else {
        const prevIdx = currentSpan[currentSpan.length - 1];
        const between = maskedXml.slice(
          runMatches[prevIdx].index! + runMatches[prevIdx][0].length,
          runMatches[idx].index!
        );
        if (idx === prevIdx + 1 && !/<\/w:p>/.test(between)) {
          currentSpan.push(idx);
        } else {
          spans.push(currentSpan);
          currentSpan = [idx];
        }
      }
    }
    if (currentSpan.length > 0) spans.push(currentSpan);

    const targetSpan =
      spans.find((sp) => {
        const spText = sp.map((rIdx) => extractTextFromXmlFragment(runMatches[rIdx][0])).join('');
        return !/[:：]\s*$/.test(spText);
      }) || null;

    if (targetSpan && targetSpan.length > 0) {
      const { fullText, segments } = buildConcatTextFromRuns(maskedXml);
      const targetSet = new Set(targetSpan);
      const spanSegs = segments.filter((sg) => targetSet.has(sg.runIdx));
      if (spanSegs.length > 0) {
        const rawStart = spanSegs[0].textStart;
        const rawEnd = spanSegs[spanSegs.length - 1].textEnd;
        let expStart = rawStart;
        let expEnd = rawEnd;
        while (expStart > 0 && fullText[expStart - 1] === '_') expStart--;
        while (expEnd < fullText.length && fullText[expEnd] === '_') expEnd++;
        const spanHasUnderline = targetSpan.some((rIdx) => hasRunUnderline(runMatches[rIdx][0]));
        const hadUnderscores =
          expStart < rawStart ||
          expEnd > rawEnd ||
          /_/.test(fullText.slice(rawStart, rawEnd)) ||
          spanHasUnderline;
        const formatted = isClear
          ? ''
          : hadUnderscores
          ? centerPadForBlank(outText, Math.min(expEnd - expStart, 16))
          : outText;
        return restoreMasks(
          stripWsRunHighlights(
            replaceCharRangeWithStyledRunInMaskedXml(maskedXml, expStart, expEnd, formatted, {
              underline: !isClear && hadUnderscores,
            })
          )
        );
      }
    }
  }

  const currentText = extractTextFromXmlFragment(maskedXml);

  // 2. Explicit underscores (e.g. "Name: _________"): strip ALL underscores cleanly & apply <w:u w:val="single"/>!
  if (/_{3,}/.test(currentText)) {
    const { fullText } = buildConcatTextFromRuns(maskedXml);
    const uMatch = fullText.match(/_{3,}/);
    if (uMatch && uMatch.index !== undefined) {
      const uStart = uMatch.index;
      const uEnd = uStart + uMatch[0].length;
      const centered = isClear ? '' : centerPadForBlank(outText, Math.min(uMatch[0].length, 16));
      return restoreMasks(
        replaceCharRangeWithStyledRunInMaskedXml(maskedXml, uStart, uEnd, centered, {
          underline: !isClear,
        })
      );
    }
  }

  // 3. Label ending with ":" or "：" -> insert appended run before </w:p> without rebuilding <w:p>
  if (!isClear && /[:：]\s*$/.test(currentText) && currentText.length <= 92) {
    const rPrMatches = maskedXml.match(/<w:rPr\b[\s\S]*?<\/w:rPr>/g);
    const lastRPr = rPrMatches
      ? stripRunHighlightMarkers(rPrMatches[rPrMatches.length - 1])
      : fallbackRPr;
    const newRun = `<w:r>${lastRPr}<w:t xml:space="preserve"> ${safeVal}</w:t></w:r>`;
    const firstPClose = maskedXml.indexOf('</w:p>');
    if (firstPClose >= 0) {
      return restoreMasks(
        `${maskedXml.slice(0, firstPClose)}${newRun}${maskedXml.slice(firstPClose)}`
      );
    }
  }

  // 4. Multi-paragraph cell where <w:p>[0] is a printed label ending in ":" and <w:p>[1] holds value
  const pNodes = extractDirectNodesByTags(maskedXml, ['w:p']);
  if (pNodes.length >= 2) {
    const p0Text = extractTextFromXmlFragment(pNodes[0].xml);
    const p1Text = extractTextFromXmlFragment(pNodes[1].xml);
    if (/[:：]\s*$/.test(p0Text) && p0Text.length <= 80 && !/[:：]\s*$/.test(p1Text)) {
      const updatedP1 = replaceTextInsideDocxFragment(pNodes[1].xml, newValue, slot, fallbackRPr);
      let out = maskedXml.slice(0, pNodes[1].start) + updatedP1;
      let cursor = pNodes[1].end;
      for (let k = 2; k < pNodes.length; k++) {
        const pkText = extractTextFromXmlFragment(pNodes[k].xml);
        if (pkText && !/[:：]\s*$/.test(pkText)) {
          out += maskedXml.slice(cursor, pNodes[k].start);
          out += pNodes[k].xml.replace(/<w:t\b[^>]*>[\s\S]*?<\/w:t>/g, '<w:t></w:t>');
          cursor = pNodes[k].end;
        }
      }
      out += maskedXml.slice(cursor);
      return restoreMasks(out);
    }
  }

  // 5. Blank cell or standalone unhighlighted value cell: edit existing <w:t> / <w:p> in place (preserving <w:rPr>)
  const firstPOpenMatch = maskedXml.match(/<w:p\b[^>]*\/?>/);
  if (firstPOpenMatch && firstPOpenMatch.index !== undefined) {
    const pOpenTag = firstPOpenMatch[0];
    const pStart = firstPOpenMatch.index;

    if (pOpenTag.endsWith('/>')) {
      if (isClear) return fragmentXml;
      const openWithAttrs = `${pOpenTag.slice(0, -2)}>`;
      const rPrXml = fallbackRPr || '';
      const expanded = `${openWithAttrs}<w:r>${rPrXml}<w:t xml:space="preserve">${safeVal}</w:t></w:r></w:p>`;
      return restoreMasks(
        `${maskedXml.slice(0, pStart)}${expanded}${maskedXml.slice(pStart + pOpenTag.length)}`
      );
    }

    const pEnd = findMatchingTagEnd(maskedXml, 'w:p', pStart);
    const pXml = maskedXml.slice(pStart, pEnd);
    const pInnerStart = pOpenTag.length;
    const pCloseIdx = pXml.lastIndexOf('</w:p>');

    if (pCloseIdx >= pInnerStart) {
      let updatedPXml: string;
      if (/<w:t\b[^>]*>[\s\S]*?<\/w:t>/.test(pXml)) {
        let replacedFirstT = false;
        updatedPXml = stripRunHighlightMarkers(pXml).replace(/<w:t\b[^>]*>[\s\S]*?<\/w:t>/g, () => {
          if (!replacedFirstT) {
            replacedFirstT = true;
            return isClear ? '<w:t></w:t>' : `<w:t xml:space="preserve">${safeVal}</w:t>`;
          }
          return '<w:t></w:t>';
        });
      } else if (!isClear) {
        const plainRunMatch = Array.from(pXml.matchAll(/<w:r\b[\s\S]*?<\/w:r>/g)).find(
          (rm) => !/<w:(?:drawing|pict|object)\b|\uE000DOCXMASK/.test(rm[0])
        );
        if (plainRunMatch && plainRunMatch.index !== undefined) {
          const rStart = plainRunMatch.index;
          const rEnd = rStart + plainRunMatch[0].length;
          const updatedRun = stripRunHighlightMarkers(plainRunMatch[0]).replace(
            /<\/w:r>/,
            `<w:t xml:space="preserve">${safeVal}</w:t></w:r>`
          );
          updatedPXml = `${pXml.slice(0, rStart)}${updatedRun}${pXml.slice(rEnd)}`;
        } else {
          const pPrMatch = pXml.match(/<w:pPr\b[\s\S]*?<\/w:pPr>/);
          const rPrInPPrMatch = pPrMatch ? pPrMatch[0].match(/<w:rPr\b[\s\S]*?<\/w:rPr>/) : null;
          const candidatePPrRPr = rPrInPPrMatch ? stripBoldFromRPr(rPrInPPrMatch[0]).trim() : '';
          const pPrSzM = candidatePPrRPr.match(/<w:sz\b[^>]*w:val=["'](\d+)["']/i);
          const pPrOversized = Boolean(pPrSzM && Number(pPrSzM[1]) >= 26);
          const rPr =
            candidatePPrRPr && !pPrOversized
              ? candidatePPrRPr
              : fallbackRPr || candidatePPrRPr;
          const newRun = `<w:r>${rPr}<w:t xml:space="preserve">${safeVal}</w:t></w:r>`;
          updatedPXml = `${pXml.slice(0, pCloseIdx)}${newRun}${pXml.slice(pCloseIdx)}`;
        }
      } else {
        updatedPXml = stripRunHighlightMarkers(pXml);
      }

      let tailReplaced = '';
      let tailCursor = pEnd;
      if (pNodes.length > 1) {
        for (let k = 1; k < pNodes.length; k++) {
          tailReplaced += maskedXml.slice(tailCursor, pNodes[k].start);
          const pkTxt = extractTextFromXmlFragment(pNodes[k].xml);
          if (pkTxt && !/[:：]\s*$/.test(pkTxt)) {
            tailReplaced += stripRunHighlightMarkers(pNodes[k].xml).replace(
              /<w:t\b[^>]*>[\s\S]*?<\/w:t>/g,
              '<w:t></w:t>'
            );
          } else {
            tailReplaced += pNodes[k].xml;
          }
          tailCursor = pNodes[k].end;
        }
        tailReplaced += maskedXml.slice(tailCursor);
      } else {
        tailReplaced = maskedXml.slice(pEnd);
      }

      return restoreMasks(
        `${maskedXml.slice(0, pStart)}${updatedPXml}${tailReplaced}`
      );
    }
  }

  return fragmentXml;
}

export function replaceHighlightIndexInDocxFragment(
  fragmentXml: string,
  replacementsByHlIdx: Map<number, string>
): string {
  const { maskedXml, placeholders } = maskXmlSubtrees(fragmentXml, ['w:tbl', 'w:txbxContent']);
  let working = maskedXml;

  // Identify highlight group run indices cleanly first
  const runMatches = Array.from(working.matchAll(/<w:r\b[\s\S]*?<\/w:r>/g));
  const groups: number[][] = [];
  let inGroup = false;
  let lastGroupEnd = 0;

  runMatches.forEach((m, rIdx) => {
    const gap = working.slice(lastGroupEnd, m.index!);
    if (inGroup && /<\/w:p>/.test(gap)) inGroup = false;
    lastGroupEnd = m.index! + m[0].length;
    if (hasWordHighlightMarker(m[0])) {
      if (!inGroup) {
        inGroup = true;
        groups.push([rIdx]);
      } else {
        groups[groups.length - 1].push(rIdx);
      }
    } else {
      inGroup = false;
    }
  });

  // Apply replacements from RIGHT TO LEFT (highest group index first) so earlier char offsets remain exact
  for (let gIdx = groups.length - 1; gIdx >= 0; gIdx--) {
    const targetVal = replacementsByHlIdx.get(gIdx);
    if (targetVal === undefined) continue;

    const { fullText, segments, runs } = buildConcatTextFromRuns(working);
    const groupRunSet = new Set(groups[gIdx]);
    const groupSegs = segments.filter((sg) => groupRunSet.has(sg.runIdx));
    if (groupSegs.length === 0) {
      // Pure whitespace / empty highlighted run (e.g., stray yellow space before a date): strip yellow marker cleanly
      working = working.replace(/<w:r\b[\s\S]*?<\/w:r>/g, (rXml) =>
        hasWordHighlightMarker(rXml) && extractTextFromXmlFragment(rXml).trim() === ''
          ? stripRunHighlightMarkers(rXml)
          : rXml
      );
      continue;
    }

    const rawStart = groupSegs[0].textStart;
    const rawEnd = groupSegs[groupSegs.length - 1].textEnd;
    let expStart = rawStart;
    let expEnd = rawEnd;
    while (expStart > 0 && fullText[expStart - 1] === '_') expStart--;
    while (expEnd < fullText.length && fullText[expEnd] === '_') expEnd++;

    const hadUnderscores =
      expStart < rawStart ||
      expEnd > rawEnd ||
      /_/.test(fullText.slice(rawStart, rawEnd)) ||
      groups[gIdx].some((ri) => hasRunUnderline(runs[ri]?.xml || ''));

    const cleanVal = targetVal.trim();
    if (!cleanVal) {
      working = replaceCharRangeWithStyledRunInMaskedXml(working, expStart, expEnd, '', {
        underline: hadUnderscores,
      });
      continue;
    }

    const rawSlice = fullText.slice(rawStart, rawEnd);
    const leadingWs = !hadUnderscores ? rawSlice.match(/^[ \u00A0]+/)?.[0]?.slice(0, 1) || '' : '';
    const trailingWs = !hadUnderscores ? rawSlice.match(/[ \u00A0]+$/)?.[0]?.slice(0, 1) || '' : '';

    const formatted = hadUnderscores
      ? centerPadForBlank(cleanVal, Math.min(expEnd - expStart, 16))
      : `${leadingWs}${cleanVal}${trailingWs}`;

    working = replaceCharRangeWithStyledRunInMaskedXml(working, expStart, expEnd, formatted, {
      underline: hadUnderscores,
    });
  }

  // Strip any leftover empty/whitespace highlight runs in the modified fragment (e.g. stray yellow block before 2030 年/Y)
  working = working.replace(/<w:r\b[\s\S]*?<\/w:r>/g, (rXml) =>
    hasWordHighlightMarker(rXml) && extractTextFromXmlFragment(rXml).trim() === ''
      ? stripRunHighlightMarkers(rXml)
      : rXml
  );

  return unmaskXmlSubtrees(working, placeholders);
}

export async function renderFilledOfflineFormBuffer(params: {
  fileFormat: OfflineFormFormat;
  fileBuffer: Buffer;
  mimeType: string;
  slots: OfflineFormSlot[];
  valuesBySlotId: Record<string, string>;
  studentPhotoBuffer?: Buffer | null;
  applicantSignatureBuffer?: Buffer | null;
  sponsorSignatureBuffer?: Buffer | null;
  authoritativeStudent?: {
    fullName?: string;
    passportNumber?: string;
    surname?: string;
    givenName?: string;
    nationality?: string;
    dateOfBirth?: string;
  } | null;
}): Promise<{ buffer: Buffer; downloadExt: 'docx' | 'pdf'; mimeType: string }> {
  if (params.fileFormat === 'docx') {
    const zip = await JSZip.loadAsync(params.fileBuffer);
    const docFile = zip.file('word/document.xml');
    if (!docFile) {
      throw new Error('Invalid DOCX template: missing word/document.xml');
    }
    const docXml = await docFile.async('string');
    const bodySlice = extractXmlContainerSlice(docXml, /<w:body\b[^>]*>([\s\S]*?)<\/w:body>/);
    if (!bodySlice) {
      throw new Error('Invalid DOCX template body structure.');
    }
    const isYoujiangDocx = /youjiang\s*medical\s*university|右江民族医学院/i.test(
      extractTextFromXmlFragment(bodySlice.inner)
    );
    let headerPlainText = '';
    for (const hp of getHeaderFooterPathsFromZip(zip)) {
      if (!/header/i.test(hp)) continue;
      const hf = zip.file(hp);
      if (hf) {
        headerPlainText += ' ' + extractTextFromXmlFragment(await hf.async('string'));
      }
    }
    const fullDocCheckText = `${headerPlainText} ${extractTextFromXmlFragment(bodySlice.inner)}`;
    const isBeihangScholarshipDocx =
      /北航自费外国留学生奖学金|self-supported\s*foreign\s*students\s*scholarship\s*of\s*beihang/i.test(
        fullDocCheckText
      );
    const isBeihangIntegrityDocx =
      /integrity\s*commitment\s*letter|诚信承诺书/i.test(fullDocCheckText);
    const isXingtaiDocx =
      /xingtai\s*university|邢台学院/i.test(fullDocCheckText) ||
      (/学生类别[\s\S]{0,600}本科预科生[\s\S]{0,600}本科生/i.test(fullDocCheckText) &&
        /学校\s*\(\s*自初中开始\s*\)/i.test(fullDocCheckText));

    const xingtaiPickField = (key: string): string => {
      for (const s of params.slots) {
        if (s.mappedFieldKey === key) {
          const v = (params.valuesBySlotId[s.id] ?? '').trim();
          if (v) return v;
        }
      }
      return '';
    };
    const xingtaiPickByLocator = (loc: string): string => {
      for (const s of params.slots) {
        if (s.docxLocator === loc) {
          const v = (params.valuesBySlotId[s.id] ?? '').trim();
          if (v) return v;
        }
      }
      return '';
    };
    const normalizeXingtaiDuration = (raw: string): string =>
      raw
        .trim()
        .replace(/\s*(?:to|~|—|–|至)\s*/gi, ' TO ')
        .replace(/\s+/g, ' ');
    const isLoneIsoDate = (v: string): boolean => /^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$/.test(v.trim());
    const xingtaiProgramChecked = new Map<number, boolean>();
    const isXingtaiRowChecked = (rowXml: string): boolean => {
      if (!rowXml) return false;
      // Checked Unicode box/check symbols inside the program label cell (c:1)
      const tcs = extractDirectNodesByTags(rowXml, ['w:tc'], Math.max(0, findOpenTagEnd(rowXml, 0) + 1));
      const labelTcXml = tcs[1]?.xml || '';
      if (/[☑✓✔■]/.test(labelTcXml)) return true;
      // Wingdings checked box symbols (e.g. w:char="00FE" / "0052" / "0050")
      if (/<w:sym\b[^>]*w:char=["'](?:00FE|0052|0050)["']/i.test(labelTcXml)) return true;
      return false;
    };
    const makeXingtaiMajorCellXml = (
      tcXml: string,
      majorVal: string
    ): string => {
      const tcPrM = tcXml.match(/<w:tcPr\b[\s\S]*?<\/w:tcPr>/);
      const tcPr = tcPrM ? tcPrM[0] : '';
      const tcOpenM = tcXml.match(/^<w:tc\b[^>]*>/);
      const tcOpen = tcOpenM ? tcOpenM[0] : '<w:tc>';
      const rPrBase =
        '<w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="SimSun" w:cs="Times New Roman"/><w:sz w:val="21"/><w:szCs w:val="21"/>';
      const rPrBold = `${rPrBase}<w:b/><w:bCs/></w:rPr>`;
      const rPrNorm = `${rPrBase}</w:rPr>`;
      const pPr = `<w:pPr><w:spacing w:line="240" w:lineRule="exact"/>${rPrNorm}</w:pPr>`;
      const cleanMajor = majorVal.trim();
      const cnRun = cleanMajor
        ? `<w:r>${rPrBold}<w:t>拟学专业：</w:t></w:r><w:r>${rPrNorm}<w:t xml:space="preserve"> ${encodeXmlEntities(cleanMajor)}</w:t></w:r>`
        : `<w:r>${rPrBold}<w:t>拟学专业：</w:t></w:r>`;
      const enRun = cleanMajor
        ? `<w:r>${rPrBold}<w:t xml:space="preserve">Anticipated major: </w:t></w:r><w:r>${rPrNorm}<w:t xml:space="preserve">${encodeXmlEntities(cleanMajor)}</w:t></w:r>`
        : `<w:r>${rPrBold}<w:t>Anticipated major</w:t></w:r>`;
      return `${tcOpen}${tcPr}<w:p>${pPr}${cnRun}</w:p><w:p>${pPr}${enRun}</w:p></w:tc>`;
    };
    const makeXingtaiDurationCellXml = (
      tcXml: string,
      sm: string,
      sy: string,
      em: string,
      ey: string,
      filled: boolean
    ): string => {
      const tcPrM = tcXml.match(/<w:tcPr\b[\s\S]*?<\/w:tcPr>/);
      const tcPr = tcPrM ? tcPrM[0] : '';
      const tcOpenM = tcXml.match(/^<w:tc\b[^>]*>/);
      const tcOpen = tcOpenM ? tcOpenM[0] : '<w:tc>';
      const rPrBase =
        '<w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="SimSun" w:cs="Times New Roman"/><w:sz w:val="21"/><w:szCs w:val="21"/>';
      const rPrPlain = `${rPrBase}<w:u w:val="none"/></w:rPr>`;
      const rPrU = `${rPrBase}<w:u w:val="single"/></w:rPr>`;
      const pPr = `<w:pPr><w:spacing w:line="240" w:lineRule="exact"/>${rPrPlain}</w:pPr>`;
      const runPlain = (t: string) =>
        `<w:r>${rPrPlain}<w:t xml:space="preserve">${encodeXmlEntities(t)}</w:t></w:r>`;
      const runNum = (t: string, fallbackSpaces: string) =>
        filled && t
          ? `<w:r>${rPrU}<w:t xml:space="preserve">${encodeXmlEntities(t)}</w:t></w:r>`
          : `<w:r>${rPrU}<w:t xml:space="preserve">${fallbackSpaces}</w:t></w:r>`;
      const cnLine =
        runPlain('学习期限：自 ') +
        runNum(sm, '    ') +
        runPlain(' 月 ') +
        runNum(sy, '      ') +
        runPlain(' 年  至 ') +
        runNum(em, '    ') +
        runPlain(' 月 ') +
        runNum(ey, '      ') +
        runPlain(' 年');
      const enLine =
        runPlain('Duration of Study: from ') +
        (filled && (sm || sy)
          ? runNum(sm, '  ') + runPlain(' ') + runNum(sy, '    ')
          : runPlain('  month   year')) +
        runPlain(' To ') +
        (filled && (em || ey)
          ? runNum(em, '  ') + runPlain(' ') + runNum(ey, '    ')
          : runPlain('  month   year'));
      return `${tcOpen}${tcPr}<w:p>${pPr}${cnLine}</w:p><w:p>${pPr}${enLine}</w:p></w:tc>`;
    };
    const makeXingtaiEduCellXml = (tcXml: string, textVal: string): string => {
      const tcPrM = tcXml.match(/<w:tcPr\b[\s\S]*?<\/w:tcPr>/);
      const tcPr = tcPrM ? tcPrM[0] : '';
      const tcOpenM = tcXml.match(/^<w:tc\b[^>]*>/);
      const tcOpen = tcOpenM ? tcOpenM[0] : '<w:tc>';
      const rPr =
        '<w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="SimSun" w:cs="Times New Roman"/><w:sz w:val="21"/><w:szCs w:val="21"/></w:rPr>';
      const pPr = `<w:pPr><w:jc w:val="center"/>${rPr}</w:pPr>`;
      const clean = textVal.trim();
      const body = clean
        ? `<w:r>${rPr}<w:t xml:space="preserve">${encodeXmlEntities(clean)}</w:t></w:r>`
        : '';
      return `${tcOpen}${tcPr}<w:p>${pPr}${body}</w:p></w:tc>`;
    };

    const slotsByLocator = new Map<string, Array<{ slot: OfflineFormSlot; value: string }>>();
    const hlSlotsByBaseLocator = new Map<string, Map<number, string>>();
    const hlSlotObjsByBaseLocator = new Map<string, Map<number, OfflineFormSlot>>();
    const photoLocators = new Set<string>();

    for (const s of params.slots) {
      if (!s.docxLocator) continue;
      if (s.mappedFieldKey === 'studentPhoto' || s.docxReplaceMode === 'photo') {
        const baseLoc = s.docxLocator.replace(/:hl:\d+$/, '');
        photoLocators.add(baseLoc);
        continue;
      }
      const preHlMatch = s.docxLocator.match(/^(.*):hl:(\d+)$/);
      if (preHlMatch) {
        const preBase = preHlMatch[1];
        const preIdx = Number(preHlMatch[2]);
        if (!hlSlotObjsByBaseLocator.has(preBase)) {
          hlSlotObjsByBaseLocator.set(preBase, new Map());
        }
        hlSlotObjsByBaseLocator.get(preBase)!.set(preIdx, s);
      }
      const rawVal = params.valuesBySlotId[s.id];
      const isCheckbox =
        s.mappedFieldKey.startsWith('checkbox') ||
        s.mappedFieldKey === 'genderCheckText' ||
        s.mappedFieldKey === 'sponsorGenderCheckText' ||
        s.mappedFieldKey === 'maritalCheckText' ||
        s.mappedFieldKey === 'englishCheckText' ||
        s.docxReplaceMode === 'checkbox';
      const isClear = s.mappedFieldKey === 'clearMask' || s.docxReplaceMode === 'clear';
      const hasSampleOrHighlightToClear = isClearableEmptyDocxSlot(s);
      if (!isCheckbox && !isClear && (rawVal === undefined || rawVal.trim() === '')) {
        if (!hasSampleOrHighlightToClear || rawVal === undefined) {
          continue;
        }
      }
      const val = rawVal ?? '';
      if (preHlMatch) {
        const base = preHlMatch[1];
        const hlIdx = Number(preHlMatch[2]);
        if (!hlSlotsByBaseLocator.has(base)) hlSlotsByBaseLocator.set(base, new Map());
        hlSlotsByBaseLocator.get(base)!.set(hlIdx, val);
      } else {
        const list = slotsByLocator.get(s.docxLocator) || [];
        list.push({ slot: s, value: val });
        slotsByLocator.set(s.docxLocator, list);
      }
    }

    const normalizedPhotoBuffer =
      params.studentPhotoBuffer && params.studentPhotoBuffer.length > 0
        ? getRuntimeCrmConfig().aiEngine.autoPhotoWhiteBg
          ? ensureWhiteBackgroundPhotoBuffer(params.studentPhotoBuffer)
          : params.studentPhotoBuffer
        : null;

    let photoRelId = '';
    let photoNextDocPrId = 9001;
    if (photoLocators.size > 0 && normalizedPhotoBuffer && normalizedPhotoBuffer.length > 0) {
      const isPng = normalizedPhotoBuffer
        .subarray(0, 4)
        .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
      const ext = isPng ? 'png' : 'jpg';
      const contentType = isPng ? 'image/png' : 'image/jpeg';
      const mediaRelTarget = `media/crm_student_photo.${ext}`;
      zip.file(`word/${mediaRelTarget}`, normalizedPhotoBuffer);

      // Ensure Content_Types has the image extension
      const ctFile = zip.file('[Content_Types].xml');
      if (ctFile) {
        let ctXml = await ctFile.async('string');
        if (!new RegExp(`Extension=["']${ext}["']`, 'i').test(ctXml)) {
          ctXml = ctXml.replace(
            '</Types>',
            `<Default Extension="${ext}" ContentType="${contentType}"/></Types>`
          );
          zip.file('[Content_Types].xml', ctXml);
        }
      }

      // Register relationship in word/_rels/document.xml.rels
      const relsPath = 'word/_rels/document.xml.rels';
      const relsFile = zip.file(relsPath);
      let relsXml = relsFile
        ? await relsFile.async('string')
        : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
      const existingRids = Array.from(relsXml.matchAll(/Id=["']rId(\d+)["']/g)).map((m) =>
        Number(m[1])
      );
      const nextRidNum = (existingRids.length > 0 ? Math.max(...existingRids) : 0) + 1;
      photoRelId = `rId${nextRidNum}`;
      const imgRelTag = `<Relationship Id="${photoRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${mediaRelTarget}"/>`;
      relsXml = relsXml.replace('</Relationships>', `${imgRelTag}</Relationships>`);
      zip.file(relsPath, relsXml);
      photoNextDocPrId = 9000 + nextRidNum;
    }

    const photoImgDims = normalizedPhotoBuffer
      ? getImagePixelDimensions(normalizedPhotoBuffer)
      : null;

    // Rule #4: Render photos with Word "In Front of Text" (<wp:anchor behindDoc="0" layoutInCell="1" allowOverlap="1"><wp:wrapNone/>)
    // proportionally fitted to the exact photo box so text and surrounding table rows never shift!
    const buildFloatingPhotoRunXml = (
      fitW: number,
      fitH: number,
      posHXml = '<wp:positionH relativeFrom="column"><wp:align>center</wp:align></wp:positionH>',
      posVXml = '<wp:positionV relativeFrom="paragraph"><wp:posOffset>25400</wp:posOffset></wp:positionV>'
    ): string => {
      if (!photoRelId) return '';
      const docPrId = photoNextDocPrId++;
      return `<w:r><w:drawing><wp:anchor xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="251660288" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/>${posHXml}${posVXml}<wp:extent cx="${fitW}" cy="${fitH}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/><wp:docPr id="${docPrId}" name="StudentPhoto"/><wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${docPrId}" name="StudentPhoto"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="${photoRelId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${fitW}" cy="${fitH}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r>`;
    };

    const stripOldPhotoImagesInsideTxbx = (xml: string): string => {
      return xml.replace(/<w:txbxContent\b[\s\S]*?<\/w:txbxContent>/gi, (txbx) => {
        let cleaned = txbx
          .replace(/<mc:AlternateContent\b[\s\S]*?<\/mc:AlternateContent>/gi, (ac) =>
            /<a:blip\b|<pic:pic\b|<v:imagedata\b/i.test(ac) &&
            !/<wps:txbx\b|<v:textbox\b/i.test(ac)
              ? ''
              : ac
          )
          .replace(/<w:drawing\b[\s\S]*?<\/w:drawing>/gi, (dr) =>
            /<a:blip\b|<pic:pic\b/i.test(dr) && !/<wps:txbx\b/i.test(dr) ? '' : dr
          )
          .replace(/<w:pict\b[\s\S]*?<\/w:pict>/gi, (pt) =>
            /<v:imagedata\b|<v:fill\b[^>]*(?:r:id|src)=/i.test(pt) && !/<v:textbox\b/i.test(pt)
              ? ''
              : pt
          )
          .replace(/<a:blipFill\b[\s\S]*?<\/a:blipFill>/gi, '<a:noFill/>');
        const txtOnly = extractTextFromXmlFragment(cleaned).trim();
        if (
          txtOnly &&
          /^(?:applicant\s*)?(?:photo|picture|portrait|照片|贴照片处|照片粘贴处|\d+\.\s*photo)(?:\s*\(.*\))?$/i.test(
            txtOnly
          )
        ) {
          cleaned = cleaned.replace(/<w:t\b[^>]*>[\s\S]*?<\/w:t>/g, '<w:t></w:t>');
        }
        return cleaned;
      });
    };

    const stripRasterPhotoRunsOutsideTxbx = (xml: string): string => {
      const rNodes = extractDirectNodesByTags(xml, ['w:r']);
      if (rNodes.length === 0) return xml;
      let out = '';
      let pos = 0;
      for (const rNode of rNodes) {
        out += xml.slice(pos, rNode.start);
        pos = rNode.end;
        let rXml = rNode.xml;
        if (/<wps:txbx\b|<v:textbox\b/i.test(rXml)) {
          // Keep the bordered text-box frame intact, clearing only any image fill on the box shape itself
          rXml = rXml
            .replace(/<a:blipFill\b[\s\S]*?<\/a:blipFill>/gi, '<a:noFill/>')
            .replace(/<v:fill\b[^>]*(?:r:id|src)=[^>]*\/?>/gi, '');
          out += rXml;
          continue;
        }
        const hasPhotoImg =
          /<a:blip\b|<pic:pic\b|<v:imagedata\b|<v:fill\b[^>]*(?:r:id|src)=/i.test(rXml);
        if (!hasPhotoImg) {
          out += rXml;
          continue;
        }
        const rText = extractTextFromXmlFragment(rXml).trim();
        const isBorderedVectorFrame = /<wps:wsp\b/i.test(rXml) && /<a:ln\b/i.test(rXml);
        if (isBorderedVectorFrame) {
          rXml = rXml
            .replace(/<a:blipFill\b[\s\S]*?<\/a:blipFill>/gi, '<a:noFill/>')
            .replace(/<v:fill\b[^>]*(?:r:id|src)=[^>]*\/?>/gi, '');
          out += rXml;
          continue;
        }
        if (!rText) {
          continue;
        }
        rXml = rXml
          .replace(/<mc:AlternateContent\b[\s\S]*?<\/mc:AlternateContent>/gi, (ac) =>
            /<a:blip\b|<pic:pic\b|<v:imagedata\b/i.test(ac) ? '' : ac
          )
          .replace(/<w:drawing\b[\s\S]*?<\/w:drawing>/gi, (dr) =>
            /<a:blip\b|<pic:pic\b/i.test(dr) ? '' : dr
          )
          .replace(/<w:pict\b[\s\S]*?<\/w:pict>/gi, (pt) =>
            /<v:imagedata\b|<v:fill\b[^>]*(?:r:id|src)=/i.test(pt) ? '' : pt
          );
        out += rXml;
      }
      out += xml.slice(pos);
      return out;
    };

    const embedPhotoInsideDocxFragment = (fragmentXml: string): string => {
      const { maskedXml, placeholders } = maskXmlSubtrees(fragmentXml, ['w:tbl', 'w:txbxContent']);
      const cleanedPlaceholders = placeholders.map((ph) =>
        /^<w:txbxContent\b/i.test(ph) ? stripOldPhotoImagesInsideTxbx(ph) : ph
      );

      // Always remove any previous student's photo from the slot even if the new student has no photo yet
      let drawingXml = '';
      if (photoRelId) {
        // Measure target photo box dimensions (existing extent -> VML style -> table cell width)
        let boxCx = 1120000; // ~3.1cm
        let boxCy = 1420000; // ~3.95cm
        const extTag =
          maskedXml.match(/<wp:extent\b[^>]*>/i)?.[0] ||
          fragmentXml.match(/<wp:extent\b[^>]*>/i)?.[0] ||
          '';
        const extCxM = extTag.match(/\bcx=["'](\d+)["']/i);
        const extCyM = extTag.match(/\bcy=["'](\d+)["']/i);
        const isBorderedShapeBox = /<wps:wsp\b/i.test(maskedXml) && /<a:ln\b/i.test(maskedXml);
        if (extCxM && extCyM) {
          const oldCx = Number(extCxM[1]);
          const oldCy = Number(extCyM[1]);
          if (oldCx >= 450000 && oldCx <= 3000000 && oldCy >= 550000 && oldCy <= 3800000) {
            boxCx = oldCx;
            boxCy = oldCy;
          }
        } else {
          const parsedBox = parseDocxExtentSize(fragmentXml);
          if (
            parsedBox &&
            parsedBox.cx >= 450000 &&
            parsedBox.cx <= 3000000 &&
            parsedBox.cy >= 550000 &&
            parsedBox.cy <= 3800000
          ) {
            boxCx = parsedBox.cx;
            boxCy = parsedBox.cy;
          } else {
            const tcWMatch = maskedXml.match(/<w:tcW\b[^>]*w:w=["'](\d+)["']/i);
            if (tcWMatch) {
              const cellEmu = Number(tcWMatch[1]) * 635;
              if (cellEmu >= 600000 && cellEmu <= 2600000) {
                boxCx = Math.round(cellEmu * 0.9);
                boxCy = Math.round(boxCx * 1.28);
              }
            }
          }
        }

        const targetW = isBorderedShapeBox ? Math.round(boxCx * 0.94) : boxCx;
        const targetH = isBorderedShapeBox ? Math.round(boxCy * 0.94) : boxCy;
        const { fitW, fitH } = fitAspectBox(
          targetW,
          targetH,
          photoImgDims?.width,
          photoImgDims?.height
        );

        // Extract original anchor positioning if template already used a floating box (<wp:anchor> or VML <v:shape>)
        const origAnchor = maskedXml.match(/<wp:anchor\b[\s\S]*?<\/wp:anchor>/i)?.[0] || '';
        let posHXml = '<wp:positionH relativeFrom="column"><wp:align>center</wp:align></wp:positionH>';
        let posVXml = '<wp:positionV relativeFrom="paragraph"><wp:posOffset>25400</wp:posOffset></wp:positionV>';
        if (origAnchor) {
          const ph = origAnchor.match(/<wp:positionH\b[\s\S]*?<\/wp:positionH>/i)?.[0];
          const pv = origAnchor.match(/<wp:positionV\b[\s\S]*?<\/wp:positionV>/i)?.[0];
          if (ph) {
            const dx = Math.round((boxCx - fitW) / 2);
            posHXml = dx > 0
              ? ph.replace(/(<wp:posOffset>)(-?\d+)(<\/wp:posOffset>)/i, (_, a, n, b) => `${a}${Number(n) + dx}${b}`)
              : ph;
          }
          if (pv) {
            const dy = Math.round((boxCy - fitH) / 2);
            posVXml = dy > 0
              ? pv.replace(/(<wp:posOffset>)(-?\d+)(<\/wp:posOffset>)/i, (_, a, n, b) => `${a}${Number(n) + dy}${b}`)
              : pv;
          }
        } else {
          const mlM = maskedXml.match(/margin-left\s*:\s*(-?\d+(?:\.\d+)?)\s*(pt|cm|mm|in)/i);
          const mtM = maskedXml.match(/margin-top\s*:\s*(-?\d+(?:\.\d+)?)\s*(pt|cm|mm|in)/i);
          const cssToEmu = (numStr: string, u: string) => {
            const n = Number(numStr);
            const ul = u.toLowerCase();
            if (ul === 'cm') return Math.round(n * 360000);
            if (ul === 'mm') return Math.round(n * 36000);
            if (ul === 'in') return Math.round(n * 914400);
            return Math.round(n * 12700);
          };
          if (mlM) {
            const mlEmu = cssToEmu(mlM[1], mlM[2]) + Math.round((boxCx - fitW) / 2);
            posHXml = `<wp:positionH relativeFrom="column"><wp:posOffset>${mlEmu}</wp:posOffset></wp:positionH>`;
          }
          if (mtM) {
            const mtEmu = cssToEmu(mtM[1], mtM[2]) + Math.round((boxCy - fitH) / 2);
            posVXml = `<wp:positionV relativeFrom="paragraph"><wp:posOffset>${mtEmu}</wp:posOffset></wp:positionV>`;
          }
        }

        drawingXml = buildFloatingPhotoRunXml(fitW, fitH, posHXml, posVXml);
      }

      // Strip old sample photo drawings cleanly while keeping any vector rectangle frame (<wps:wsp>) & surrounding text intact!
      const pNodes = extractDirectNodesByTags(maskedXml, ['w:p']);
      if (pNodes.length === 0) return unmaskXmlSubtrees(maskedXml, cleanedPlaceholders);

      const p0 = pNodes[0].xml;
      const p0Text = extractTextFromXmlFragment(p0).trim();
      const hasMixedText =
        p0Text.length > 0 &&
        !/^(?:applicant\s*)?(?:photo|picture|portrait|照片|贴照片处|照片粘贴处)(?:\s*\(.*\))?$/i.test(
          p0Text
        );

      let out = maskedXml.slice(0, pNodes[0].start);

      if (hasMixedText || /<mc:AlternateContent\b/i.test(p0) || /<wps:txbx\b|<v:textbox\b/i.test(p0)) {
        let p0Updated = stripRasterPhotoRunsOutsideTxbx(p0);
        if (drawingXml) {
          p0Updated = p0Updated.replace(/<\/w:p>/i, `${drawingXml}</w:p>`);
        }
        out += p0Updated;
        let cursor = pNodes[0].end;
        for (let i = 1; i < pNodes.length; i++) {
          out += maskedXml.slice(cursor, pNodes[i].start);
          cursor = pNodes[i].end;
          out += stripRasterPhotoRunsOutsideTxbx(pNodes[i].xml);
        }
        out += maskedXml.slice(cursor);
        return unmaskXmlSubtrees(out, cleanedPlaceholders);
      }

      const p0Open = p0.match(/<w:p\b[^>]*\/?>/)?.[0] || '<w:p>';
      if (p0Open.endsWith('/>')) {
        out += drawingXml
          ? `${p0Open.slice(0, -2)}><w:pPr><w:jc w:val="center"/></w:pPr>${drawingXml}</w:p>`
          : p0Open;
      } else {
        const pPrMatch = p0.match(/<w:pPr\b[\s\S]*?<\/w:pPr>/);
        const pPr = pPrMatch ? pPrMatch[0] : '<w:pPr><w:jc w:val="center"/></w:pPr>';
        out += `${p0Open}${pPr}${drawingXml}</w:p>`;
      }

      let cursor = pNodes[0].end;
      for (let i = 1; i < pNodes.length; i++) {
        out += maskedXml.slice(cursor, pNodes[i].start);
        cursor = pNodes[i].end;
        const cleanedPara = stripRasterPhotoRunsOutsideTxbx(pNodes[i].xml).replace(
          /<w:t\b[^>]*>[\s\S]*?<\/w:t>/g,
          '<w:t></w:t>'
        );
        out += cleanedPara;
      }
      out += maskedXml.slice(cursor);
      return unmaskXmlSubtrees(out, cleanedPlaceholders);
    };

    const applyFragment = (locator: string, fragmentXml: string, fallbackRPr = ''): string => {
      let current = fragmentXml;
      if (photoLocators.has(locator)) {
        current = embedPhotoInsideDocxFragment(current);
      }
      const hlMap = hlSlotsByBaseLocator.get(locator);
      if (hlMap && hlMap.size > 0) {
        current = replaceHighlightIndexInDocxFragment(current, hlMap);
      }
      const entries = slotsByLocator.get(locator);
      if (entries && entries.length > 0) {
        for (const { slot, value } of entries) {
          current = replaceTextInsideDocxFragment(current, value, slot, fallbackRPr);
        }
        // Center standalone empty/boxed table cells (<w:tc> without Label: prefix and without checkboxes)
        const isCellRoot = /:r:\d+:c:\d+$/.test(locator);
        if (isCellRoot && /^<w:tc\b/i.test(current.trim())) {
          const allStandaloneBoxValues = entries.every(
            ({ slot }) =>
              slot.docxReplaceMode !== 'replace_after_label' &&
              slot.docxReplaceMode !== 'checkbox' &&
              !slot.mappedFieldKey.startsWith('checkbox') &&
              slot.mappedFieldKey !== 'genderCheckText' &&
              slot.mappedFieldKey !== 'sponsorGenderCheckText' &&
              slot.mappedFieldKey !== 'maritalCheckText' &&
              slot.mappedFieldKey !== 'englishCheckText' &&
              !slot.docxTargetText?.startsWith('__BEFORE_UNIT__:') &&
              !slot.docxTargetText?.startsWith('__UNDERLINE_BLANK__') &&
              !slot.docxTargetText?.startsWith('__UNDERSCORE_BLANK__') &&
              !/[:：]/.test(extractTextFromXmlFragment(fragmentXml))
          );
          if (allStandaloneBoxValues) {
            current = centerStandaloneTableCellXml(current);
            // Global rule for ALL forms: keep filled standalone table-body values uniformly 10.5pt (sz=21)
            // instead of shrinking medium-length names/occupations to 8.5pt/7.5pt while longer rows stay 10.5pt.
            const targetHalfPt = 21;
            const szTag = `<w:sz w:val="${targetHalfPt}"/><w:szCs w:val="${targetHalfPt}"/>`;
            current = current.replace(/<w:r\b([\s\S]*?)<\/w:r>/g, (rXml) => {
              if (!/<w:t\b[^>]*>[^<]+<\/w:t>/.test(rXml)) return rXml;
              // Leave explicit checkbox symbols untouched
              const rTxt = extractTextFromXmlFragment(rXml);
              if (/[□☑☐☒✓✔■]/.test(rTxt)) return rXml;
              if (/<w:rPr\b[\s\S]*?<\/w:rPr>/.test(rXml)) {
                return rXml.replace(/<w:rPr\b[\s\S]*?<\/w:rPr>/, (rPr) => {
                  const nextPr = rPr
                    .replace(/<w:sz\b[^>]*\/?>/gi, '')
                    .replace(/<w:szCs\b[^>]*\/?>/gi, '');
                  return nextPr.replace(/<\/w:rPr>/, `${szTag}</w:rPr>`);
                });
              }
              return rXml.replace(/<w:r\b([^>]*)>/, `<w:r$1><w:rPr>${szTag}</w:rPr>`);
            });
          }
        }
      }
      return current;
    };

    const hasSubParagraphTargetsForCell = (cellLocator: string): boolean => {
      if (isYoujiangDocx && cellLocator === 't:0:r:0:c:0') return true;
      if (isBeihangScholarshipDocx && cellLocator === 't:0:r:11:c:3') return true;
      const pPrefix = `${cellLocator}:p:`;
      for (const k of slotsByLocator.keys()) {
        if (k.startsWith(pPrefix)) return true;
      }
      for (const k of hlSlotsByBaseLocator.keys()) {
        if (k.startsWith(pPrefix)) return true;
      }
      for (const k of photoLocators) {
        if (k.startsWith(pPrefix)) return true;
      }
      return false;
    };

    const resolveYoujiangPermValues = () => {
      const pickSlotVal = (
        matcher: (s: OfflineFormSlot) => boolean
      ): string => {
        for (const s of params.slots) {
          if (!matcher(s)) continue;
          const v = (params.valuesBySlotId[s.id] || '').trim();
          if (v) return v;
        }
        return '';
      };

      const address =
        pickSlotVal((s) => s.id === 'slot_yj_perm_address') ||
        pickSlotVal((s) => s.mappedFieldKey === 'address') ||
        '';
      const addressParts = address
        .split(/[,，]/)
        .map((p) => p.trim())
        .filter(Boolean);
      const addressCountryFromTail =
        addressParts.length >= 2 ? addressParts[addressParts.length - 1] : '';
      const addressCityFromTail =
        addressParts.length >= 2 ? addressParts[addressParts.length - 2] : '';
      const city =
        pickSlotVal((s) => s.id === 'slot_yj_perm_city') ||
        pickSlotVal((s) => s.mappedFieldKey === 'addressCity') ||
        addressCityFromTail ||
        '';
      const rawProvince =
        pickSlotVal((s) => s.id === 'slot_yj_perm_province') ||
        pickSlotVal((s) => s.mappedFieldKey === 'addressProvince') ||
        '';
      const country =
        pickSlotVal((s) => s.id === 'slot_yj_perm_country') ||
        pickSlotVal((s) => s.mappedFieldKey === 'addressCountry') ||
        pickSlotVal((s) => s.mappedFieldKey === 'country') ||
        addressCountryFromTail ||
        '';
      const rawZip =
        pickSlotVal((s) => s.id === 'slot_yj_perm_zip') ||
        pickSlotVal((s) => s.mappedFieldKey === 'addressZip') ||
        '';
      const phone =
        pickSlotVal((s) => s.id === 'slot_yj_perm_phone') ||
        pickSlotVal((s) => s.mappedFieldKey === 'phone') ||
        '';
      const email =
        pickSlotVal((s) => s.id === 'slot_yj_perm_email') ||
        pickSlotVal((s) => s.mappedFieldKey === 'email') ||
        '';

      return {
        city,
        province: rawProvince || city,
        country,
        postalCode: rawZip || '00000',
        address,
        phone,
        email,
      };
    };

    const makeYjRun = (text: string, underlined = false): string => {
      const rPr = `<w:rPr><w:rFonts w:hint="default" w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="SimSun" w:cs="Times New Roman"/><w:b w:val="0"/><w:bCs/><w:sz w:val="18"/><w:szCs w:val="18"/>${underlined ? '<w:u w:val="single"/>' : ''}<w:lang w:val="en-US" w:eastAsia="zh-CN"/></w:rPr>`;
      return `<w:r>${rPr}<w:t xml:space="preserve">${encodeXmlEntities(text)}</w:t></w:r>`;
    };

    const makeYjTabRun = (): string =>
      `<w:r><w:rPr><w:rFonts w:hint="default" w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="SimSun" w:cs="Times New Roman"/><w:b w:val="0"/><w:bCs/><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr><w:tab/></w:r>`;

    const buildInline4ColEduTableXml = (
      rows: Array<{ school: string; duration: string; major: string; certificate: string }>
    ): string => {
      const colWidths = [3000, 2700, 1900, 1812];
      const makeCell = (text: string, widthDxa: number, isLast: boolean): string => {
        const clean = text.trim();
        const rightPad = isLast ? 0 : 180;
        const innerRun = clean
          ? `<w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman" w:eastAsia="SimSun"/><w:color w:val="000000"/><w:sz w:val="18"/><w:szCs w:val="18"/><w:u w:val="single"/></w:rPr><w:t xml:space="preserve">${encodeXmlEntities(clean)}</w:t></w:r>`
          : `<w:r><w:rPr><w:sz w:val="18"/></w:rPr><w:t></w:t></w:r>`;
        return `<w:tc><w:tcPr><w:tcW w:w="${widthDxa}" w:type="dxa"/><w:tcBorders><w:top w:val="none"/><w:left w:val="none"/><w:bottom w:val="none"/><w:right w:val="none"/></w:tcBorders><w:tcMar><w:top w:w="55" w:type="dxa"/><w:left w:w="40" w:type="dxa"/><w:bottom w:w="55" w:type="dxa"/><w:right w:w="${rightPad}" w:type="dxa"/></w:tcMar><w:vAlign w:val="top"/></w:tcPr><w:p><w:pPr><w:spacing w:before="20" w:after="40" w:line="240" w:lineRule="auto"/><w:jc w:val="left"/></w:pPr>${innerRun}</w:p></w:tc>`;
      };

      const trXml = rows
        .filter((r) => r.school || r.duration || r.major || r.certificate)
        .map(
          (r) =>
            `<w:tr><w:trPr><w:cantSplit/></w:trPr>${makeCell(r.school, colWidths[0], false)}${makeCell(r.duration, colWidths[1], false)}${makeCell(r.major, colWidths[2], false)}${makeCell(r.certificate, colWidths[3], true)}</w:tr>`
        )
        .join('');

      return `<w:tbl><w:tblPr><w:tblW w:w="9412" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblBorders><w:top w:val="none" w:sz="0" w:space="0" w:color="auto"/><w:left w:val="none" w:sz="0" w:space="0" w:color="auto"/><w:bottom w:val="none" w:sz="0" w:space="0" w:color="auto"/><w:right w:val="none" w:sz="0" w:space="0" w:color="auto"/><w:insideH w:val="none" w:sz="0" w:space="0" w:color="auto"/><w:insideV w:val="none" w:sz="0" w:space="0" w:color="auto"/></w:tblBorders><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="0" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${colWidths.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>${trXml}</w:tbl>`;
    };

    const transformCellParagraphs = (
      tcXml: string,
      cellLocator: string,
      fallbackRPr: string
    ): string => {
      const { maskedXml, placeholders } = maskXmlSubtrees(tcXml, ['w:tbl', 'w:txbxContent']);
      const pNodes = extractDirectNodesByTags(maskedXml, ['w:p']);
      if (pNodes.length === 0) return tcXml;

      // Check if this cell contains the inline 4-column Education Background table layout
      // (e.g., Sichuan University of Arts and Science Section 11)
      const joinedCellText = pNodes.map((n) => extractTextFromXmlFragment(n.xml)).join(' ');
      const isInline4ColEduCell =
        /最终毕业学校|latest\s*school\s*graduated|school\s*graduated/i.test(joinedCellText) &&
        /在\s*校\s*时\s*间|years\s*attended/i.test(joinedCellText) &&
        /主修专业|field\s*of\s*study/i.test(joinedCellText) &&
        /所获毕业证书|certificate\s*obtained/i.test(joinedCellText);

      if (isInline4ColEduCell) {
        const eduDataParaIndices: number[] = [];
        pNodes.forEach((pNode, pIdx) => {
          const subLoc = `${cellLocator}:p:${pIdx}`;
          const objMap = hlSlotObjsByBaseLocator.get(subLoc);
          if (!objMap || objMap.size === 0) return;
          const keys = Array.from(objMap.values()).map((s) => s.mappedFieldKey);
          const isEduRow = keys.some((k) =>
            /^(seniorHigh|juniorHigh)(School|Duration|Major|Status|Diploma)$/.test(k)
          );
          if (isEduRow) eduDataParaIndices.push(pIdx);
        });

        if (eduDataParaIndices.length > 0) {
          const eduRows = eduDataParaIndices.map((pIdx, rowPos) => {
            const subLoc = `${cellLocator}:p:${pIdx}`;
            const valMap = hlSlotsByBaseLocator.get(subLoc) || new Map<number, string>();
            const objMap = hlSlotObjsByBaseLocator.get(subLoc) || new Map<number, OfflineFormSlot>();
            let school = '';
            let duration = '';
            let major = '';
            let certificate = '';
            let isJuniorRow = rowPos >= 1;

            for (const [hlIdx, slotObj] of objMap.entries()) {
              const v = (valMap.get(hlIdx) || '').trim();
              if (slotObj.mappedFieldKey.startsWith('juniorHigh')) isJuniorRow = true;
              if (slotObj.mappedFieldKey.startsWith('seniorHigh')) isJuniorRow = false;
              if (/School$/i.test(slotObj.mappedFieldKey)) school = v;
              else if (/Duration$/i.test(slotObj.mappedFieldKey)) duration = v;
              else if (/Major$/i.test(slotObj.mappedFieldKey)) major = v;
              else if (/(Status|Diploma)$/i.test(slotObj.mappedFieldKey)) certificate = v;
            }

            const hasAny = Boolean(school || duration || major || certificate);
            if (hasAny) {
              if (!isJuniorRow) {
                if (
                  !certificate ||
                  /^(HIGH\s*SCHOOL|GRADUATED|COMPLETED)$/i.test(certificate)
                ) {
                  certificate = 'SENIOR HIGH';
                }
              } else {
                if (
                  !certificate ||
                  /^(JUNIOR\s*SCHOOL|GRADUATED|COMPLETED)$/i.test(certificate)
                ) {
                  certificate = 'JUNIOR HIGH';
                }
              }
            }

            return { school, duration, major, certificate };
          });

          const firstEduIdx = eduDataParaIndices[0];
          const eduIdxSet = new Set(eduDataParaIndices);
          let out = '';
          let pos = 0;
          pNodes.forEach((pNode, pIdx) => {
            out += maskedXml.slice(pos, pNode.start);
            pos = pNode.end;
            if (pIdx === firstEduIdx) {
              out += buildInline4ColEduTableXml(eduRows);
            } else if (eduIdxSet.has(pIdx)) {
              // Replaced inside the unified 4-column table above
              out += '';
            } else {
              const subLoc = `${cellLocator}:p:${pIdx}`;
              const hasParaTargets =
                photoLocators.has(subLoc) ||
                hlSlotsByBaseLocator.has(subLoc) ||
                slotsByLocator.has(subLoc);
              out += hasParaTargets
                ? applyFragment(subLoc, unmaskXmlSubtrees(pNode.xml, placeholders), fallbackRPr)
                : pNode.xml;
            }
          });
          out += maskedXml.slice(pos);
          return unmaskXmlSubtrees(out, placeholders);
        }
      }

      const isYoujiangPermAddressCell =
        isYoujiangDocx &&
        /永久通讯地址|permanent\s*address\/address\s*for\s*receiving\s*jw202/i.test(
          joinedCellText
        );
      let inYjPermBlock = false;
      const yjVals = isYoujiangPermAddressCell ? resolveYoujiangPermValues() : null;

      let out = '';
      let pos = 0;
      pNodes.forEach((pNode, pIdx) => {
        out += maskedXml.slice(pos, pNode.start);
        pos = pNode.end;
        const subLoc = `${cellLocator}:p:${pIdx}`;

        if (isYoujiangPermAddressCell && yjVals) {
          const pOpenM = pNode.xml.match(/^<w:p\b[^>]*>/);
          const pOpen = pOpenM ? pOpenM[0] : '<w:p>';
          const pPrM = pNode.xml.match(/<w:pPr\b[\s\S]*?<\/w:pPr>/);
          const pPr = pPrM ? pPrM[0] : '';
          const pText = extractTextFromXmlFragment(pNode.xml);

          if (
            !inYjPermBlock &&
            /permanent\s*address\/address\s*for\s*receiving\s*jw202|永久通讯地址\s*permanent\s*address/i.test(
              pText
            )
          ) {
            inYjPermBlock = true;
            out += pNode.xml;
            return;
          }
          if (inYjPermBlock) {
            if (/city\s*:/i.test(pText) && /province\s*:/i.test(pText) && /country\s*:/i.test(pText)) {
              const cleanPPr = pPr.replace(/<w:u\b[^>]*\/?>/gi, '');
              out +=
                `${pOpen}${cleanPPr}` +
                makeYjRun('City: ') +
                makeYjRun(yjVals.city ? `${yjVals.city} ` : '          ', true) +
                makeYjRun('  Province: ') +
                makeYjRun(yjVals.province ? `${yjVals.province} ` : '          ', true) +
                makeYjTabRun() +
                makeYjRun('Country: ') +
                makeYjRun(yjVals.country ? `${yjVals.country}` : '        ', true) +
                makeYjTabRun() +
                makeYjRun('Postal Code: ') +
                makeYjRun(yjVals.postalCode, true) +
                `</w:p>`;
              return;
            }
            if (/^\s*address\s*:/i.test(pText)) {
              const cleanPPr = pPr.replace(/<w:u\b[^>]*\/?>/gi, '');
              out +=
                `${pOpen}${cleanPPr}` +
                makeYjRun('Address: ') +
                makeYjRun(yjVals.address || '                                        ', true) +
                `</w:p>`;
              return;
            }
            if (/phone\s*number\s*:/i.test(pText) && /email\s*:/i.test(pText)) {
              const cleanPPr = pPr.replace(/<w:u\b[^>]*\/?>/gi, '');
              out +=
                `${pOpen}${cleanPPr}` +
                makeYjRun('Phone Number: ') +
                makeYjRun(yjVals.phone || '                  ', true) +
                makeYjTabRun() +
                makeYjRun('Email: ') +
                makeYjRun(yjVals.email || '                        ', true) +
                `</w:p>`;
              return;
            }
            if (/目前联系地址是否与永久通讯地址一致/.test(pText)) {
              const cleanPPr = pPr.replace(/<w:u\b[^>]*\/?>/gi, '');
              out +=
                `${pOpen}${cleanPPr}` +
                makeYjRun('目前联系地址是否与永久通讯地址一致?    ☑是 ') +
                makeYjTabRun() +
                makeYjRun('   □否') +
                `</w:p>`;
              return;
            }
            if (/does\s*your\s*current\s*address\s*correspond/i.test(pText)) {
              const cleanPPr = pPr.replace(/<w:u\b[^>]*\/?>/gi, '');
              out +=
                `${pOpen}${cleanPPr}` +
                makeYjRun('Does your Current Address correspond with the permanent mailing address? ☑Yes') +
                makeYjTabRun() +
                makeYjRun('□No') +
                `</w:p>`;
              return;
            }
            if (/if\s*inconsistent|如不一致请写明/i.test(pText)) {
              inYjPermBlock = false;
              const cleanPPr = pPr.replace(/<w:u\b[^>]*\/?>/gi, '');
              out +=
                `${pOpen}${cleanPPr}` +
                makeYjRun('如不一致请写明 If inconsistent, please specify：') +
                `</w:p>`;
              return;
            }
          }
        }

        const hasParaTargets =
          photoLocators.has(subLoc) ||
          hlSlotsByBaseLocator.has(subLoc) ||
          slotsByLocator.has(subLoc);
        out += hasParaTargets
          ? applyFragment(subLoc, unmaskXmlSubtrees(pNode.xml, placeholders), fallbackRPr)
          : pNode.xml;
      });
      out += maskedXml.slice(pos);
      return unmaskXmlSubtrees(out, placeholders);
    };

    const transformNestedInFragment = (
      fragmentXml: string,
      parentLocator: string,
      startOffset: number
    ): string => {
      const nestedNodes = extractDirectNodesByTags(
        fragmentXml,
        ['w:tbl', 'w:txbxContent'],
        startOffset
      );
      if (nestedNodes.length === 0) return fragmentXml;

      let ntIdx = 0;
      let tbIdx = 0;
      let out = '';
      let pos = 0;
      for (const nested of nestedNodes) {
        out += fragmentXml.slice(pos, nested.start);
        pos = nested.end;
        if (nested.tag === 'w:tbl') {
          out += transformTable(nested.xml, `${parentLocator}:nt:${ntIdx++}`);
        } else {
          const tbGt = findOpenTagEnd(nested.xml, 0);
          const tbEnd = nested.xml.lastIndexOf('</w:txbxContent>');
          if (tbGt >= 0 && tbEnd > tbGt) {
            const inner = nested.xml.slice(tbGt + 1, tbEnd);
            const transformedInner = transformContainer(
              inner,
              `${parentLocator}:tb:${tbIdx++}`,
              { p: 0, t: 0 }
            );
            out += `${nested.xml.slice(0, tbGt + 1)}${transformedInner}${nested.xml.slice(tbEnd)}`;
          } else {
            tbIdx++;
            out += nested.xml;
          }
        }
      }
      out += fragmentXml.slice(pos);
      return out;
    };

    const transformTable = (tblXml: string, tblPrefix: string): string => {
      const tblGt = findOpenTagEnd(tblXml, 0);
      const tblStartOffset = tblGt >= 0 ? tblGt + 1 : 0;
      const tblFallbackRPr = extractCleanRPrFromXml(tblXml);
      const rowCounter = { r: 0 };

      const normalizeBeihangCheckboxSize10 = (tcXml: string): string => {
        return tcXml.replace(/<w:r\b[\s\S]*?<\/w:r>/g, (rXml) => {
          const rTxt = extractTextFromXmlFragment(rXml);
          const isCbRun = /[□☑☐☒✓✔■]/.test(rTxt) || /<w:sz\b[^>]*w:val=["']32["']/i.test(rXml);
          if (!isCbRun) return rXml;
          if (/<w:rPr\b[\s\S]*?<\/w:rPr>/.test(rXml)) {
            return rXml.replace(/<w:rPr\b[\s\S]*?<\/w:rPr>/, (rPr) => {
              const stripped = rPr
                .replace(/<w:sz\b[^>]*\/?>/gi, '')
                .replace(/<w:szCs\b[^>]*\/?>/gi, '');
              return stripped.replace(
                /<\/w:rPr>/,
                '<w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr>'
              );
            });
          }
          return rXml.replace(
            /<w:r\b([^>]*)>/,
            '<w:r$1><w:rPr><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr>'
          );
        });
      };

      const transformCellXml = (
        tcXml: string,
        cellLocator: string,
        rowFallbackRPr: string
      ): string => {
        if (isBeihangScholarshipDocx) {
          // Keep GPA (r:12:c:3) and Awards in High School (r:14:c:1) completely blank
          if (cellLocator === 't:0:r:12:c:3' || cellLocator === 't:0:r:14:c:1') {
            return tcXml;
          }
          // Always set School Applied for (r:10:c:1) to centered "BEIHANG UNIVERSITY"
          if (cellLocator === 't:0:r:10:c:1') {
            const tcPrM = tcXml.match(/<w:tcPr\b[\s\S]*?<\/w:tcPr>/);
            const tcPr = tcPrM ? tcPrM[0] : '';
            const tcOpenM = tcXml.match(/^<w:tc\b[^>]*>/);
            const tcOpen = tcOpenM ? tcOpenM[0] : '<w:tc>';
            return `${tcOpen}${tcPr}<w:p><w:pPr><w:spacing w:line="240" w:lineRule="exact"/><w:jc w:val="center"/><w:rPr><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr></w:pPr><w:r><w:rPr><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr><w:t>BEIHANG UNIVERSITY</w:t></w:r></w:p></w:tc>`;
          }
          // Study Duration (r:11:c:3): 自 From: YYYY 年/Year MM 月/Month / 至 To: YYYY 年/Year MM 月/Month
          if (cellLocator === 't:0:r:11:c:3') {
            const pickField = (key: string): string => {
              for (const s of params.slots) {
                if (s.mappedFieldKey === key) {
                  const v = (params.valuesBySlotId[s.id] ?? '').trim();
                  if (v) return v;
                }
              }
              return '';
            };
            const sy = pickField('studyStartYear');
            const sm = pickField('studyStartMonth');
            const ey = pickField('studyEndYear');
            const em = pickField('studyEndMonth');
            if (sy || sm || ey || em) {
              const tcPrM = tcXml.match(/<w:tcPr\b[\s\S]*?<\/w:tcPr>/);
              const tcPr = tcPrM ? tcPrM[0] : '';
              const tcOpenM = tcXml.match(/^<w:tc\b[^>]*>/);
              const tcOpen = tcOpenM ? tcOpenM[0] : '<w:tc>';
              const rPr = '<w:rPr><w:rFonts w:eastAsia="黑体"/><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr>';
              const pPr = `<w:pPr><w:spacing w:line="240" w:lineRule="exact"/>${rPr}</w:pPr>`;
              const line1 = `自 From:  ${sy || '    '} 年/Year  ${sm || '  '} 月/Month`;
              const line2 = `至 To:    ${ey || '    '} 年/Year  ${em || '  '} 月/Month`;
              return `${tcOpen}${tcPr}<w:p>${pPr}<w:r>${rPr}<w:t xml:space="preserve">${encodeXmlEntities(line1)}</w:t></w:r></w:p><w:p>${pPr}<w:r>${rPr}<w:t xml:space="preserve">${encodeXmlEntities(line2)}</w:t></w:r></w:p></w:tc>`;
            }
          }
        }
        // Xingtai University direct handlers:
        // (1) Student Category Table 1 (r:2..r:6, c:2): fill major & study duration ONLY for checked program row; clear unchecked rows!
        if (isXingtaiDocx && /^t:1:r:[2-6]:c:2$/.test(cellLocator)) {
          const rNum = Number(cellLocator.split(':')[3]);
          const nonDegreeOn = Boolean(xingtaiProgramChecked.get(2));
          const preUgOn = Boolean(xingtaiProgramChecked.get(3));
          const bachelorOn = Boolean(xingtaiProgramChecked.get(5));
          const anyChecked = nonDegreeOn || preUgOn || bachelorOn;
          if (anyChecked) {
            const pickFromCheckedOrSafe = (
              key: string,
              preferredLocPrefixes: string[]
            ): string => {
              // 1) First, prefer the checked program row's own slot(s)
              for (const pref of preferredLocPrefixes) {
                for (const s of params.slots) {
                  if (
                    s.mappedFieldKey === key &&
                    s.docxLocator &&
                    (s.docxLocator === pref || s.docxLocator.startsWith(`${pref}:`))
                  ) {
                    const v = (params.valuesBySlotId[s.id] ?? '').trim();
                    if (v) return v;
                  }
                }
              }
              // 2) Fallback: any slot with that key NOT belonging to an unchecked t:1:r:[2-6]:c:2 row
              const uncheckedRows = new Set<number>();
              if (!nonDegreeOn) uncheckedRows.add(2);
              if (!preUgOn) {
                uncheckedRows.add(3);
                uncheckedRows.add(4);
              }
              if (!bachelorOn) {
                uncheckedRows.add(5);
                uncheckedRows.add(6);
              }
              for (const s of params.slots) {
                if (s.mappedFieldKey !== key) continue;
                const loc = s.docxLocator || '';
                const m = loc.match(/^t:1:r:([2-6]):c:2(?::|$)/);
                if (m && uncheckedRows.has(Number(m[1]))) continue;
                const v = (params.valuesBySlotId[s.id] ?? '').trim();
                if (v) return v;
              }
              return '';
            };
            const checkedMajorPrefs = [
              ...(bachelorOn ? ['t:1:r:5:c:2'] : []),
              ...(preUgOn ? ['t:1:r:3:c:2'] : []),
            ];
            const checkedDurPrefs = [
              ...(bachelorOn ? ['t:1:r:6:c:2'] : []),
              ...(preUgOn ? ['t:1:r:4:c:2'] : []),
              ...(nonDegreeOn ? ['t:1:r:2:c:2'] : []),
            ];
            const majorVal = pickFromCheckedOrSafe('targetMajor', checkedMajorPrefs);
            const sm = pickFromCheckedOrSafe('studyStartMonth', checkedDurPrefs);
            const sy = pickFromCheckedOrSafe('studyStartYear', checkedDurPrefs);
            const em = pickFromCheckedOrSafe('studyEndMonth', checkedDurPrefs);
            const ey = pickFromCheckedOrSafe('studyEndYear', checkedDurPrefs);
            if (rNum === 2) return makeXingtaiDurationCellXml(tcXml, sm, sy, em, ey, nonDegreeOn);
            if (rNum === 3) return makeXingtaiMajorCellXml(tcXml, preUgOn ? majorVal : '');
            if (rNum === 4) return makeXingtaiDurationCellXml(tcXml, sm, sy, em, ey, preUgOn);
            if (rNum === 5) return makeXingtaiMajorCellXml(tcXml, bachelorOn ? majorVal : '');
            if (rNum === 6) return makeXingtaiDurationCellXml(tcXml, sm, sy, em, ey, bachelorOn);
          }
        }
        // (2) Education Background Table 2 (r:1 Junior High, r:2 Senior High): Dates of Attendance | School Name | Certificate or Diploma
        if (isXingtaiDocx && /^t:2:r:[12]:c:[0-2]$/.test(cellLocator)) {
          const isRow1 = cellLocator.startsWith('t:2:r:1:');
          const col = Number(cellLocator.slice(-1));
          const rawC0 = xingtaiPickByLocator(isRow1 ? 't:2:r:1:c:0' : 't:2:r:2:c:0');
          const rawC1 = xingtaiPickByLocator(isRow1 ? 't:2:r:1:c:1' : 't:2:r:2:c:1');
          const rawC2 = xingtaiPickByLocator(isRow1 ? 't:2:r:1:c:2' : 't:2:r:2:c:2');
          // Detect legacy shifted slots (c:0=startDate, c:1=endDate, c:2=schoolName)
          const wasShifted = isLoneIsoDate(rawC0) && isLoneIsoDate(rawC1) && Boolean(rawC2);
          const durationVal = normalizeXingtaiDuration(
            wasShifted
              ? `${rawC0} TO ${rawC1}`
              : xingtaiPickField(isRow1 ? 'juniorHighDuration' : 'seniorHighDuration') || rawC0
          );
          const schoolVal = (
            wasShifted
              ? rawC2
              : xingtaiPickField(isRow1 ? 'juniorHighSchool' : 'seniorHighSchool') || rawC1
          ).trim();
          const hasEdu = Boolean(durationVal || schoolVal);
          const certVal = hasEdu ? (isRow1 ? 'JUNIOR HIGH' : 'SENIOR HIGH') : '';
          if (col === 0) return makeXingtaiEduCellXml(tcXml, durationVal);
          if (col === 1) return makeXingtaiEduCellXml(tcXml, schoolVal);
          if (col === 2) return makeXingtaiEduCellXml(tcXml, certVal);
        }
        const tcGt = findOpenTagEnd(tcXml, 0);
        const tcOffset = tcGt >= 0 ? tcGt + 1 : 0;
        let updated = transformNestedInFragment(tcXml, cellLocator, tcOffset);
        if (hasSubParagraphTargetsForCell(cellLocator)) {
          updated = transformCellParagraphs(updated, cellLocator, rowFallbackRPr);
        }
        updated = applyFragment(cellLocator, updated, rowFallbackRPr);
        if (
          isBeihangScholarshipDocx &&
          (cellLocator === 't:0:r:2:c:3' ||
            cellLocator === 't:0:r:4:c:3' ||
            cellLocator === 't:0:r:13:c:5')
        ) {
          updated = normalizeBeihangCheckboxSize10(updated);
        }
        return updated;
      };

      const transformCellsInXml = (
        xml: string,
        offset: number,
        rIdx: number,
        cellCounter: { c: number },
        rowFallbackRPr: string
      ): string => {
        const items = extractDirectNodesByTags(xml, ['w:tc', 'w:sdt'], offset);
        let out = '';
        let pos = 0;
        for (const item of items) {
          out += xml.slice(pos, item.start);
          pos = item.end;
          if (item.tag === 'w:tc') {
            const cIdx = cellCounter.c++;
            out += transformCellXml(item.xml, `${tblPrefix}:r:${rIdx}:c:${cIdx}`, rowFallbackRPr);
          } else {
            out += transformSdt(item.xml, (scInner) =>
              transformCellsInXml(scInner, 0, rIdx, cellCounter, rowFallbackRPr)
            );
          }
        }
        out += xml.slice(pos);
        return out;
      };

      const transformRowsInXml = (xml: string, offset: number): string => {
        const items = extractDirectNodesByTags(xml, ['w:tr', 'w:sdt'], offset);
        // For Xingtai Table 1 (Student Category), scan checkbox states BEFORE transforming rows
        if (isXingtaiDocx && tblPrefix === 't:1') {
          let scanRowIdx = 0;
          for (const item of items) {
            if (item.tag === 'w:tr') {
              if (scanRowIdx === 2 || scanRowIdx === 3 || scanRowIdx === 5) {
                xingtaiProgramChecked.set(scanRowIdx, isXingtaiRowChecked(item.xml));
              }
              scanRowIdx++;
            }
          }
        }
        let out = '';
        let pos = 0;
        for (const item of items) {
          out += xml.slice(pos, item.start);
          pos = item.end;
          if (item.tag === 'w:tr') {
            const rIdx = rowCounter.r++;
            const trGt = findOpenTagEnd(item.xml, 0);
            const rowRPrCandidate = extractCleanRPrFromXml(item.xml);
            const rowHasLatinBody = /(?:times new roman|calibri|arial|cambria|georgia|tahoma)/i.test(
              rowRPrCandidate
            );
            const tblHasLatinBody = /(?:times new roman|calibri|arial|cambria|georgia|tahoma)/i.test(
              tblFallbackRPr
            );
            const rowFallbackRPr =
              rowRPrCandidate && (rowHasLatinBody || !tblHasLatinBody)
                ? rowRPrCandidate
                : tblFallbackRPr || rowRPrCandidate;
            out += transformCellsInXml(
              item.xml,
              trGt >= 0 ? trGt + 1 : 0,
              rIdx,
              { c: 0 },
              rowFallbackRPr
            );
          } else {
            out += transformSdt(item.xml, (scInner) => transformRowsInXml(scInner, 0));
          }
        }
        out += xml.slice(pos);
        return out;
      };

      return transformRowsInXml(tblXml, tblStartOffset);
    };

    const transformSdt = (sdtXml: string, transformInner: (inner: string) => string): string => {
      const sdtGt = findOpenTagEnd(sdtXml, 0);
      const sdtContents = extractDirectNodesByTags(
        sdtXml,
        ['w:sdtContent'],
        sdtGt >= 0 ? sdtGt + 1 : 0
      );
      if (sdtContents.length === 0) return sdtXml;
      let out = '';
      let pos = 0;
      for (const sc of sdtContents) {
        out += sdtXml.slice(pos, sc.start);
        pos = sc.end;
        const scGt = findOpenTagEnd(sc.xml, 0);
        const scEnd = sc.xml.lastIndexOf('</w:sdtContent>');
        if (scGt >= 0 && scEnd > scGt) {
          const inner = sc.xml.slice(scGt + 1, scEnd);
          out += `${sc.xml.slice(0, scGt + 1)}${transformInner(inner)}${sc.xml.slice(scEnd)}`;
        } else {
          out += sc.xml;
        }
      }
      out += sdtXml.slice(pos);
      return out;
    };

    const transformContainer = (
      containerXml: string,
      locPrefix: string,
      counters: { p: number; t: number }
    ): string => {
      const nodes = extractDirectNodesByTags(containerXml, ['w:p', 'w:tbl', 'w:sdt']);
      let out = '';
      let lastPos = 0;

      for (const node of nodes) {
        out += containerXml.slice(lastPos, node.start);
        lastPos = node.end;

        if (node.tag === 'w:sdt') {
          out += transformSdt(node.xml, (scInner) => transformContainer(scInner, locPrefix, counters));
        } else if (node.tag === 'w:p') {
          const pIdx = counters.p++;
          const locator = locPrefix ? `${locPrefix}:p:${pIdx}` : `p:${pIdx}`;
          const pPlain = extractTextFromXmlFragment(node.xml);
          const isIntegrityIntroPara =
            isBeihangIntegrityDocx &&
            (locator === 'p:11' || /^\s*(?:本人郑重承诺|i\s*solemnly\s*understand)/i.test(pPlain));
          if (isIntegrityIntroPara) {
            out += node.xml;
            continue;
          }
          const pickSlotValByKey = (key: string): string => {
            for (const s of params.slots) {
              if (s.mappedFieldKey === key) {
                const v = (params.valuesBySlotId[s.id] ?? '').trim();
                if (v) return v;
              }
            }
            return '';
          };
          const replaceAfterFirstColonClean = (pXml: string, value: string): string => {
            const pOpenM = pXml.match(/^<w:p\b[^>]*>/);
            const pOpen = pOpenM ? pOpenM[0] : '<w:p>';
            const pPrM = pXml.match(/<w:pPr\b[\s\S]*?<\/w:pPr>/);
            const pPr = pPrM ? pPrM[0] : '';
            const colonM = pPlain.match(/^([^:：]*[:：])/);
            if (!colonM) return pXml;
            const labelPrefix = colonM[1];
            const firstRunRPr =
              pXml.match(/<w:r\b[\s\S]*?<w:rPr\b[\s\S]*?<\/w:rPr>/)?.[0]
                ?.match(/<w:rPr\b[\s\S]*?<\/w:rPr>/)?.[0] ||
              '<w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr>';
            const cleanValRPr = firstRunRPr
              .replace(/<w:highlight\b[^>]*\/?>/gi, '')
              .replace(/<w:highlight\b[\s\S]*?<\/w:highlight>/gi, '')
              .replace(/<w:shd\b[^>]*\/?>/gi, '')
              .replace(/<w:shd\b[\s\S]*?<\/w:shd>/gi, '')
              .replace(/<w:rStyle\b[^>]*\/?>/gi, '');
            const labelRunRPr = cleanValRPr;
            // Preserve trailing English line after <w:br/> if present in the same paragraph
            const brRunMatch = pXml.match(
              /(<w:r\b[^>]*>(?:(?!<\/w:r>)[\s\S])*<w:br\b[^>]*\/>[\s\S]*)<\/w:p>$/i
            );
            const trailingBrXml = brRunMatch ? brRunMatch[1] : '';
            return `${pOpen}${pPr}<w:r>${labelRunRPr}<w:t xml:space="preserve">${encodeXmlEntities(labelPrefix)} </w:t></w:r><w:r>${cleanValRPr}<w:t xml:space="preserve">${encodeXmlEntities(value)}</w:t></w:r>${trailingBrXml}</w:p>`;
          };
          const isCommitmentNamePara =
            /(?:承诺人姓名|full\s*name\s*\(\s*as\s*in\s*your\s*passport\s*\))/i.test(pPlain) &&
            !/(?:签名|signature)/i.test(pPlain) &&
            /[:：]/.test(pPlain);
          if (isCommitmentNamePara) {
            const authFullName =
              params.authoritativeStudent?.fullName?.trim() ||
              [params.authoritativeStudent?.surname, params.authoritativeStudent?.givenName]
                .filter(Boolean)
                .join(' ')
                .trim() ||
              pickSlotValByKey('fullName');
            if (authFullName) {
              out += replaceAfterFirstColonClean(node.xml, authFullName);
              continue;
            }
          }
          const isCommitmentPassportPara =
            isBeihangIntegrityDocx &&
            /(?:身份证件类型及号码|type\s*&\s*no\.?\s*of\s*identity\s*document)/i.test(pPlain) &&
            /[:：]/.test(pPlain);
          if (isCommitmentPassportPara) {
            const authPassport =
              params.authoritativeStudent?.passportNumber?.trim() ||
              pickSlotValByKey('passportNumber');
            if (authPassport) {
              out += replaceAfterFirstColonClean(node.xml, authPassport);
              continue;
            }
          }
          const pGt = findOpenTagEnd(node.xml, 0);
          const withNestedTb = transformNestedInFragment(
            node.xml,
            locator,
            pGt >= 0 ? pGt + 1 : 0
          );
          out += applyFragment(locator, withNestedTb);
        } else {
          const tIdx = counters.t++;
          const tblPrefix = locPrefix ? `${locPrefix}:t:${tIdx}` : `t:${tIdx}`;
          out += transformTable(node.xml, tblPrefix);
        }
      }
      out += containerXml.slice(lastPos);
      return out;
    };

    const outBody = transformContainer(bodySlice.inner, '', { p: 0, t: 0 });
    // Clear duplicate 2nd referee row when Row 1 right above already contains fixed MALISHAEDU recommender info
    const cleanedRefereeBody = outBody.replace(
      /(<w:tr\b[^>]*>(?:(?!<w:tr\b)[\s\S])*?MALISHAEDU(?:(?!<w:tr\b)[\s\S])*?<\/w:tr>)(\s*<w:tr\b[^>]*>(?:(?!<w:tr\b)[\s\S])*?<\/w:tr>)/gi,
      (fullMatch, row1: string, row2: string) => {
        const row2Plain = row2.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
        if (
          row2Plain &&
          /(?:malishaedu|alishaedu|bangladeshi|angladeshi|agent|gent|mmarufbd@|\+8618613114366)/i.test(
            row2Plain
          )
        ) {
          // Blank out text inside duplicate Row 2 cells while keeping table borders & structure intact
          const blankRow2 = row2.replace(/<w:t\b[^>]*>[^<]*<\/w:t>/g, '<w:t></w:t>');
          return `${row1}${blankRow2}`;
        }
        return fullMatch;
      }
    );
    const updatedDocXml = enforceNumericOnlyDateUnderlinesInXml(
      docXml.slice(0, bodySlice.start) +
        cleanedRefereeBody +
        docXml.slice(bodySlice.start + bodySlice.inner.length)
    );

    zip.file('word/document.xml', updatedDocXml);

    // Also update header/footer XML parts if any slot targets them
    const headerFooterPaths = getHeaderFooterPathsFromZip(zip);
    for (const partPath of headerFooterPaths) {
      const baseName = path.posix.basename(partPath);
      const prefix = `${baseName}:`;
      const hasPartSlots =
        Array.from(slotsByLocator.keys()).some((loc) => loc.startsWith(prefix)) ||
        Array.from(hlSlotsByBaseLocator.keys()).some((loc) => loc.startsWith(prefix)) ||
        Array.from(photoLocators).some((loc) => loc.startsWith(prefix));
      if (!hasPartSlots) continue;

      const partFile = zip.file(partPath);
      if (!partFile) continue;
      const partXml = await partFile.async('string');
      const slice = extractXmlContainerSlice(
        partXml,
        /<w:(?:hdr|ftr)\b[^>]*>([\s\S]*?)<\/w:(?:hdr|ftr)>/
      );
      if (slice) {
        const updatedInner = transformContainer(slice.inner, baseName, { p: 0, t: 0 });
        const updatedPartXml = enforceNumericOnlyDateUnderlinesInXml(
          partXml.slice(0, slice.start) +
            updatedInner +
            partXml.slice(slice.start + slice.inner.length)
        );
        zip.file(partPath, updatedPartXml);
      } else {
        zip.file(
          partPath,
          enforceNumericOnlyDateUnderlinesInXml(
            transformContainer(partXml, baseName, { p: 0, t: 0 })
          )
        );
      }
    }

    if (
      (params.applicantSignatureBuffer && params.applicantSignatureBuffer.length > 0) ||
      (params.sponsorSignatureBuffer && params.sponsorSignatureBuffer.length > 0)
    ) {
      await embedSignaturesIntoDocxZip(zip, {
        applicantSignatureBuffer: params.applicantSignatureBuffer,
        sponsorSignatureBuffer: params.sponsorSignatureBuffer,
      });
    }

    const outBuf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    return {
      buffer: outBuf,
      downloadExt: 'docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    };
  }

  // PDF or Image -> preserve original layout & underlines cleanly, analyze per-slot font/size/baseline, then fill
  let pdfDoc: PDFDocument;
  if (params.fileFormat === 'pdf') {
    pdfDoc = await PDFDocument.load(params.fileBuffer, { ignoreEncryption: true });
  } else {
    pdfDoc = await PDFDocument.create();
    const isPng =
      params.mimeType === 'image/png' ||
      params.fileBuffer.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const embedded = isPng
      ? await pdfDoc.embedPng(params.fileBuffer)
      : await pdfDoc.embedJpg(params.fileBuffer);
    const page = pdfDoc.addPage([embedded.width, embedded.height]);
    page.drawImage(embedded, {
      x: 0,
      y: 0,
      width: embedded.width,
      height: embedded.height,
    });
  }

  // Strip yellow highlight rectangles directly in PDF page streams so underlines/borders underneath are NEVER erased!
  const horizontalRulesByPage =
    params.fileFormat === 'pdf'
      ? stripYellowHighlightsAndCollectRules(pdfDoc)
      : new Map<number, PdfHorizontalRule[]>();

  // Inspect existing text items (fontFamily, fontSize, baselineY, alignment) per page using pdfjs-dist
  const analyzedTextByPage =
    params.fileFormat === 'pdf'
      ? await extractPdfPageTextMetrics(params.fileBuffer)
      : new Map<number, PdfTextMetric[]>();

  const fonts: Record<'serif' | 'sans-serif' | 'monospace', PDFFont> = {
    serif: await pdfDoc.embedFont(StandardFonts.TimesRoman),
    'sans-serif': await pdfDoc.embedFont(StandardFonts.Helvetica),
    monospace: await pdfDoc.embedFont(StandardFonts.Courier),
  };

  const pages = pdfDoc.getPages();

  let embeddedPhoto: Awaited<ReturnType<PDFDocument['embedJpg']>> | null = null;
  if (params.studentPhotoBuffer && params.studentPhotoBuffer.length > 0) {
    try {
      const normalizedPhoto = getRuntimeCrmConfig().aiEngine.autoPhotoWhiteBg
        ? ensureWhiteBackgroundPhotoBuffer(params.studentPhotoBuffer)
        : params.studentPhotoBuffer;
      const isPng = normalizedPhoto
        .subarray(0, 4)
        .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
      embeddedPhoto = isPng
        ? await pdfDoc.embedPng(normalizedPhoto)
        : await pdfDoc.embedJpg(normalizedPhoto);
    } catch {
      embeddedPhoto = null;
    }
  }

  for (const slot of params.slots) {
    const rawVal = (params.valuesBySlotId[slot.id] || '').trim();
    const pageNum = Math.max(1, Math.min(pages.length, slot.page || 1));
    const page = pages[pageNum - 1];
    const { width: pageW, height: pageH } = page.getSize();

    const boxX = (slot.xPct / 100) * pageW;
    const boxW = Math.max(10, (slot.wPct / 100) * pageW);
    const boxH = Math.max(9, (slot.hPct / 100) * pageH);
    const boxTopY = pageH - (slot.yPct / 100) * pageH;
    const boxBottomY = boxTopY - boxH;

    // 1. Photo box embedding (aspect-ratio-fitted & centered inside the exact photo box)
    if (slot.mappedFieldKey === 'studentPhoto') {
      if (embeddedPhoto) {
        const availW = Math.max(8, boxW - 2);
        const availH = Math.max(8, boxH - 2);
        const { fitW, fitH } = fitAspectBox(availW, availH, embeddedPhoto.width, embeddedPhoto.height);
        const drawX = boxX + 1 + (availW - fitW) / 2;
        const drawY = boxBottomY + 1 + (availH - fitH) / 2;
        page.drawRectangle({
          x: boxX,
          y: boxBottomY,
          width: boxW,
          height: boxH,
          color: rgb(1, 1, 1),
        });
        page.drawImage(embeddedPhoto, {
          x: drawX,
          y: drawY,
          width: fitW,
          height: fitH,
        });
      }
      continue;
    }

    // Analyze surrounding / underlying PDF font, size, baseline, and underlines for this exact slot
    const pageMetrics = analyzedTextByPage.get(pageNum) || [];
    const pageRules = horizontalRulesByPage.get(pageNum) || [];
    const slotStyle = analyzeSlotTypography({
      boxX,
      boxW,
      boxH,
      boxBottomY,
      boxTopY,
      pageMetrics,
      pageRules,
    });

    // 2. Checkbox vector checkmark drawing
    if (slot.mappedFieldKey.startsWith('checkbox')) {
      if (slotStyle.hasSampleText) {
        page.drawRectangle({
          x: boxX + 0.5,
          y: boxBottomY + 0.5,
          width: Math.max(4, boxW - 1),
          height: Math.max(4, boxH - 1),
          color: rgb(1, 1, 1),
        });
      }
      if (/^(checked|yes|true|1|✓|✔|x)$/i.test(rawVal)) {
        const cx = boxX + boxW * 0.5;
        const cy = boxBottomY + boxH * 0.5;
        const s = Math.min(boxW, boxH) * 0.34;
        page.drawLine({
          start: { x: cx - s * 0.9, y: cy + s * 0.05 },
          end: { x: cx - s * 0.15, y: cy - s * 0.75 },
          thickness: 1.4,
          color: rgb(0, 0, 0),
        });
        page.drawLine({
          start: { x: cx - s * 0.15, y: cy - s * 0.75 },
          end: { x: cx + s * 0.95, y: cy + s * 0.8 },
          thickness: 1.4,
          color: rgb(0, 0, 0),
        });
      }
      continue;
    }

    // Mask old sample glyphs strictly ABOVE any black underline so underlines remain 100% intact.
    // Preserve custom/unmatched slots when empty (e.g. checked static options like Self-Supporting).
    const shouldMaskSample =
      slotStyle.hasSampleText &&
      (slot.mappedFieldKey === 'clearMask' || Boolean(rawVal) || slot.mappedFieldKey !== 'custom');
    if (shouldMaskSample) {
      const maskX = Math.max(0, slotStyle.maskLeftX);
      const maskRight = Math.min(pageW, slotStyle.maskRightX);
      const maskW = Math.max(2, maskRight - maskX);
      const maskH = Math.max(2, slotStyle.maskTopY - slotStyle.maskBottomY);
      page.drawRectangle({
        x: maskX,
        y: slotStyle.maskBottomY,
        width: maskW,
        height: maskH,
        color: rgb(1, 1, 1),
      });
    }

    if (!rawVal || slot.mappedFieldKey === 'clearMask') {
      continue;
    }

    // Sanitize non-WinAnsi characters safely so pdf-lib StandardFonts never throw
    const safeText = rawVal.replace(/[^\x20-\x7E]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!safeText) continue;

    const chosenFont = fonts[slotStyle.fontFamily];
    let fontSize = slotStyle.fontSize;
    const fitWidth = slotStyle.maxFitWidth;
    while (fontSize > 6.0 && chosenFont.widthOfTextAtSize(safeText, fontSize) > fitWidth) {
      fontSize -= 0.25;
    }

    const textW = chosenFont.widthOfTextAtSize(safeText, fontSize);
    let drawX = slotStyle.drawX;
    if (slotStyle.centered || (boxW < 30 && textW <= boxW + 2)) {
      drawX = Math.max(boxX, boxX + (boxW - textW) / 2);
    }

    // Keep baseline Y aligned with original form typography
    const drawY = slotStyle.baselineY;

    page.drawText(safeText, {
      x: drawX,
      y: drawY,
      size: fontSize,
      font: chosenFont,
      color: rgb(0, 0, 0),
      maxWidth: Math.max(12, fitWidth),
      lineHeight: fontSize * 1.15,
    });
  }

  const pdfBytes = await pdfDoc.save();
  return {
    buffer: Buffer.from(pdfBytes),
    downloadExt: 'pdf',
    mimeType: 'application/pdf',
  };
}

