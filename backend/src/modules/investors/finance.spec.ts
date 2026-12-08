import { emiFor, summarize, type FinanceEntry } from './finance';

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
let n = 0;
const e = (type: FinanceEntry['type'], date: string, amount: number): FinanceEntry => ({ id: `e${++n}`, type, date: d(date), amount });

describe('investor at % per month', () => {
  const terms = { kind: 'INVESTOR' as const, monthlyRate: 2 };

  it('charges 2% a month on the principal left', () => {
    const s = summarize(terms, [e('INVESTMENT', '2026-01-01', 100000)], d('2026-01-31'));
    expect(s.interestDue).toBe(2000); // 30 days = 1 month
    expect(s.principalLeft).toBe(100000);
    expect(s.monthlyPayment).toBe(2000);
    expect(s.canSettle).toBe(false);
  });

  it('interest goes down after part of the principal is repaid', () => {
    const s = summarize(
      terms,
      [e('INVESTMENT', '2026-01-01', 100000), e('PRINCIPAL', '2026-01-31', 50000), e('INTEREST', '2026-01-31', 2000)],
      d('2026-03-02'),
    );
    // 2,000 for the first month + 1,000 for the next 30 days on 50,000
    expect(s.interestDue).toBe(3000);
    expect(s.interestPaid).toBe(2000);
    expect(s.interestLeft).toBe(1000);
    expect(s.principalRepaid).toBe(50000);
    expect(s.principalLeft).toBe(50000);
  });

  it('counts old payouts as interest paid, and can be settled once the principal is back', () => {
    const s = summarize(terms, [e('INVESTMENT', '2026-01-01', 10000), e('PAYOUT', '2026-01-15', 300), e('PRINCIPAL', '2026-01-31', 10000)], d('2026-06-01'));
    expect(s.interestPaid).toBe(300);
    expect(s.interestDue).toBe(200); // nothing builds up after the principal is repaid
    expect(s.principalLeft).toBe(0);
    expect(s.canSettle).toBe(true);
  });

  it('stops interest on the settled date', () => {
    const s = summarize({ ...terms, settledAt: d('2026-01-16') }, [e('INVESTMENT', '2026-01-01', 30000)], d('2026-12-01'));
    expect(s.interestDue).toBe(300); // 15 days
  });

  it('has no interest when no rate is set', () => {
    expect(summarize({ kind: 'INVESTOR' }, [e('INVESTMENT', '2026-01-01', 5000)], d('2026-05-01')).interestDue).toBe(0);
  });
});

describe('bank finance by EMI', () => {
  it('works out the standard EMI', () => {
    expect(emiFor(100000, 12, 12)).toBe(8884.88);
    expect(emiFor(12000, 0, 12)).toBe(1000);
  });

  it('splits each EMI into interest and principal', () => {
    const terms = { kind: 'BANK' as const, annualRate: 12, tenureMonths: 12, emiAmount: 8884.88, emiStartDate: d('2026-02-05') };
    const emi1 = e('EMI', '2026-02-05', 8884.88);
    const emi2 = e('EMI', '2026-03-05', 8884.88);
    const s = summarize(terms, [e('INVESTMENT', '2026-01-05', 100000), emi1, emi2], d('2026-03-10'));
    expect(s.splits[emi1.id]).toEqual({ interest: 1000, principal: 7884.88 });
    expect(s.splits[emi2.id].interest).toBe(921.15);
    expect(s.principalLeft).toBe(round2(100000 - 7884.88 - (8884.88 - 921.15)));
    expect(s.interestPaid).toBe(1921.15);
    expect(s.emi).toMatchObject({ paid: 2, tenure: 12, left: 10, nextDate: '2026-04-05', overdue: 0 });
    expect(s.interestLeft).toBeGreaterThan(0);
  });

  it('flags missed EMIs and handles a part prepayment', () => {
    const terms = { kind: 'BANK' as const, annualRate: 12, tenureMonths: 12, emiAmount: 8884.88, emiStartDate: d('2026-02-05') };
    const s = summarize(terms, [e('INVESTMENT', '2026-01-05', 100000), e('PRINCIPAL', '2026-01-20', 40000)], d('2026-04-06'));
    expect(s.emi?.overdue).toBe(3); // Feb, Mar, Apr EMIs not paid
    expect(s.principalLeft).toBe(60000);
    expect(s.emi?.left).toBe(8); // the same EMI clears 60,000 sooner (7 full EMIs and a small last one)
  });

  it('is settled-ready when the loan is cleared', () => {
    const s = summarize({ kind: 'BANK', annualRate: 0, tenureMonths: 2, emiAmount: 500 }, [e('INVESTMENT', '2026-01-01', 1000), e('EMI', '2026-02-01', 500), e('EMI', '2026-03-01', 500)]);
    expect(s.principalLeft).toBe(0);
    expect(s.canSettle).toBe(true);
    expect(s.emi?.nextDate).toBeNull();
  });
});

function round2(x: number) {
  return Math.round(x * 100) / 100;
}
