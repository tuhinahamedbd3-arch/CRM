import { AppendixItem, PaperChapter, ReferenceItem } from '../types/paper';

export interface PaperStats {
  bodyWords: number;
  totalWords: number;
  estimatedPages: number;
  chapterCount: number;
  referenceCount: number;
  tableCount: number;
  figureCount: number;
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export function computePaperStats(
  abstractParagraphs: string[],
  acknowledgements: string[],
  chapters: PaperChapter[],
  references: ReferenceItem[],
  appendices: AppendixItem[],
  layoutStyle: 'standard' | 'journal' = 'standard'
): PaperStats {
  let bodyWords = 0;
  let tableCount = 0;
  let figureCount = 0;

  for (const ch of chapters) {
    bodyWords += countWords(ch.title) + 2;
    for (const sec of ch.sections) {
      bodyWords += countWords(sec.title) + 2;
      for (const p of sec.paragraphs) {
        bodyWords += countWords(p);
      }
      if (sec.table) tableCount += 1;
      if (sec.chart) figureCount += 1;
      if (sec.diagram) figureCount += 1;
    }
  }

  let frontMatterWords = 0;
  for (const p of abstractParagraphs) frontMatterWords += countWords(p);
  for (const p of acknowledgements) frontMatterWords += countWords(p);

  let backMatterWords = 0;
  for (const r of references) backMatterWords += countWords(r.citation);
  for (const app of appendices) {
    backMatterWords += countWords(app.title) + countWords(app.intro);
    for (const item of app.items) {
      backMatterWords += countWords(item.heading) + countWords(item.detail);
    }
  }

  const totalWords = bodyWords + frontMatterWords + backMatterWords;

  let estimatedPages: number;
  if (layoutStyle === 'journal') {
    // 2-column 10pt single/1.15-spaced academic journal format (~620 words/page) + 5 front-matter pages
    const prosePages = bodyWords / 620;
    const backPages = backMatterWords / 540;
    const frontMatterPages = 5;
    const visualPages = tableCount * 0.35 + figureCount * 0.4;
    estimatedPages = Math.round(frontMatterPages + prosePages + backPages + visualPages);
  } else {
    // Standard 1-column double-spaced Times New Roman 12pt, 1-inch margins
    const prosePages = bodyWords / 275;
    const backPages = backMatterWords / 250;
    const frontMatterPages = 5;
    const visualAndBreakPages = tableCount * 0.4 + figureCount * 0.45 + 1.0;
    estimatedPages = Math.round(frontMatterPages + prosePages + backPages + visualAndBreakPages);
  }

  return {
    bodyWords,
    totalWords,
    estimatedPages,
    chapterCount: chapters.length,
    referenceCount: references.length,
    tableCount,
    figureCount,
  };
}
