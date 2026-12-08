import { emiFor, summarize, type FinanceEntry } from './finance';

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
let n = 0;
const e = (type: FinanceEntry['type'], date: string, amount: number): FinanceEntry => ({ id: `e${++n}`, type, date: d(date), amount });
const round2 = (x: number) => Math.round(x * 100) / 100;

describe('investor at % per month', () => {
  const terms = { kind: 'INVESTOR' as const, monthlyRate: 2 };

  it('charges 2% a month on the principal left', () => {
    const s = summarize(terms, [e('INVESTMENT', '2026-01-01', 100000)], d('2026-01-31'));
    expect(s.interestDue).toBe(2000); // 30 days = 1 month
    expect(s.principalLeft).toBe(100000);
    expect(s.monthlyPayment).toBe(2000);
    expect(s.dueNow).toEqual({ interest: 2000, principal: 0, total: 2000 });
    expect(s.canSettle).toBe(false);
  });

  it('unpaid interest keeps adding up, and goes down after part of the principal is repaid', () => {
    const s = summarize(terms, [e('INVESTMENT', '2026-01-01', 100000), e('PRINCIPAL', '2026-03-02', 50000)], d('2026-04-01'));
    // 2 months on 1,00,000 not paid (4,000) + 1 month on 50,000 (1,000)
    expect(s.interestDue).toBe(5000);
    expect(s.interestLeft).toBe(5000);
    expect(s.principalLeft).toBe(50000);
  });

  it('counts old payouts as interest paid, and can be settled once the principal is back', () => {
    const s = summarize(terms, [e('INVESTMENT', '2026-01-01', 10000), e('PAYOUT', '2026-01-15', 300), e('PRINCIPAL', '2026-01-31', 10000)], d('2026-06-01'));
    expect(s.interestPaid).toBe(300);
    expect(s.interestDue).toBe(200); // nothing builds up after the principal is repaid
    expect(s.canSettle).toBe(true);
  });

  it('stops interest on the settled date', () => {
    const s = summarize({ ...terms, settledAt: d('2026-01-16') }, [e('INVESTMENT', '2026-01-01', 30000)], d('2026-12-01'));
    expect(s.interestDue).toBe(300); // 15 days
  });
});

describe('bank finance: EMI with % per month', () => {
  // 1,00,000 at 1% per month for 12 months = EMI 8,884.88. EMI dates: 5th of each month from Feb.
  const terms = { kind: 'BANK' as const, monthlyRate: 1, tenureMonths: 12, emiAmount: 8884.88, emiStartDate: d('2026-02-05') };
  const loan = () => e('INVESTMENT', '2026-01-05', 100000);

  it('works out the standard EMI from a monthly rate', () => {
    expect(emiFor(100000, 1, 12)).toBe(8884.88);
    expect(emiFor(12000, 0, 12)).toBe(1000);
  });

  it('nothing is due before the first EMI date', () => {
    const s = summarize(terms, [loan()], d('2026-02-04'));
    expect(s.dueNow.total).toBe(0);
    expect(s.emi?.nextDate).toBe('2026-02-05');
  });

  it('splits an EMI paid on time into interest and principal', () => {
    const emi1 = e('EMI', '2026-02-05', 8884.88);
    const s = summarize(terms, [loan(), emi1], d('2026-02-10'));
    expect(s.splits[emi1.id]).toEqual({ interest: 1000, principal: 7884.88 });
    expect(s.principalLeft).toBe(92115.12);
    expect(s.dueNow.total).toBe(0);
    expect(s.emi).toMatchObject({ paid: 1, nextDate: '2026-03-05', overdue: 0, left: 11 });
  });

  it('carries a missed EMI (interest and principal) into the next month', () => {
    const s = summarize(terms, [loan()], d('2026-03-06'));
    // Feb: 1,000 interest + 7,884.88 principal unpaid. Mar: interest still on the full 1,00,000 (nothing repaid).
    expect(s.dueNow.interest).toBe(2000);
    expect(s.dueNow.principal).toBe(round2(7884.88 + (8884.88 - 1000)));
    expect(s.dueNow.total).toBe(round2(2 * 8884.88));
    expect(s.emi?.overdue).toBe(2);
    expect(s.principalLeft).toBe(100000);
  });

  it('a late payment clears the oldest dues first: interest, then principal', () => {
    const pay = e('EMI', '2026-03-06', 10000);
    const s = summarize(terms, [loan(), pay], d('2026-03-06'));
    expect(s.splits[pay.id]).toEqual({ interest: 2000, principal: 8000 });
    expect(s.dueNow.interest).toBe(0);
    expect(s.dueNow.principal).toBe(round2(2 * 8884.88 - 10000));
    expect(s.principalLeft).toBe(92000);
  });

  it('paying both months later clears everything', () => {
    const s = summarize(terms, [loan(), e('EMI', '2026-03-10', 2 * 8884.88)], d('2026-03-10'));
    expect(s.dueNow.total).toBe(0);
    expect(s.emi?.overdue).toBe(0);
  });

  it('keeps an EMI paid early as an advance until its date', () => {
    const early = e('EMI', '2026-02-01', 8884.88);
    const before = summarize(terms, [loan(), early], d('2026-02-02'));
    expect(before.advance).toBe(8884.88);
    expect(before.principalLeft).toBe(100000);
    const after = summarize(terms, [loan(), early], d('2026-02-06'));
    expect(after.advance).toBe(0);
    expect(after.splits[early.id]).toEqual({ interest: 1000, principal: 7884.88 });
    expect(after.dueNow.total).toBe(0);
  });

  it('a prepayment clears principal that is due and lowers the loan', () => {
    const s = summarize(terms, [loan(), e('PRINCIPAL', '2026-01-20', 40000)], d('2026-02-06'));
    expect(s.principalLeft).toBe(60000);
    // Interest on 60,000 = 600; principal part 8,284.88 still due today.
    expect(s.dueNow.interest).toBe(600);
    expect(s.dueNow.principal).toBe(8284.88);
  });

  it('can be settled once the loan is cleared', () => {
    const s = summarize(
      { kind: 'BANK', monthlyRate: 0, tenureMonths: 2, emiAmount: 500, emiStartDate: d('2026-02-01') },
      [e('INVESTMENT', '2026-01-01', 1000), e('EMI', '2026-02-01', 500), e('EMI', '2026-03-01', 500)],
      d('2026-03-02'),
    );
    expect(s.principalLeft).toBe(0);
    expect(s.canSettle).toBe(true);
    expect(s.emi?.nextDate).toBeNull();
  });

  it('old bank records with a yearly rate still work', () => {
    const s = summarize({ kind: 'BANK', annualRate: 12, tenureMonths: 12, emiStartDate: d('2026-02-05') }, [loan()], d('2026-02-05'));
    expect(s.dueNow.interest).toBe(1000);
    expect(s.monthlyPayment).toBe(8884.88);
  });
});
