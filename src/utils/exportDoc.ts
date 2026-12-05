import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  ImageRun,
  ISectionOptions,
  LineRuleType,
  Packer,
  PageNumber,
  Paragraph,
  SectionType,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
} from 'docx';
import { COVER_LOGO_URL } from '../data/paperMeta';
import {
  AppendixItem,
  ChartSpec,
  DataTable,
  PaperChapter,
  PaperMetadata,
  ReferenceItem,
} from '../types/paper';
import {
  buildChartSvg,
  buildDiagramSvg,
  loadLogoPngBytes,
  RenderedSvgAsset,
  svgToPngBytes,
} from './diagramSvg';

export type PaperTint = 'white' | 'pearl' | 'linen';

const PAPER_TINT_HEX: Record<PaperTint, string | undefined> = {
  white: undefined,
  pearl: 'F3F6FA',
  linen: 'FBF9F3',
};

const FONT = 'Times New Roman';
const BODY_SIZE = 24; // 12pt
const JOURNAL_BODY_SIZE = 20; // 10pt
const SMALL_SIZE = 20; // 10pt
const HEADING_SIZE = 28; // 14pt
const TITLE_SIZE = 34; // 17pt
const DOUBLE_LINE = 480; // 2.0 line spacing
const JOURNAL_LINE = 276; // 1.15 line spacing
const OXBLOOD = '881337';
const SLATE_INK = '0F172A';

function bodyParagraph(
  text: string,
  opts?: {
    indent?: boolean;
    indentSize?: number;
    pageBreakBefore?: boolean;
    after?: number;
    align?: (typeof AlignmentType)[keyof typeof AlignmentType];
    line?: number;
    size?: number;
  }
): Paragraph {
  return new Paragraph({
    pageBreakBefore: opts?.pageBreakBefore,
    alignment: opts?.align ?? AlignmentType.JUSTIFIED,
    indent: opts?.indent === false ? undefined : { firstLine: opts?.indentSize ?? 720 },
    spacing: {
      line: opts?.line ?? DOUBLE_LINE,
      lineRule: LineRuleType.AUTO,
      after: opts?.after ?? 100,
    },
    children: [
      new TextRun({
        text,
        font: FONT,
        size: opts?.size ?? BODY_SIZE,
      }),
    ],
  });
}

function dropCapParagraph(
  text: string,
  opts?: {
    line?: number;
    size?: number;
    after?: number;
  }
): Paragraph {
  const firstChar = text.charAt(0);
  const rest = text.slice(1);
  return new Paragraph({
    alignment: AlignmentType.JUSTIFIED,
    spacing: {
      line: opts?.line ?? JOURNAL_LINE,
      lineRule: LineRuleType.AUTO,
      after: opts?.after ?? 80,
    },
    children: [
      new TextRun({
        text: firstChar,
        font: FONT,
        size: 38,
        bold: true,
        color: OXBLOOD,
      }),
      new TextRun({
        text: rest,
        font: FONT,
        size: opts?.size ?? JOURNAL_BODY_SIZE,
      }),
    ],
  });
}

function sectionTitle(text: string, pageBreakBefore = false, after = 240, color?: string): Paragraph {
  return new Paragraph({
    pageBreakBefore,
    keepNext: true,
    alignment: AlignmentType.LEFT,
    border: {
      bottom: { style: BorderStyle.SINGLE, size: 12, color: OXBLOOD },
    },
    spacing: {
      line: 340,
      lineRule: LineRuleType.AUTO,
      before: pageBreakBefore ? 0 : 260,
      after,
    },
    children: [
      new TextRun({
        text,
        font: FONT,
        size: HEADING_SIZE,
        bold: true,
        color: color ?? SLATE_INK,
      }),
    ],
  });
}

function subHeading(text: string, isJournal = false): Paragraph {
  return new Paragraph({
    alignment: AlignmentType.LEFT,
    keepNext: true,
    border: {
      bottom: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
    },
    spacing: {
      line: isJournal ? 280 : 340,
      lineRule: LineRuleType.AUTO,
      before: isJournal ? 170 : 240,
      after: isJournal ? 80 : 120,
    },
    children: [
      new TextRun({
        text,
        font: FONT,
        size: isJournal ? 21 : BODY_SIZE,
        bold: true,
        color: OXBLOOD,
      }),
    ],
  });
}

