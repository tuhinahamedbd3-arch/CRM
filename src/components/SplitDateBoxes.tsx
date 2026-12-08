import React, { useEffect, useRef, useState } from 'react';
import {
  formatIsoDateFromParts,
  formatStudyDurationFromParts,
  parseIsoDateParts,
  parseStudyDurationParts,
  type SplitDateParts,
} from '../utils/dateParts';

interface SplitDateBoxesProps {
  value: string;
  onChange: (nextIso: string) => void;
  ariaLabelPrefix?: string;
  compact?: boolean;
}

export function SplitDateBoxes({
  value,
  onChange,
  ariaLabelPrefix = 'Date',
  compact = false,
}: SplitDateBoxesProps) {
  const [draft, setDraft] = useState<SplitDateParts>(() => parseIsoDateParts(value));
  const lastEmittedRef = useRef<string>(value || '');
  const yearRef = useRef<HTMLInputElement>(null);
  const monthRef = useRef<HTMLInputElement>(null);
  const dayRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const incoming = value || '';
    if (incoming !== lastEmittedRef.current) {
      lastEmittedRef.current = incoming;
      setDraft(parseIsoDateParts(incoming));
    }
  }, [value]);

  function commitParts(next: SplitDateParts, padNow: boolean) {
    const canonical = formatIsoDateFromParts(next.year, next.month, next.day, true);
    const nextDraft = padNow
      ? {
          year: next.year,
          month: next.month ? next.month.padStart(2, '0') : '',
          day: next.day ? next.day.padStart(2, '0') : '',
        }
      : next;
    setDraft(nextDraft);
    lastEmittedRef.current = canonical;
    onChange(canonical);
  }

  function handlePaste(e: React.ClipboardEvent<HTMLInputElement>) {
    const pasted = e.clipboardData.getData('text').trim();
    if (/[-/.]/.test(pasted) || /^\d{8}$/.test(pasted)) {
      const parsed = parseIsoDateParts(pasted);
      if (parsed.year || parsed.month || parsed.day) {
        e.preventDefault();
        commitParts(parsed, true);
      }
    }
  }

  const boxWidthYear = compact ? 'w-[54px]' : 'w-[68px]';
  const boxWidthSmall = compact ? 'w-[40px]' : 'w-[50px]';
  const inputBase =
    'font-mono-tabular rounded-lg border border-[#141414]/25 bg-white text-center font-semibold text-[#141414] transition focus:border-[#141414] focus:bg-[#FEF9D7] focus:outline-none dark:border-[#FF8EB4]/30 dark:bg-[#190C14] dark:text-[#FFF0F6] dark:focus:border-[#EFE94E] dark:focus:bg-[#2A1421]';
  const inputSize = compact ? 'px-1.5 py-1 text-xs' : 'px-2 py-1.5 text-sm';
  const subLabelCls = compact
    ? 'block text-center text-[9px] font-semibold tracking-wide text-[#5C3A4A] dark:text-[#E3AFC6]'
    : 'block text-center text-[10px] font-semibold tracking-wide text-[#5C3A4A] dark:text-[#E3AFC6]';

  return (
    <div className={`inline-flex items-end ${compact ? 'gap-1' : 'gap-1.5'}`}>
      <div>
        <span className={subLabelCls}>年 / YYYY</span>
        <input
          ref={yearRef}
          type="text"
          inputMode="numeric"
          maxLength={4}
          value={draft.year}
          aria-label={`${ariaLabelPrefix} Year (YYYY)`}
          placeholder="YYYY"
          onPaste={handlePaste}
          onChange={(e) => {
            const digits = e.target.value.replace(/\D/g, '').slice(0, 4);
            const next = { ...draft, year: digits };
            commitParts(next, false);
            if (digits.length === 4) {
              monthRef.current?.focus();
              monthRef.current?.select();
            }
          }}
          onBlur={() => commitParts(draft, true)}
          className={`${inputBase} ${inputSize} ${boxWidthYear}`}
        />
      </div>

      <span className="pb-1.5 font-mono-tabular text-xs font-bold text-[#5C3A4A] dark:text-[#E3AFC6]">
        -
      </span>

      <div>
        <span className={subLabelCls}>月 / MM</span>
        <input
          ref={monthRef}
          type="text"
          inputMode="numeric"
          maxLength={2}
          value={draft.month}
          aria-label={`${ariaLabelPrefix} Month (MM)`}
          placeholder="MM"
          onPaste={handlePaste}
          onChange={(e) => {
            let digits = e.target.value.replace(/\D/g, '').slice(0, 2);
            if (digits.length === 2 && Number(digits) > 12) {
              digits = '12';
            }
            const next = { ...draft, month: digits };
            commitParts(next, false);
            if (digits.length === 2) {
              dayRef.current?.focus();
              dayRef.current?.select();
            }
          }}
          onBlur={() => commitParts(draft, true)}
          className={`${inputBase} ${inputSize} ${boxWidthSmall}`}
        />
      </div>

      <span className="pb-1.5 font-mono-tabular text-xs font-bold text-[#5C3A4A] dark:text-[#E3AFC6]">
        -
      </span>

      <div>
        <span className={subLabelCls}>日 / DD</span>
        <input
          ref={dayRef}
          type="text"
          inputMode="numeric"
          maxLength={2}
          value={draft.day}
          aria-label={`${ariaLabelPrefix} Day (DD)`}
          placeholder="DD"
          onPaste={handlePaste}
          onChange={(e) => {
            let digits = e.target.value.replace(/\D/g, '').slice(0, 2);
            if (digits.length === 2 && Number(digits) > 31) {
              digits = '31';
            }
            const next = { ...draft, day: digits };
            commitParts(next, false);
          }}
          onBlur={() => commitParts(draft, true)}
          className={`${inputBase} ${inputSize} ${boxWidthSmall}`}
        />
      </div>
    </div>
  );
}

interface SplitDurationBoxesProps {
  value: string;
  onChange: (nextDuration: string) => void;
  ariaLabelPrefix?: string;
}

export function SplitDurationBoxes({
  value,
  onChange,
  ariaLabelPrefix = 'Study Duration',
}: SplitDurationBoxesProps) {
  const { start, end } = parseStudyDurationParts(value);

  return (
    <div className="flex flex-wrap items-end gap-2">
      <SplitDateBoxes
        compact
        value={start}
        ariaLabelPrefix={`${ariaLabelPrefix} Start`}
        onChange={(nextStart) => onChange(formatStudyDurationFromParts(nextStart, end))}
      />
      <span className="rounded bg-[#EFE94E] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#141414]">
        TO
      </span>
      <SplitDateBoxes
        compact
        value={end}
        ariaLabelPrefix={`${ariaLabelPrefix} End`}
        onChange={(nextEnd) => onChange(formatStudyDurationFromParts(start, nextEnd))}
      />
    </div>
  );
}
