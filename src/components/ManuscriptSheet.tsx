import React from 'react';
import {
  AppendixItem,
  PaperChapter,
  PaperMetadata,
  ReferenceItem,
} from '../types/paper';
import { COVER_LOGO_URL } from '../data/paperMeta';
import { PaperTint } from '../utils/exportDoc';
import { AcademicChart } from './AcademicChart';
import { AcademicDiagram } from './AcademicDiagram';

interface ManuscriptSheetProps {
  metadata: PaperMetadata;
  acknowledgements: string[];
  abstractParagraphs: string[];
  keywords: string[];
  acronyms: { term: string; full: string }[];
  chapters: PaperChapter[];
  references: ReferenceItem[];
  appendices: AppendixItem[];
  layoutStyle: 'standard' | 'journal';
  paperTint: PaperTint;
  isEditMode: boolean;
  onUpdateParagraph: (chapterId: string, sectionId: string, idx: number, value: string) => void;
  onJumpTo: (id: string) => void;
}

const SHEET_TINT_CLASSES: Record<PaperTint, string> = {
  white: 'bg-white',
  pearl: 'bg-[#F5F8FC]',
  linen: 'bg-[#FCFBF7]',
};

export const ManuscriptSheet: React.FC<ManuscriptSheetProps> = ({
  metadata,
  acknowledgements,
  abstractParagraphs,
  keywords,
  acronyms,
  chapters,
  references,
  appendices,
  layoutStyle,
  paperTint,
  isEditMode,
  onUpdateParagraph,
  onJumpTo,
}) => {
  const [logoFailed, setLogoFailed] = React.useState(false);
  const isJournal = layoutStyle === 'journal';
  const proseClass = isJournal
    ? 'journal-prose text-slate-900'
    : 'font-academic academic-sheet-prose text-slate-900';

  const sheetBg = SHEET_TINT_CLASSES[paperTint];
  const folioClass = `print-sheet ${sheetBg} border border-slate-200/90 shadow-[0_14px_38px_rgba(15,23,42,0.08)] px-8 py-12 md:px-14 md:py-14 max-w-[880px] w-full mx-auto`;
  const diagramAccent = '#881337';
  const formattedId = /^(reg|roll|id)/i.test(metadata.studentId.trim())
    ? metadata.studentId
    : `Student ID: ${metadata.studentId}`;

  return (
    <div className="space-y-9 print:space-y-0">
      {/* FOLIO 1: ASYMMETRIC OXFORD MONOGRAPH COVER PAGE */}
      <section
        id="cover-page"
        className={`${folioClass} min-h-[840px] flex flex-col justify-between print:min-h-[8.8in]`}
      >
        {/* Top Institutional Masthead */}
        <div>
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b-2 border-[#881337]">
            <div className="flex items-center gap-4">
              {!logoFailed ? (
                <img
                  src={COVER_LOGO_URL}
                  alt="National University Emblem"
                  referrerPolicy="no-referrer"
                  onError={() => setLogoFailed(true)}
                  className="h-16 md:h-[74px] w-auto shrink-0 object-contain"
                />
              ) : (
                <div
                  aria-hidden="true"
                  className="h-16 w-12 shrink-0 border border-slate-300 bg-slate-50 flex items-center justify-center text-[10px] font-bold tracking-wider text-[#881337]"
                >
                  NU
                </div>
              )}
              <div>
                <p className="no-indent text-sm md:text-base uppercase tracking-[0.16em] font-bold text-slate-950 font-editorial print:font-academic">
                  {metadata.university}
                </p>
                <p className="no-indent text-xs md:text-sm font-medium text-slate-700 mt-1 font-editorial print:font-academic">
                  {metadata.department}
                </p>
              </div>
            </div>
            <div className="sm:text-right shrink-0">
              <p className="no-indent text-[11px] uppercase tracking-[0.2em] font-semibold text-[#881337] font-editorial print:font-academic">
                A Term Paper
              </p>
              <p className="no-indent text-xs text-slate-700 mt-0.5 font-mono-tabular">
                {metadata.courseCode}
              </p>
            </div>
          </div>
          <div className="h-px bg-slate-300 mt-1" />
        </div>

        {/* Centerpiece Display Headline */}
        <div className="my-10 py-8 border-b border-slate-200">
          <p className="no-indent text-xs uppercase tracking-[0.22em] font-semibold text-[#881337] mb-3 font-editorial print:font-academic">
            A Term Paper On
          </p>
          <h1
            className="font-display print:font-academic text-3xl sm:text-4xl md:text-[40px] font-bold text-slate-950 leading-[1.14] max-w-3xl"
            style={{ textWrap: 'balance' }}
          >
            &ldquo;{metadata.title}&rdquo;
          </h1>
          <p className="no-indent mt-5 text-base md:text-lg italic text-slate-600 max-w-2xl leading-relaxed font-display print:font-academic">
            {metadata.subtitle}
          </p>
        </div>

        {/* Bottom 2-Column Submission Dossier (Exact Submitted To & Submitted By) */}
        <div className="border-t-2 border-b-2 border-slate-900 py-6 grid grid-cols-1 sm:grid-cols-2 gap-8 text-sm text-slate-800 font-editorial print:font-academic">
          <div>
            <p className="no-indent text-[11px] uppercase tracking-[0.18em] text-[#881337] font-semibold mb-2">
              Submitted To:
            </p>
            <p className="no-indent font-bold text-base text-slate-950">
              {metadata.instructorName}
            </p>
            <p className="no-indent text-slate-800 mt-1">{metadata.instructorTitle}</p>
            <p className="no-indent text-slate-700 mt-0.5">{metadata.department}</p>
            <p className="no-indent text-slate-700 mt-0.5">{metadata.collegeFull}.</p>
          </div>

          <div className="sm:border-l sm:border-slate-200 sm:pl-8">
            <p className="no-indent text-[11px] uppercase tracking-[0.18em] text-[#881337] font-semibold mb-2">
              Submitted By:
            </p>
            <p className="no-indent font-bold text-base text-slate-950">{metadata.studentName}</p>
            <p className="no-indent text-slate-800 mt-1 font-mono-tabular text-xs">
              {metadata.studentId}
            </p>
            <p className="no-indent text-slate-800 mt-0.5 font-mono-tabular text-xs">
              Class Roll: {metadata.classRoll}
            </p>
            <p className="no-indent text-slate-800 mt-0.5">{metadata.courseCode}</p>
            <p className="no-indent text-slate-700 mt-0.5">{metadata.department}</p>
            <p className="no-indent text-slate-700 mt-0.5">{metadata.collegeFull}</p>
          </div>
        </div>
      </section>

      {/* FOLIO 2: STUDENT DECLARATION & ACKNOWLEDGEMENTS */}
      <section id="declaration" className={`${folioClass} print-page-break flex flex-col justify-between`}>
        <div>
          <div className="border-b-2 border-[#881337] pb-2 mb-6">
            <h2 className="font-display print:font-academic text-2xl font-bold text-slate-950 tracking-tight">
              Student Declaration
            </h2>
          </div>

          <div className={proseClass}>
            <p>
              I hereby declare that this term paper, entitled &ldquo;{metadata.title},&rdquo; has
              been prepared solely as an academic requirement for {metadata.courseCode}
              {metadata.courseTitle ? ` (${metadata.courseTitle})` : ''} under the{' '}
              {metadata.department} at {metadata.collegeFull}. Every external dataset, policy
              circular, institutional report, and scholarly study consulted in developing this
              manuscript has been explicitly attributed using {metadata.citationStyle} referencing
              conventions.
            </p>
          </div>

          <div className="mt-8 mb-10 text-sm text-slate-800 font-editorial print:font-academic">
            <div className="w-80 border-t border-slate-400 pt-2">
              <p className="no-indent font-bold text-slate-950">{metadata.studentName}</p>
              <p className="no-indent text-slate-600 text-xs mt-0.5">
                {formattedId} · Class Roll: {metadata.classRoll} · {metadata.submissionDate}
              </p>
            </div>
          </div>

          <div id="acknowledgements" className="pt-8 border-t border-slate-200 print:border-none">
            <div className="border-b-2 border-[#881337] pb-2 mb-6">
              <h2 className="font-display print:font-academic text-2xl font-bold text-slate-950 tracking-tight">
                Acknowledgements
              </h2>
            </div>
            <div className={proseClass}>
              {acknowledgements.map((para, i) => (
                <p key={i}>{para}</p>
              ))}
            </div>
          </div>
        </div>

        <div className="no-print mt-10 pt-3 border-t border-slate-200 text-right font-mono-tabular text-xs text-slate-500">
          1
        </div>
      </section>

      {/* FOLIO 3: ABSTRACT */}
      <section id="abstract" className={`${folioClass} print-page-break flex flex-col justify-between`}>
        <div>
          <div className="border-b-2 border-[#881337] pb-2 mb-6">
            <h2 className="font-display print:font-academic text-2xl font-bold text-slate-950 tracking-tight">
              Abstract
            </h2>
          </div>

          <div className={proseClass}>
            {abstractParagraphs.map((para, i) => (
              <p key={i}>{para}</p>
            ))}
          </div>

          <div className="mt-8 pt-4 border-t border-b border-slate-200 py-3">
            <p className="no-indent text-xs font-editorial print:font-academic text-slate-700 leading-relaxed">
              <span className="font-bold uppercase tracking-wider text-[#881337] mr-2">
                Keywords:
              </span>
              <span className="italic">{keywords.join(' · ')}</span>
            </p>
          </div>
        </div>

        <div className="no-print mt-10 pt-3 border-t border-slate-200 text-right font-mono-tabular text-xs text-slate-500">
          2
        </div>
      </section>

      {/* FOLIO 4: SINGLE-PAGE TABLE OF CONTENTS */}
      <section id="toc" className={`${folioClass} print-page-break flex flex-col justify-between`}>
        <div>
          <div className="border-b-2 border-[#881337] pb-2 mb-5">
            <h2 className="font-display print:font-academic text-2xl font-bold text-slate-950 tracking-tight">
              Table of Contents
            </h2>
          </div>

          <div className="space-y-1 text-xs md:text-[13px] leading-snug font-editorial print:font-academic text-slate-800">
            <div className="border-b border-dotted border-slate-300 pb-0.5 font-medium">
              <span>Student Declaration &amp; Acknowledgements</span>
            </div>
            <div className="border-b border-dotted border-slate-300 pb-0.5 font-medium">
              <span>Abstract &amp; Keywords</span>
            </div>
            <div className="border-b border-dotted border-slate-300 pb-0.5 font-medium">
              <span>List of Acronyms and Abbreviations</span>
            </div>

            {chapters.map((ch) => (
              <div key={ch.id} className="pt-1.5">
                <button
                  type="button"
                  onClick={() => onJumpTo(ch.id)}
                  className="w-full font-semibold text-left cursor-pointer border-b border-slate-200 pb-0.5 text-slate-950 hover:text-[#881337] transition-colors"
                >
                  <span className="text-[#881337] font-mono-tabular mr-2">0{ch.number}</span>
                  {ch.title}
                </button>
                <div className="pl-6 mt-0.5 space-y-0.5">
                  {ch.sections.map((sec) => (
                    <button
                      key={sec.id}
                      type="button"
                      onClick={() => onJumpTo(sec.id)}
                      className="block w-full text-slate-600 hover:text-slate-950 text-left cursor-pointer text-[12px]"
                    >
                      {sec.number} {sec.title}
                    </button>
                  ))}
                </div>
              </div>
            ))}

            <div className="pt-1.5 space-y-1">
              <button
                type="button"
                onClick={() => onJumpTo('references')}
                className="w-full font-semibold border-b border-slate-200 pb-0.5 text-left cursor-pointer text-slate-950 hover:text-[#881337]"
              >
                References ({metadata.citationStyle})
              </button>
              <button
                type="button"
                onClick={() => onJumpTo('appendices')}
                className="w-full font-semibold border-b border-slate-200 pb-0.5 text-left cursor-pointer text-slate-950 hover:text-[#881337]"
              >
                Appendices (A, B, C)
              </button>
            </div>
          </div>
        </div>

        <div className="no-print mt-10 pt-3 border-t border-slate-200 text-right font-mono-tabular text-xs text-slate-500">
          3
        </div>
      </section>

      {/* FOLIO 5: ACRONYMS */}
      <section id="acronyms" className={`${folioClass} print-page-break flex flex-col justify-between`}>
        <div>
          <div className="border-b-2 border-[#881337] pb-2 mb-6">
            <h2 className="font-display print:font-academic text-2xl font-bold text-slate-950 tracking-tight">
              List of Acronyms and Abbreviations
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-10 gap-y-1.5 text-xs md:text-sm font-editorial print:font-academic">
            {acronyms.map((item) => (
              <div
                key={item.term}
                className="flex items-baseline gap-3 border-b border-slate-200/80 py-1.5"
              >
                <span className="font-mono-tabular font-semibold text-[#881337] w-16 shrink-0">
                  {item.term}
                </span>
                <span className="text-slate-700">{item.full}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="no-print mt-10 pt-3 border-t border-slate-200 text-right font-mono-tabular text-xs text-slate-500">
          4
        </div>
      </section>

      {/* FOLIOS 6+: CHAPTERS 1-6 */}
      {chapters.map((chapter, chIndex) => (
        <section
          key={chapter.id}
          id={chapter.id}
          className={`${folioClass} ${chIndex === 0 ? 'print-page-break' : ''}`}
        >
          {/* Oxford Monograph Chapter Header */}
          <div className="mb-7 pb-4 border-b-2 border-[#881337] flex items-baseline gap-4">
            <span className="font-display text-4xl md:text-5xl font-bold text-slate-300 print:text-slate-600 leading-none select-none">
              0{chapter.number}
            </span>
            <h2
              className="font-display print:font-academic text-2xl md:text-3xl font-bold text-slate-950 leading-tight"
              style={{ textWrap: 'balance' }}
            >
              {chapter.title}
            </h2>
          </div>

          <div className={isJournal && !isEditMode ? 'journal-two-col' : 'space-y-8'}>
            {chapter.sections.map((section, secIndex) => (
              <div key={section.id} id={section.id} className={isJournal ? 'mb-5' : ''}>
                <h3
                  className={
                    isJournal
                      ? 'font-editorial text-[10.5pt] font-bold text-[#881337] tracking-tight mb-2 pb-1 border-b border-slate-200'
                      : 'font-display print:font-academic text-xl font-bold text-[#881337] pb-1.5 mb-4 border-b border-slate-200'
                  }
                >
                  {section.number} {section.title}
                </h3>

                <div className={proseClass}>
                  {section.paragraphs.map((paragraph, pIdx) =>
                    isEditMode ? (
                      <div key={pIdx} className="mb-4 no-print-edit">
                        <textarea
                          value={paragraph}
                          onChange={(e) =>
                            onUpdateParagraph(chapter.id, section.id, pIdx, e.target.value)
                          }
                          rows={Math.max(4, Math.ceil(paragraph.length / 82))}
                          className="w-full p-3 text-sm leading-relaxed border border-slate-300 bg-white text-slate-900 focus:outline-none focus:border-[#881337] font-editorial"
                        />
                      </div>
                    ) : (
                      <p
                        key={pIdx}
                        className={
                          isJournal && secIndex === 0 && pIdx === 0 ? 'monograph-dropcap' : undefined
                        }
                      >
                        {paragraph}
                      </p>
                    )
                  )}
                </div>

                {section.table && (
                  <div
                    id={section.table.id}
                    className={`${
                      isJournal ? 'journal-span-all my-7' : 'my-8'
                    } py-5 px-5 border-y-2 border-slate-900 bg-white print:bg-white print:border-slate-800 print-avoid-break`}
                  >
                    <p className="no-indent text-sm font-bold mb-3 font-editorial print:font-academic text-[#881337]">
                      {section.table.number}: {section.table.title}
                    </p>
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-xs md:text-sm font-editorial print:font-academic">
                        <thead>
                          <tr className="border-y border-slate-900 bg-slate-50 print:bg-slate-100">
                            {section.table.headers.map((head, hIdx) => (
                              <th
                                key={hIdx}
                                className="px-3 py-2.5 text-left font-semibold text-slate-950"
                              >
                                {head}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                          {section.table.rows.map((row, rIdx) => (
                            <tr
                              key={rIdx}
                              className={rIdx % 2 === 1 ? 'bg-slate-50/60 print:bg-white' : 'bg-white'}
                            >
                              {row.map((cell, cIdx) => (
                                <td
                                  key={cIdx}
                                  className={`px-3 py-2 text-slate-800 ${
                                    cIdx > 0 ? 'font-mono-tabular' : 'font-semibold text-slate-950'
                                  }`}
                                >
                                  {cell}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <p className="no-indent mt-3 text-xs italic text-slate-500 leading-relaxed">
                      {section.table.sourceNote}
                    </p>
                  </div>
                )}

                {section.diagram && (
                  <div id={section.diagram.id} className={isJournal ? 'journal-span-all' : ''}>
                    <AcademicDiagram diagram={section.diagram} accentColor={diagramAccent} />
                  </div>
                )}

                {section.chart && (
                  <div id={section.chart.id} className={isJournal ? 'journal-span-all' : ''}>
                    <AcademicChart chart={section.chart} accentColor={diagramAccent} />
                  </div>
                )}
              </div>
            ))}
          </div>

          <div className="no-print mt-10 pt-3 border-t border-slate-200 text-right font-mono-tabular text-xs text-slate-500">
            {5 + chIndex}
          </div>
        </section>
      ))}

      {/* FOLIO: REFERENCES */}
      <section id="references" className={`${folioClass} print-page-break`}>
        <div className="mb-6 pb-3 border-b-2 border-[#881337]">
          <h2 className="font-display print:font-academic text-2xl md:text-3xl font-bold text-slate-950">
            References ({metadata.citationStyle})
          </h2>
        </div>

        <div
          className={`${isJournal ? 'journal-two-col' : ''} space-y-3 font-editorial print:font-academic text-slate-900 ${
            isJournal ? 'text-[9.5pt] leading-[1.45]' : 'text-sm md:text-[11.5pt] leading-[1.85]'
          }`}
        >
          {references.map((ref) => (
            <p
              key={ref.id}
              className="pl-6 -indent-6 break-words text-left"
              style={{ textIndent: '-1.5rem', paddingLeft: '1.5rem' }}
            >
              {ref.citation}
            </p>
          ))}
        </div>

        <div className="no-print mt-10 pt-3 border-t border-slate-200 text-right font-mono-tabular text-xs text-slate-500">
          {5 + chapters.length}
        </div>
      </section>

      {/* FOLIO: APPENDICES */}
      <section id="appendices" className={`${folioClass} print-page-break`}>
        <div className="mb-6 pb-3 border-b-2 border-[#881337]">
          <h2 className="font-display print:font-academic text-2xl md:text-3xl font-bold text-slate-950">
            Appendices
          </h2>
        </div>

        <div className={isJournal ? 'journal-two-col space-y-5' : 'space-y-10'}>
          {appendices.map((app) => (
            <div key={app.id} className="print-avoid-break">
              <h3
                className={
                  isJournal
                    ? 'font-editorial text-[10.5pt] font-bold text-[#881337] mb-1.5'
                    : 'font-display print:font-academic text-xl font-bold text-[#881337] mb-2'
                }
              >
                {app.label}: {app.title}
              </h3>
              <p
                className={`no-indent text-slate-700 leading-relaxed mb-3 font-editorial print:font-academic ${
                  isJournal ? 'text-[10pt]' : 'text-sm mb-4'
                }`}
              >
                {app.intro}
              </p>
              <div className="divide-y divide-slate-200 border-y border-slate-200 bg-slate-50/40 print:bg-white">
                {app.items.map((item, idx) => (
                  <div key={idx} className="py-3 px-3.5">
                    <h4 className="text-xs md:text-sm font-semibold text-slate-950 mb-1 font-editorial print:font-academic">
                      {item.heading}
                    </h4>
                    <p className="no-indent text-xs md:text-sm text-slate-700 leading-relaxed font-editorial print:font-academic">
                      {item.detail}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>

        <div className="no-print mt-10 pt-3 border-t border-slate-200 text-right font-mono-tabular text-xs text-slate-500">
          {6 + chapters.length}
        </div>
      </section>
    </div>
  );
};