function buildWordTable(
  headers: string[],
  rows: (string | number)[][],
  caption: string,
  sourceNote: string,
  accentColor?: string
): (Paragraph | Table)[] {
  const noBorder = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
  const ruleTopBottom = {
    style: BorderStyle.SINGLE,
    size: 12,
    color: accentColor ?? SLATE_INK,
  };
  const ruleSubtle = {
    style: BorderStyle.SINGLE,
    size: 4,
    color: 'CBD5E1',
  };

  const tableRows: TableRow[] = [
    new TableRow({
      tableHeader: true,
      cantSplit: true,
      children: headers.map(
        (h) =>
          new TableCell({
            shading: {
              type: ShadingType.CLEAR,
              fill: 'F8FAFC',
            },
            margins: { top: 90, bottom: 90, left: 100, right: 100 },
            borders: {
              top: ruleTopBottom,
              bottom: ruleTopBottom,
              left: noBorder,
              right: noBorder,
            },
            children: [
              new Paragraph({
                alignment: AlignmentType.LEFT,
                spacing: { line: 260, lineRule: LineRuleType.AUTO, after: 0 },
                children: [
                  new TextRun({
                    text: h,
                    font: FONT,
                    size: SMALL_SIZE,
                    bold: true,
                    color: SLATE_INK,
                  }),
                ],
              }),
            ],
          })
      ),
    }),
    ...rows.map(
      (r, rowIndex) =>
        new TableRow({
          cantSplit: true,
          children: r.map(
            (cell) =>
              new TableCell({
                shading: {
                  type: ShadingType.CLEAR,
                  fill: rowIndex % 2 === 1 ? 'F8FAFC' : 'FFFFFF',
                },
                margins: { top: 75, bottom: 75, left: 100, right: 100 },
                borders: {
                  top: noBorder,
                  bottom: rowIndex === rows.length - 1 ? ruleTopBottom : ruleSubtle,
                  left: noBorder,
                  right: noBorder,
                },
                children: [
                  new Paragraph({
                    alignment: AlignmentType.LEFT,
                    spacing: { line: 260, lineRule: LineRuleType.AUTO, after: 0 },
                    children: [
                      new TextRun({
                        text: String(cell),
                        font: FONT,
                        size: SMALL_SIZE,
                      }),
                    ],
                  }),
                ],
              })
          ),
        })
    ),
  ];

  return [
    new Paragraph({
      keepNext: true,
      spacing: { line: 280, lineRule: LineRuleType.AUTO, before: 160, after: 70 },
      children: [
        new TextRun({
          text: caption,
          font: FONT,
          size: 21,
          bold: true,
          color: accentColor ?? OXBLOOD,
        }),
      ],
    }),
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: tableRows,
    }),
    new Paragraph({
      spacing: { line: 260, lineRule: LineRuleType.AUTO, before: 70, after: 160 },
      children: [
        new TextRun({
          text: sourceNote,
          font: FONT,
          size: 18,
          italics: true,
        }),
      ],
    }),
  ];
}

function buildTableBlock(table: DataTable, accentColor?: string): (Paragraph | Table)[] {
  return buildWordTable(
    table.headers,
    table.rows,
    `${table.number}: ${table.title}`,
    table.sourceNote,
    accentColor
  );
}

function buildChartSummaryBlock(chart: ChartSpec, accentColor?: string): (Paragraph | Table)[] {
  const headers = chart.secondaryLabel
    ? ['Category / Year', chart.primaryLabel, chart.secondaryLabel]
    : ['Category / Year', chart.primaryLabel];

  const rows = chart.points.map((pt) =>
    chart.secondaryLabel
      ? [pt.label, `${pt.value}${chart.unit}`, `${pt.secondaryValue ?? ''}${chart.unit}`]
      : [pt.label, `${pt.value}${chart.unit}`]
  );

  return buildWordTable(
    headers,
    rows,
    `${chart.number} (Data Summary): ${chart.title}`,
    chart.sourceNote,
    accentColor
  );
}

