import React from 'react';
import { X, RotateCcw } from 'lucide-react';
import { PaperMetadata } from '../types/paper';

interface CoverEditorPanelProps {
  isOpen: boolean;
  metadata: PaperMetadata;
  onChange: (updated: PaperMetadata) => void;
  onResetMetadata: () => void;
  onClose: () => void;
}

export const CoverEditorPanel: React.FC<CoverEditorPanelProps> = ({
  isOpen,
  metadata,
  onChange,
  onResetMetadata,
  onClose,
}) => {
  if (!isOpen) return null;

  const updateField = (key: keyof PaperMetadata, value: string) => {
    onChange({ ...metadata, [key]: value });
  };

  return (
    <section
      aria-label="Cover Page Details Editor"
      className="no-print border-b border-slate-200 bg-[#F1F5F9]"
    >
      <div className="max-w-[1400px] mx-auto px-6 py-6">
        <div className="flex items-center justify-between gap-4 mb-5">
          <div>
            <h2 className="font-display text-2xl font-bold text-slate-950">
              Cover Page &amp; Submission Details
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Fill in your personal academic details below. Changes sync automatically to the Cover Page, Student Declaration, and Word/PDF exports.
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onResetMetadata}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 bg-white hover:bg-slate-50 transition-colors whitespace-nowrap cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Fields</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close cover editor"
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              <span>Done</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          <label className="block">
            <span className="block text-xs font-medium text-slate-700 mb-1">Student Full Name</span>
            <input
              type="text"
              value={metadata.studentName}
              onChange={(e) => updateField('studentName', e.target.value)}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 text-slate-900 focus:outline-none focus:border-[#881337]"
            />
          </label>

          <label className="block">
            <span className="block text-xs font-medium text-slate-700 mb-1">
              Registration No.
            </span>
            <input
              type="text"
              value={metadata.studentId}
              onChange={(e) => updateField('studentId', e.target.value)}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 text-slate-900 focus:outline-none focus:border-[#881337]"
            />
          </label>

          <label className="block">
            <span className="block text-xs font-medium text-slate-700 mb-1">
              Class Roll
            </span>
            <input
              type="text"
              value={metadata.classRoll}
              onChange={(e) => updateField('classRoll', e.target.value)}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 text-slate-900 focus:outline-none focus:border-[#881337]"
            />
          </label>

          <label className="block">
            <span className="block text-xs font-medium text-slate-700 mb-1">College / Institution (Header)</span>
            <input
              type="text"
              value={metadata.university}
              onChange={(e) => updateField('university', e.target.value)}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 text-slate-900 focus:outline-none focus:border-[#881337]"
            />
          </label>

          <label className="block">
            <span className="block text-xs font-medium text-slate-700 mb-1">Department</span>
            <input
              type="text"
              value={metadata.department}
              onChange={(e) => updateField('department', e.target.value)}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 text-slate-900 focus:outline-none focus:border-[#881337]"
            />
          </label>

          <label className="block">
            <span className="block text-xs font-medium text-slate-700 mb-1">
              Class &amp; Session
            </span>
            <input
              type="text"
              value={metadata.courseCode}
              onChange={(e) => updateField('courseCode', e.target.value)}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 text-slate-900 focus:outline-none focus:border-[#881337]"
            />
          </label>

          <label className="block">
            <span className="block text-xs font-medium text-slate-700 mb-1">Supervisor Name</span>
            <input
              type="text"
              value={metadata.instructorName}
              onChange={(e) => updateField('instructorName', e.target.value)}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 text-slate-900 focus:outline-none focus:border-[#881337]"
            />
          </label>

          <label className="block">
            <span className="block text-xs font-medium text-slate-700 mb-1">Supervisor Designation</span>
            <input
              type="text"
              value={metadata.instructorTitle}
              onChange={(e) => updateField('instructorTitle', e.target.value)}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 text-slate-900 focus:outline-none focus:border-[#881337]"
            />
          </label>

          <label className="block md:col-span-2 lg:col-span-4">
            <span className="block text-xs font-medium text-slate-700 mb-1">Paper Title</span>
            <input
              type="text"
              value={metadata.title}
              onChange={(e) => updateField('title', e.target.value)}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 text-slate-900 focus:outline-none focus:border-[#881337]"
            />
          </label>
        </div>
      </div>
    </section>
  );
};
