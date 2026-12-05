import React from 'react';
import { FileDown, Check } from 'lucide-react';

interface TopNavProps {
  onOpenCoverEditor: () => void;
  onJumpTo: (id: string) => void;
  onDownloadWord: () => void;
  downloadStatus: 'idle' | 'generating' | 'done';
}

export const TopNav: React.FC<TopNavProps> = ({
  onOpenCoverEditor,
  onJumpTo,
  onDownloadWord,
  downloadStatus,
}) => {
  return (
    <header className="no-print sticky top-0 z-30 bg-white/95 backdrop-blur-sm border-b border-slate-200 border-t-[3px] border-t-[#881337]">
      <div className="max-w-[1400px] mx-auto flex items-center justify-between gap-4 lg:gap-8 px-4 md:px-6 py-3.5">
        <a
          href="#cover-page"
          onClick={(e) => {
            e.preventDefault();
            onJumpTo('cover-page');
          }}
          className="font-display text-2xl font-bold tracking-tight text-slate-950 whitespace-nowrap shrink-0"
        >
          TermPaper Studio
        </a>

        <nav className="hidden lg:flex items-center gap-7 text-xs uppercase tracking-wider font-semibold text-slate-600">
          <button
            type="button"
            onClick={onOpenCoverEditor}
            className="hover:text-[#881337] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Cover Details
          </button>
          <a
            href="#chapter-1"
            onClick={(e) => {
              e.preventDefault();
              onJumpTo('chapter-1');
            }}
            className="hover:text-[#881337] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
          >
            Manuscript
          </a>
          <a
            href="#table-1"
            onClick={(e) => {
              e.preventDefault();
              onJumpTo('table-1');
            }}
            className="hover:text-[#881337] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
          >
            Tables &amp; Figures
          </a>
          <a
            href="#references"
            onClick={(e) => {
              e.preventDefault();
              onJumpTo('references');
            }}
            className="hover:text-[#881337] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
          >
            References
          </a>
        </nav>

        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={onDownloadWord}
            disabled={downloadStatus === 'generating'}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#881337] hover:bg-[#6B0F2B] disabled:opacity-70 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {downloadStatus === 'done' ? (
              <Check className="w-3.5 h-3.5" />
            ) : (
              <FileDown className="w-3.5 h-3.5" />
            )}
            <span>
              {downloadStatus === 'generating'
                ? 'Preparing .docx...'
                : downloadStatus === 'done'
                ? 'Downloaded (.docx)'
                : 'Download Word (.docx)'}
            </span>
          </button>
        </div>
      </div>
    </header>
  );
};