async function buildEmbeddedFigureBlock(
  heading: string,
  note: string,
  asset: RenderedSvgAsset,
  accentColor?: string,
  fallback?: () => (Paragraph | Table)[]
): Promise<(Paragraph | Table)[]> {
  const pngBytes = await svgToPngBytes(asset, 2);
  if (!pngBytes) {
    return fallback ? fallback() : [];
  }

  const targetWidthPx = 540;
  const targetHeightPx = Math.round((asset.height / asset.width) * targetWidthPx);

  return [
    new Paragraph({
      keepNext: true,
      alignment: AlignmentType.LEFT,
      spacing: { line: 280, lineRule: LineRuleType.AUTO, before: 180, after: 80 },
      children: [
        new TextRun({
          text: heading,
          font: FONT,
          size: 21,
          bold: true,
          color: accentColor,
        }),
      ],
    }),
    new Paragraph({
      keepNext: true,
      alignment: AlignmentType.CENTER,
      spacing: { before: 40, after: 80 },
      children: [
        new ImageRun({
          type: 'png',
          data: pngBytes,
          transformation: {
            width: targetWidthPx,
            height: targetHeightPx,
          },
        }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.LEFT,
      spacing: { line: 250, lineRule: LineRuleType.AUTO, before: 40, after: 180 },
      children: [
        new TextRun({
          text: note,
          font: FONT,
          size: 18,
          italics: true,
        }),
      ],
    }),
  ];
}

function buildSinglePageToc(
  chapters: PaperChapter[],
  citationStyle: string,
  accentColor?: string
): (Paragraph | Table)[] {
  const noBorder = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
  const subtleBottom = { style: BorderStyle.DOTTED, size: 4, color: 'CCCCCC' };

  const tocEntries: { label: string; isChapter?: boolean; isSub?: boolean }[] = [
    { label: 'Student Declaration & Acknowledgements', isChapter: true },
    { label: 'Abstract & Keywords', isChapter: true },
    { label: 'List of Acronyms and Abbreviations', isChapter: true },
  ];

  for (const ch of chapters) {
    tocEntries.push({
      label: `0${ch.number}  ${ch.title}`,
      isChapter: true,
    });
    for (const sec of ch.sections) {
      tocEntries.push({
        label: `${sec.number}  ${sec.title}`,
        isSub: true,
      });
    }
  }

  tocEntries.push({
    label: `References (${citationStyle})`,
    isChapter: true,
  });
  tocEntries.push({
    label: 'Appendices (A, B, C)',
    isChapter: true,
  });

  const rows = tocEntries.map(
    (entry) =>
      new TableRow({
        cantSplit: true,
        children: [
          new TableCell({
            width: { size: 100, type: WidthType.PERCENTAGE },
            margins: {
              top: entry.isChapter ? 55 : 22,
              bottom: 22,
              left: entry.isSub ? 280 : 0,
              right: 0,
            },
            borders: {
              top: noBorder,
              left: noBorder,
              right: noBorder,
              bottom: entry.isSub ? noBorder : subtleBottom,
            },
            children: [
              new Paragraph({
                spacing: { line: 230, lineRule: LineRuleType.AUTO, after: 0 },
                children: [
                  new TextRun({
                    text: entry.label,
                    font: FONT,
                    size: entry.isChapter ? 21 : 19,
                    bold: entry.isChapter,
                    color: entry.isChapter ? accentColor : undefined,
                  }),
                ],
              }),
            ],
          }),
        ],
      })
  );

  return [
    sectionTitle('TABLE OF CONTENTS', true, 160, accentColor),
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows,
    }),
  ];
}

function buildCompactAcronymsTable(
  acronyms: { term: string; full: string }[],
  accentColor?: string
): (Paragraph | Table)[] {
  const half = Math.ceil(acronyms.length / 2);
  const rows: (string | number)[][] = [];
  for (let i = 0; i < half; i++) {
    const left = acronyms[i];
    const right = acronyms[i + half];
    rows.push([
      left ? left.term : '',
      left ? left.full : '',
      right ? right.term : '',
      right ? right.full : '',
    ]);
  }

  return buildWordTable(
    ['Acronym', 'Full Term', 'Acronym', 'Full Term'],
    rows,
    'Abbreviations and Institutional Acronyms Used in This Manuscript',
    'Compiled by the author for standard regulatory and academic usage.',
    accentColor
  );
}

