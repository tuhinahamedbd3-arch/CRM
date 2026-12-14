import React, { useEffect, useRef, useState } from 'react';
import {
  formatIsoDateFromParts,
  formatStudyDurationFromParts,
  parseIsoDateParts,
  parseStudyDurationParts,
  toAsciiDigits,
  type SplitDateParts,
} from '../utils/dateParts';

interface SplitDateBoxesProps {
  value: string;
  onChange: (nextIso: string) => void;
  ariaLabelPrefix?: string;
  compact?: boolean;
  highlightMissing?: boolean;
}

export function SplitDateBoxes({
  value,
  onChange,
  ariaLabelPrefix = 'Date',
  compact = false,
  highlightMissing = false,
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

  function handlePaste(
    e: React.ClipboardEvent<HTMLInputElement>,
    field: 'year' | 'month' | 'day'
  ) {
    const rawPasted = toAsciiDigits(e.clipboardData.getData('text')).trim();
    if (/[-/.]/.test(rawPasted) || /^\d{8}$/.test(rawPasted)) {
      const parsed = parseIsoDateParts(rawPasted);
      if (parsed.year || parsed.month || parsed.day) {
        e.preventDefault();
        commitParts(parsed, true);
        return;
      }
    }
    const digitsOnly = rawPasted.replace(/\D/g, '');
    if (field === 'year' && digitsOnly.length > 0) {
      e.preventDefault();
      commitParts({ ...draft, year: digitsOnly.slice(0, 4) }, false);
    }
  }

  const boxWidthYear = compact ? 'w-[68px] min-w-[68px]' : 'w-[84px] min-w-[84px]';
  const boxWidthSmall = compact ? 'w-[44px] min-w-[44px]' : 'w-[54px] min-w-[54px]';
  const inputBase =
    'font-mono-tabular tabular-nums rounded-xl text-center font-semibold text-[#1E293B] focus:ring-2 focus:ring-[#2563EB]/30 focus:outline-none dark:text-[#FFF0F6] dark:focus:ring-[#EFE94E]/40';
  const boxTone = (part: string) =>
    highlightMissing && !part.trim()
      ? 'border-2 border-red-400/90 bg-red-50/75 placeholder:text-red-500/70 dark:border-red-500/80 dark:bg-red-950/35'
      : 'neu-inset';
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
          autoComplete="off"
          value={draft.year}
          aria-label={`${ariaLabelPrefix} Year (YYYY)`}
          placeholder="YYYY"
          onPaste={(e) => handlePaste(e, 'year')}
          onKeyDown={(e) => {
            if (e.key === '-' || e.key === '/' || e.key === '.') {
              e.preventDefault();
              monthRef.current?.focus();
              monthRef.current?.select();
            }
          }}
          onChange={(e) => {
            const prevYear = draft.year;
            const digits = toAsciiDigits(e.target.value).replace(/\D/g, '').slice(0, 4);
            const next = { ...draft, year: digits };
            commitParts(next, false);
            if (!next.month && prevYear.length < 4 && digits.length === 4) {
              monthRef.current?.focus();
              monthRef.current?.select();
            }
          }}
          onBlur={() => commitParts(draft, true)}
          className={`${inputBase} ${boxTone(draft.year)} ${inputSize} ${boxWidthYear}`}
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
          autoComplete="off"
          value={draft.month}
          aria-label={`${ariaLabelPrefix} Month (MM)`}
          placeholder="MM"
          onPaste={(e) => handlePaste(e, 'month')}
          onKeyDown={(e) => {
            if (e.key === '-' || e.key === '/' || e.key === '.') {
              e.preventDefault();
              dayRef.current?.focus();
              dayRef.current?.select();
            } else if (e.key === 'Backspace' && !draft.month) {
              yearRef.current?.focus();
            }
          }}
          onChange={(e) => {
            const prevMonth = draft.month;
            let digits = toAsciiDigits(e.target.value).replace(/\D/g, '').slice(0, 2);
            if (digits.length === 2 && Number(digits) > 12) {
              digits = '12';
            }
            const next = { ...draft, month: digits };
            commitParts(next, false);
            if (!next.day && prevMonth.length < 2 && digits.length === 2) {
              dayRef.current?.focus();
              dayRef.current?.select();
            }
          }}
          onBlur={() => commitParts(draft, true)}
          className={`${inputBase} ${boxTone(draft.month)} ${inputSize} ${boxWidthSmall}`}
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
          autoComplete="off"
          value={draft.day}
          aria-label={`${ariaLabelPrefix} Day (DD)`}
          placeholder="DD"
          onPaste={(e) => handlePaste(e, 'day')}
          onKeyDown={(e) => {
            if (e.key === 'Backspace' && !draft.day) {
              monthRef.current?.focus();
            }
          }}
          onChange={(e) => {
            let digits = toAsciiDigits(e.target.value).replace(/\D/g, '').slice(0, 2);
            if (digits.length === 2 && Number(digits) > 31) {
              digits = '31';
            }
            const next = { ...draft, day: digits };
            commitParts(next, false);
          }}
          onBlur={() => commitParts(draft, true)}
          className={`${inputBase} ${boxTone(draft.day)} ${inputSize} ${boxWidthSmall}`}
        />
      </div>
    </div>
  );
}

interface SplitDurationBoxesProps {
  value: string;
  onChange: (nextDuration: string) => void;
  ariaLabelPrefix?: string;
  highlightMissing?: boolean;
}

export function SplitDurationBoxes({
  value,
  onChange,
  ariaLabelPrefix = 'Study Duration',
  highlightMissing = false,
}: SplitDurationBoxesProps) {
  const { start, end } = parseStudyDurationParts(value);

  return (
    <div className="flex flex-wrap items-end gap-2">
      <SplitDateBoxes
        compact
        highlightMissing={highlightMissing}
        value={start}
        ariaLabelPrefix={`${ariaLabelPrefix} Start`}
        onChange={(nextStart) => onChange(formatStudyDurationFromParts(nextStart, end))}
      />
      <span className="rounded bg-[#EFE94E] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#141414]">
        TO
      </span>
      <SplitDateBoxes
        compact
        highlightMissing={highlightMissing}
        value={end}
        ariaLabelPrefix={`${ariaLabelPrefix} End`}
        onChange={(nextEnd) => onChange(formatStudyDurationFromParts(start, nextEnd))}
      />
    </div>
  );
}
