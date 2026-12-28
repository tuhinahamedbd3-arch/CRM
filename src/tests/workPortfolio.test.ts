import { describe, expect, it } from 'vitest';
import {
  buildPortfolioWorkPayload,
  computePeriodBounds,
  createEmptyPastedReportsStore,
  parsePastedWorkReport,
} from '../server/workPortfolioService';

describe('Work Portfolio Pasted Reports', () => {
  it('computes accurate daily, weekly, monthly, and yearly bounds', () => {
    expect(computePeriodBounds('daily', '2026-12-17')).toMatchObject({
      rangeStart: '2026-12-17',
      rangeEnd: '2026-12-17',
    });
    expect(computePeriodBounds('weekly', '2026-12-17')).toMatchObject({
      rangeStart: '2026-12-14',
      rangeEnd: '2026-12-20',
    });
    expect(computePeriodBounds('monthly', '2026-12-17')).toMatchObject({
      rangeStart: '2026-12-01',
      rangeEnd: '2026-12-31',
    });
    expect(computePeriodBounds('yearly', '2026-12-17')).toMatchObject({
      rangeStart: '2026-01-01',
      rangeEnd: '2026-12-31',
    });
  });

  it('parses user report text accurately without confusing Resubmitted or Follow-up lines', () => {
    const sample = `Tuhin
2026-Dec-15
8:40 am - 4:15 pm
-----------------------
1. Online Apply - 02
2. Offline Form - 01
3. Submitted - 03
4. Resubmitted - 01
5. Follow up applied files`;

    const parsed = parsePastedWorkReport(sample);
    expect(parsed.detectedDate).toBe('2026-12-15');
    expect(parsed.onlineApply).toBe(2);
    expect(parsed.offlineForm).toBe(1);
    expect(parsed.submitted).toBe(3);
    expect(parsed.resubmitted).toBe(1);
    expect(parsed.totalFile).toBe(7);
  });

  it('preserves raw text verbatim and sums counts across Daily and Monthly windows', () => {
    const store = createEmptyPastedReportsStore();
    store.reports.push(
      {
        id: 'r1',
        date: '2026-12-17',
        rawText: '1. Online Apply - 02\n2. Submitted - 01',
        onlineApply: 2,
        submitted: 1,
        offlineForm: 0,
        resubmitted: 0,
        totalFile: 3,
        createdAt: '2026-12-17T16:15:00.000Z',
        updatedAt: '2026-12-17T16:15:00.000Z',
      },
      {
        id: 'r2',
        date: '2026-12-15',
        rawText: '1. Online Apply - 01\n2. Offline Form - 02\n3. Resubmitted - 01',
        onlineApply: 1,
        submitted: 0,
        offlineForm: 2,
        resubmitted: 1,
        totalFile: 4,
        createdAt: '2026-12-15T16:15:00.000Z',
        updatedAt: '2026-12-15T16:15:00.000Z',
      }
    );

    const daily = buildPortfolioWorkPayload({
      period: 'daily',
      selectedDate: '2026-12-17',
      store,
    });
    expect(daily.counts).toEqual({
      onlineApply: 2,
      submitted: 1,
      offlineForm: 0,
      resubmitted: 0,
      totalFile: 3,
      reportCount: 1,
    });
    expect(daily.reports[0].rawText).toBe('1. Online Apply - 02\n2. Submitted - 01');

    const monthly = buildPortfolioWorkPayload({
      period: 'monthly',
      selectedDate: '2026-12-17',
      store,
    });
    expect(monthly.counts).toEqual({
      onlineApply: 3,
      submitted: 1,
      offlineForm: 2,
      resubmitted: 1,
      totalFile: 7,
      reportCount: 2,
    });
  });
});