export async function downloadWordDocument(params: {
  metadata: PaperMetadata;
  acknowledgements: string[];
  abstractParagraphs: string[];
  keywords: string[];
  acronyms: { term: string; full: string }[];
  chapters: PaperChapter[];
  references: ReferenceItem[];
  appendices: AppendixItem[];
  layoutStyle?: 'standard' | 'journal';
  paperTint?: PaperTint;
}): Promise<void> {
  const {
    metadata,
    acknowledgements,
    abstractParagraphs,
    keywords,
    acronyms,
    chapters,
    references,
    appendices,
    layoutStyle = 'standard',
    paperTint = 'white',
  } = params;

  const isJournal = layoutStyle === 'journal';
  const accent = isJournal ? OXBLOOD : SLATE_INK;
  const bgHex = PAPER_TINT_HEX[paperTint];

  const oneInchMargins = {
    top: isJournal ? 1152 : 1440,
    right: isJournal ? 1152 : 1440,
    bottom: isJournal ? 1152 : 1440,
    left: isJournal ? 1152 : 1440,
  };

  const bottomRightFooter = new Footer({
    children: [
      new Paragraph({
        alignment: AlignmentType.RIGHT,
        spacing: { before: 0, after: 0 },
        children: [
          new TextRun({
            children: [PageNumber.CURRENT],
            font: FONT,
            size: 22,
            color: SLATE_INK,
          }),
        ],
      }),
    ],
  });

  const logoBytes = await loadLogoPngBytes(
    COVER_LOGO_URL,
    bgHex ? `#${bgHex}` : '#FFFFFF'
  );

  // Asymmetric Swiss-Oxford Monograph Cover Page
  const noCoverBorder = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
  const oxbloodRule = { style: BorderStyle.SINGLE, size: 14, color: OXBLOOD };
  const slateRule = { style: BorderStyle.SINGLE, size: 12, color: SLATE_INK };
  const formattedStudentId = /^(reg|roll|id)/i.test(metadata.studentId.trim())
    ? metadata.studentId
    : `Student ID: ${metadata.studentId}`;

  const mastheadCells: TableCell[] = [];
  if (logoBytes) {
    mastheadCells.push(
      new TableCell({
        width: { size: 12, type: WidthType.PERCENTAGE },
        verticalAlign: VerticalAlign.CENTER,
        margins: { top: 20, bottom: 100, left: 0, right: 120 },
        borders: { top: noCoverBorder, left: noCoverBorder, right: noCoverBorder, bottom: oxbloodRule },
        children: [
          new Paragraph({
            alignment: AlignmentType.LEFT,
            spacing: { before: 0, after: 0 },
            children: [
              new ImageRun({
                type: 'png',
                data: logoBytes,
                transformation: { width: 50, height: 73 },
              }),
            ],
          }),
        ],
      })
    );
  }

  mastheadCells.push(
    new TableCell({
      width: { size: logoBytes ? 56 : 65, type: WidthType.PERCENTAGE },
      verticalAlign: VerticalAlign.CENTER,
      margins: { top: 40, bottom: 100, left: 0, right: 120 },
      borders: { top: noCoverBorder, left: noCoverBorder, right: noCoverBorder, bottom: oxbloodRule },
      children: [
        new Paragraph({
          alignment: AlignmentType.LEFT,
          spacing: { line: 280, after: 40 },
          children: [
            new TextRun({
              text: metadata.university.toUpperCase(),
              font: FONT,
              size: 24,
              bold: true,
              color: SLATE_INK,
            }),
          ],
        }),
        new Paragraph({
          alignment: AlignmentType.LEFT,
          spacing: { line: 260, after: 0 },
          children: [
            new TextRun({
              text: metadata.department,
              font: FONT,
              size: 22,
              color: '334155',
            }),
          ],
        }),
      ],
    }),
    new TableCell({
      width: { size: logoBytes ? 32 : 35, type: WidthType.PERCENTAGE },
      verticalAlign: VerticalAlign.CENTER,
      margins: { top: 40, bottom: 100, left: 120, right: 0 },
      borders: { top: noCoverBorder, left: noCoverBorder, right: noCoverBorder, bottom: oxbloodRule },
      children: [
        new Paragraph({
          alignment: AlignmentType.RIGHT,
          spacing: { line: 280, after: 40 },
          children: [
            new TextRun({
              text: 'A TERM PAPER',
              font: FONT,
              size: 19,
              bold: true,
              color: OXBLOOD,
            }),
          ],
        }),
        new Paragraph({
          alignment: AlignmentType.RIGHT,
          spacing: { line: 260, after: 0 },
          children: [
            new TextRun({
              text: metadata.courseCode,
              font: FONT,
              size: 20,
              color: '334155',
            }),
          ],
        }),
      ],
    })
  );

  const coverChildren: (Paragraph | Table)[] = [
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        new TableRow({
          cantSplit: true,
          children: mastheadCells,
        }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.LEFT,
      spacing: { line: 280, before: 760, after: 100 },
      children: [
        new TextRun({
          text: 'A TERM PAPER ON',
          font: FONT,
          size: 21,
          bold: true,
          color: OXBLOOD,
        }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.LEFT,
      spacing: { line: 420, after: 180 },
      children: [
        new TextRun({
          text: `“${metadata.title}”`,
          font: FONT,
          size: 36,
          bold: true,
          color: SLATE_INK,
        }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.LEFT,
      spacing: { line: 340, after: 1020 },
      children: [
        new TextRun({
          text: metadata.subtitle,
          font: FONT,
          size: 23,
          italics: true,
          color: '475569',
        }),
      ],
    }),
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        new TableRow({
          cantSplit: true,
          children: [
            new TableCell({
              width: { size: 50, type: WidthType.PERCENTAGE },
              margins: { top: 160, bottom: 160, left: 0, right: 160 },
              borders: {
                top: slateRule,
                bottom: slateRule,
                left: noCoverBorder,
                right: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
              },
              children: [
                new Paragraph({
                  spacing: { line: 280, after: 80 },
                  children: [
                    new TextRun({
                      text: 'SUBMITTED TO:',
                      font: FONT,
                      size: 19,
                      bold: true,
                      color: OXBLOOD,
                    }),
                  ],
                }),
                new Paragraph({
                  spacing: { line: 320, after: 40 },
                  children: [
                    new TextRun({
                      text: metadata.instructorName,
                      font: FONT,
                      size: 24,
                      bold: true,
                      color: SLATE_INK,
                    }),
                  ],
                }),
                new Paragraph({
                  spacing: { line: 300, after: 0 },
                  children: [
                    new TextRun({
                      text: metadata.instructorTitle,
                      font: FONT,
                      size: 21,
                    }),
                    new TextRun({
                      text: metadata.department,
                      font: FONT,
                      size: 21,
                      break: 1,
                    }),
                    new TextRun({
                      text: `${metadata.collegeFull}.`,
                      font: FONT,
                      size: 21,
                      break: 1,
                    }),
                  ],
                }),
              ],
            }),
            new TableCell({
              width: { size: 50, type: WidthType.PERCENTAGE },
              margins: { top: 160, bottom: 160, left: 200, right: 0 },
              borders: {
                top: slateRule,
                bottom: slateRule,
                left: noCoverBorder,
                right: noCoverBorder,
              },
              children: [
                new Paragraph({
                  spacing: { line: 280, after: 80 },
                  children: [
                    new TextRun({
                      text: 'SUBMITTED BY:',
                      font: FONT,
                      size: 19,
                      bold: true,
                      color: OXBLOOD,
                    }),
                  ],
                }),
                new Paragraph({
                  spacing: { line: 320, after: 40 },
                  children: [
                    new TextRun({
                      text: metadata.studentName,
                      font: FONT,
                      size: 24,
                      bold: true,
                      color: SLATE_INK,
                    }),
                  ],
                }),
                new Paragraph({
                  spacing: { line: 300, after: 0 },
                  children: [
                    new TextRun({
                      text: formattedStudentId,
                      font: FONT,
                      size: 21,
                    }),
                    new TextRun({
                      text: `Class Roll: ${metadata.classRoll}`,
                      font: FONT,
                      size: 21,
                      break: 1,
                    }),
                    new TextRun({
                      text: metadata.courseCode,
                      font: FONT,
                      size: 21,
                      break: 1,
                    }),
                    new TextRun({
                      text: metadata.department,
                      font: FONT,
                      size: 21,
                      break: 1,
                    }),
                    new TextRun({
                      text: metadata.collegeFull,
                      font: FONT,
                      size: 21,
                      break: 1,
                    }),
                  ],
                }),
              ],
            }),
          ],
        }),
      ],
    }),
  ];

  // Front Matter (1-column)
  const frontChildren: (Paragraph | Table)[] = [];
  frontChildren.push(sectionTitle('STUDENT DECLARATION', false, 180, accent));
  frontChildren.push(
    bodyParagraph(
      `I hereby declare that this term paper, entitled "${metadata.title}," has been prepared solely as an academic requirement for ${metadata.courseCode}${
        metadata.courseTitle ? ` (${metadata.courseTitle})` : ''
      } under the ${metadata.department} at ${metadata.collegeFull}. Every external dataset, policy circular, institutional report, and scholarly study consulted in developing this manuscript has been explicitly attributed using ${metadata.citationStyle} referencing conventions.`,
      { line: 400, after: 100 }
    )
  );
  frontChildren.push(
    new Paragraph({
      spacing: { line: 320, before: 240, after: 360 },
      children: [
        new TextRun({ text: '______________________________', font: FONT, size: BODY_SIZE }),
        new TextRun({ text: metadata.studentName, font: FONT, size: BODY_SIZE, bold: true, break: 1 }),
        new TextRun({
          text: `${formattedStudentId}   |   Class Roll: ${metadata.classRoll}   |   Date: ${metadata.submissionDate}`,
          font: FONT,
          size: 21,
          break: 1,
        }),
      ],
    })
  );

  frontChildren.push(sectionTitle('ACKNOWLEDGEMENTS', false, 180, accent));
  for (const p of acknowledgements) {
    frontChildren.push(bodyParagraph(p, { line: 420, after: 100 }));
  }

  frontChildren.push(sectionTitle('ABSTRACT', true, 180, accent));
  for (const p of abstractParagraphs) {
    frontChildren.push(bodyParagraph(p, { line: 420, after: 100 }));
  }
  frontChildren.push(
    new Paragraph({
      border: {
        top: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
        bottom: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
      },
      spacing: { line: 340, before: 180, after: 80 },
      children: [
        new TextRun({ text: 'KEYWORDS:  ', font: FONT, size: 20, bold: true, color: OXBLOOD }),
        new TextRun({ text: keywords.join(' · '), font: FONT, size: 22, italics: true }),
      ],
    })
  );

  frontChildren.push(...buildSinglePageToc(chapters, metadata.citationStyle, SLATE_INK));

  frontChildren.push(sectionTitle('List of Acronyms and Abbreviations', true, 160, SLATE_INK));
  frontChildren.push(...buildCompactAcronymsTable(acronyms, accent));

  const sections: ISectionOptions[] = [
    {
      properties: {
        page: { margin: oneInchMargins },
      },
      children: coverChildren,
    },
    {
      properties: {
        page: {
          margin: oneInchMargins,
          pageNumbers: { start: 1 },
        },
      },
      footers: { default: bottomRightFooter },
      children: frontChildren,
    },
  ];

  if (!isJournal) {
    const mainChildren: (Paragraph | Table)[] = [];

    for (let idx = 0; idx < chapters.length; idx++) {
      const ch = chapters[idx];
      const startNewPage = true;
      mainChildren.push(
        new Paragraph({
          pageBreakBefore: startNewPage,
          keepNext: true,
          alignment: AlignmentType.LEFT,
          border: {
            bottom: { style: BorderStyle.SINGLE, size: 16, color: OXBLOOD },
          },
          spacing: {
            line: 340,
            before: 0,
            after: 220,
          },
          children: [
            new TextRun({
              text: `0${ch.number}`,
              font: FONT,
              size: 48,
              bold: true,
              color: '94A3B8',
            }),
            new TextRun({
              text: `   ${ch.title}`,
              font: FONT,
              size: 32,
              bold: true,
              color: SLATE_INK,
            }),
          ],
        })
      );

      for (const sec of ch.sections) {
        mainChildren.push(subHeading(`${sec.number} ${sec.title}`, false));
        for (const p of sec.paragraphs) {
          mainChildren.push(bodyParagraph(p));
        }
        if (sec.table) {
          mainChildren.push(...buildTableBlock(sec.table, OXBLOOD));
        }
        if (sec.diagram) {
          const asset = buildDiagramSvg(sec.diagram.kind, `#${OXBLOOD}`);
          const figBlocks = await buildEmbeddedFigureBlock(
            `${sec.diagram.number}: ${sec.diagram.title}`,
            sec.diagram.sourceNote
              ? `${sec.diagram.caption} ${sec.diagram.sourceNote}`
              : sec.diagram.caption,
            asset,
            OXBLOOD
          );
          mainChildren.push(...figBlocks);
        }
        if (sec.chart) {
          const chartAsset = buildChartSvg(sec.chart, `#${OXBLOOD}`);
          const chartBlocks = await buildEmbeddedFigureBlock(
            `${sec.chart.number}: ${sec.chart.title}`,
            sec.chart.sourceNote,
            chartAsset,
            OXBLOOD,
            () => buildChartSummaryBlock(sec.chart!, OXBLOOD)
          );
          mainChildren.push(...chartBlocks);
        }
      }
    }

    mainChildren.push(sectionTitle('REFERENCES', true, 200));
    for (const ref of references) {
      mainChildren.push(
        new Paragraph({
          alignment: AlignmentType.LEFT,
          indent: { left: 720, hanging: 720 },
          spacing: {
            line: DOUBLE_LINE,
            lineRule: LineRuleType.AUTO,
            after: 100,
          },
          children: [
            new TextRun({
              text: ref.citation,
              font: FONT,
              size: BODY_SIZE,
            }),
          ],
        })
      );
    }

    mainChildren.push(sectionTitle('APPENDICES', true, 180));
    for (const app of appendices) {
      mainChildren.push(subHeading(`${app.label}: ${app.title}`, false));
      mainChildren.push(bodyParagraph(app.intro, { indent: false, line: 420 }));
      for (const item of app.items) {
        mainChildren.push(
          new Paragraph({
            keepNext: true,
            spacing: { line: 340, before: 140, after: 40 },
            children: [
              new TextRun({
                text: item.heading,
                font: FONT,
                size: BODY_SIZE,
                bold: true,
              }),
            ],
          })
        );
        mainChildren.push(bodyParagraph(item.detail, { indent: false, line: 420, after: 80 }));
      }
    }

    sections.push({
      properties: {
        type: SectionType.NEXT_PAGE,
        page: { margin: oneInchMargins },
      },
      footers: { default: bottomRightFooter },
      children: mainChildren,
    });
  } else {
    let twoColBuffer: Paragraph[] = [];
    let isFirstJournalSection = true;

    const flushTwoColBuffer = () => {
      if (twoColBuffer.length === 0) return;
      sections.push({
        properties: {
          type: isFirstJournalSection ? SectionType.NEXT_PAGE : SectionType.CONTINUOUS,
          page: { margin: oneInchMargins },
          column: { count: 2, space: 480, equalWidth: true, separate: true },
        },
        footers: { default: bottomRightFooter },
        children: twoColBuffer,
      });
      isFirstJournalSection = false;
      twoColBuffer = [];
    };

    const pushFullWidthBlock = (items: (Paragraph | Table)[], forceNewPage = false) => {
      flushTwoColBuffer();
      sections.push({
        properties: {
          type:
            isFirstJournalSection || forceNewPage
              ? SectionType.NEXT_PAGE
              : SectionType.CONTINUOUS,
          page: { margin: oneInchMargins },
          column: { count: 1 },
        },
        footers: { default: bottomRightFooter },
        children: items,
      });
      isFirstJournalSection = false;
    };

    for (let chIdx = 0; chIdx < chapters.length; chIdx++) {
      const ch = chapters[chIdx];
      pushFullWidthBlock(
        [
          new Paragraph({
            keepNext: true,
            alignment: AlignmentType.LEFT,
            border: {
              bottom: { style: BorderStyle.SINGLE, size: 16, color: OXBLOOD },
            },
            spacing: { line: 320, before: chIdx === 0 ? 0 : 260, after: 140 },
            children: [
              new TextRun({
                text: `0${ch.number}`,
                font: FONT,
                size: 48,
                bold: true,
                color: '94A3B8',
              }),
              new TextRun({
                text: `   ${ch.title}`,
                font: FONT,
                size: 32,
                bold: true,
                color: SLATE_INK,
              }),
            ],
          }),
        ],
        chIdx === 0
      );

      for (let secIdx = 0; secIdx < ch.sections.length; secIdx++) {
        const sec = ch.sections[secIdx];
        twoColBuffer.push(subHeading(`${sec.number} ${sec.title}`, true));
        for (let pIdx = 0; pIdx < sec.paragraphs.length; pIdx++) {
          const p = sec.paragraphs[pIdx];
          if (secIdx === 0 && pIdx === 0) {
            twoColBuffer.push(
              dropCapParagraph(p, {
                size: JOURNAL_BODY_SIZE,
                line: JOURNAL_LINE,
                after: 80,
              })
            );
          } else {
            twoColBuffer.push(
              bodyParagraph(p, {
                size: JOURNAL_BODY_SIZE,
                line: JOURNAL_LINE,
                indentSize: 340,
                after: 80,
              })
            );
          }
        }
        if (sec.table) {
          pushFullWidthBlock(buildTableBlock(sec.table, OXBLOOD));
        }
        if (sec.diagram) {
          const asset = buildDiagramSvg(sec.diagram.kind, `#${OXBLOOD}`);
          const figBlocks = await buildEmbeddedFigureBlock(
            `${sec.diagram.number}: ${sec.diagram.title}`,
            sec.diagram.sourceNote
              ? `${sec.diagram.caption} ${sec.diagram.sourceNote}`
              : sec.diagram.caption,
            asset,
            OXBLOOD
          );
          if (figBlocks.length > 0) {
            pushFullWidthBlock(figBlocks);
          }
        }
        if (sec.chart) {
          const chartAsset = buildChartSvg(sec.chart, `#${OXBLOOD}`);
          const chartBlocks = await buildEmbeddedFigureBlock(
            `${sec.chart.number}: ${sec.chart.title}`,
            sec.chart.sourceNote,
            chartAsset,
            OXBLOOD,
            () => buildChartSummaryBlock(sec.chart!, OXBLOOD)
          );
          pushFullWidthBlock(chartBlocks);
        }
      }
    }

    pushFullWidthBlock([
      new Paragraph({
        keepNext: true,
        alignment: AlignmentType.LEFT,
        border: {
          bottom: { style: BorderStyle.SINGLE, size: 16, color: OXBLOOD },
        },
        spacing: { line: 320, before: 240, after: 140 },
        children: [
          new TextRun({
            text: `References (${metadata.citationStyle})`,
            font: FONT,
            size: 30,
            bold: true,
            color: SLATE_INK,
          }),
        ],
      }),
    ]);

    for (const ref of references) {
      twoColBuffer.push(
        new Paragraph({
          alignment: AlignmentType.LEFT,
          indent: { left: 360, hanging: 360 },
          spacing: {
            line: 250,
            lineRule: LineRuleType.AUTO,
            after: 60,
          },
          children: [
            new TextRun({
              text: ref.citation,
              font: FONT,
              size: 18,
            }),
          ],
        })
      );
    }

    pushFullWidthBlock([
      new Paragraph({
        keepNext: true,
        alignment: AlignmentType.LEFT,
        border: {
          bottom: { style: BorderStyle.SINGLE, size: 16, color: OXBLOOD },
        },
        spacing: { line: 320, before: 240, after: 140 },
        children: [
          new TextRun({
            text: 'Appendices',
            font: FONT,
            size: 30,
            bold: true,
            color: SLATE_INK,
          }),
        ],
      }),
    ]);

    for (const app of appendices) {
      twoColBuffer.push(subHeading(`${app.label}: ${app.title}`, true));
      twoColBuffer.push(
        bodyParagraph(app.intro, {
          indent: false,
          size: JOURNAL_BODY_SIZE,
          line: JOURNAL_LINE,
          after: 70,
        })
      );
      for (const item of app.items) {
        twoColBuffer.push(
          new Paragraph({
            keepNext: true,
            spacing: { line: 260, before: 100, after: 30 },
            children: [
              new TextRun({
                text: item.heading,
                font: FONT,
                size: JOURNAL_BODY_SIZE,
                bold: true,
              }),
            ],
          })
        );
        twoColBuffer.push(
          bodyParagraph(item.detail, {
            indent: false,
            size: JOURNAL_BODY_SIZE,
            line: JOURNAL_LINE,
            after: 60,
          })
        );
      }
    }

    flushTwoColBuffer();
  }

  const doc = new Document({
    creator: metadata.studentName,
    title: metadata.title,
    description: metadata.subtitle,
    background: bgHex ? { color: bgHex } : undefined,
    sections,
  });

  const blob = await Packer.toBlob(doc);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = isJournal
    ? 'MFS_Financial_Inclusion_Journal_2Col.docx'
    : 'MFS_Financial_Inclusion_Term_Paper.docx';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
