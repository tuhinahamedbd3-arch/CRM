import React, { useMemo } from 'react';
import { DiagramSpec } from '../types/paper';
import { buildDiagramSvg } from '../utils/diagramSvg';

interface AcademicDiagramProps {
  diagram: DiagramSpec;
  accentColor?: string;
}

export const AcademicDiagram: React.FC<AcademicDiagramProps> = ({
  diagram,
  accentColor = '#881337',
}) => {
  const dataUri = useMemo(() => {
    const { svg } = buildDiagramSvg(diagram.kind, accentColor);
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  }, [diagram.kind, accentColor]);

  return (
    <figure className="my-7 py-5 px-5 border-y-2 border-slate-900 bg-white print:border-slate-800 print-avoid-break">
      <figcaption className="mb-3 pb-2 border-b border-slate-200">
        <div
          className="text-sm font-bold font-editorial print:font-academic"
          style={{ color: accentColor }}
        >
          {diagram.number}: {diagram.title}
        </div>
      </figcaption>

      <div className="w-full overflow-x-auto">
        <img
          src={dataUri}
          alt={`${diagram.number}: ${diagram.title}`}
          className="w-full h-auto max-w-[760px] mx-auto block"
        />
      </div>

      <p className="mt-3 text-xs italic text-slate-500 no-indent leading-relaxed">
        {diagram.caption}
        {diagram.sourceNote ? ` ${diagram.sourceNote}` : ''}
      </p>
    </figure>
  );
};
