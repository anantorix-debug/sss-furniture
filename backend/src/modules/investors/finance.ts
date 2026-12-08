/**
 * Principal and interest for one investment, worked out only from its payment entries.
 *
 * INVESTOR (a person): interest is a % per month on the principal still left, counted by
 *   day with 30 days = 1 month, from the day the money came in until today (or until the
 *   day it was settled). Unpaid interest keeps adding up.
 * BANK (bank finance): a fixed EMI, interest % per month. On each EMI date the bank charges
 *   that month's interest on the principal still left, and the rest of the EMI is that
 *   month's principal. Whatever is not paid (interest and principal) carries forward and is
 *   added to the next month. A payment clears the oldest dues first: interest, then
 *   principal. Money paid before a due date waits as an advance and is used on that date.
 *
 * Old "PAYOUT" entries (from the profit-share days) count as interest paid.
 */

export type InvestmentKind = 'INVESTOR' | 'BANK';
export type EntryType = 'INVESTMENT' | 'PAYOUT' | 'INTEREST' | 'PRINCIPAL' | 'EMI';

export interface FinanceEntry {
  id: string;
  type: EntryType;
  date: Date;
  amount: number;
  createdAt?: Date;
}

export interface FinanceTerms {
  kind: InvestmentKind;
  /** % per month (investors, and bank finance). */
  monthlyRate?: number | null;
  /** Old bank records only: % per year, used when no monthly rate is set. */
  annualRate?: number | null;
  tenureMonths?: number | null;
  emiAmount?: number | null;
  emiStartDate?: Date | null;
  settledAt?: Date | null;
}

export interface EmiSplit {
  interest: number;
  principal: number;
  /** Part of the payment not used yet (paid before its due date). */
  advance?: number;
}

export interface FinanceSummary {
  principalReceived: number;
  principalRepaid: number;
  principalLeft: number;
  /** Interest charged up to today. */
  interestDue: number;
  interestPaid: number;
  /** INVESTOR: interest due but not paid yet (negative = paid ahead). BANK: interest in the EMIs still to come. */
  interestLeft: number;
  /** INVESTOR: interest for one month on today's principal left. BANK: the EMI. */
  monthlyPayment: number;
  /** What should be paid today, including anything carried forward from earlier months. */
  dueNow: { interest: number; principal: number; total: number };
  /** Paid before its due date, waiting to be used (bank). */
  advance: number;
  emi: null | {
    amount: number;
    paid: number;
    tenure: number | null;
    left: number | null;
    nextDate: string | null;
    /** EMIs (months) not fully paid. */
    overdue: number;
  };
  /** How each payment entry was used, by entry id (bank). */
  splits: Record<string, EmiSplit>;
  canSettle: boolean;
}

export const round = (n: number) => Math.round(n * 100) / 100;
const DAY = 86_400_000;
/** Whole-day number for a date, using its calendar day (no time-of-day effects). */
const dayNumber = (d: Date) => Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / DAY);
const localToday = () => {
  const n = new Date();
  return new Date(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()));
};

const ordered = (entries: FinanceEntry[]) =>
  [...entries].sort((a, b) => a.date.getTime() - b.date.getTime() || (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0));

/** Which entry types each kind of investment can have. */
export const ALLOWED_TYPES: Record<InvestmentKind, EntryType[]> = {
  INVESTOR: ['INVESTMENT', 'INTEREST', 'PRINCIPAL'],
  BANK: ['INVESTMENT', 'EMI', 'PRINCIPAL', 'INTEREST'],
};

export function entryLabel(kind: InvestmentKind, type: EntryType) {
  switch (type) {
    case 'INVESTMENT':
      return kind === 'BANK' ? 'Loan received' : 'Money received';
    case 'EMI':
      return 'EMI paid';
    case 'PRINCIPAL':
      return kind === 'BANK' ? 'Principal prepaid' : 'Principal repaid';
    case 'INTEREST':
      return kind === 'BANK' ? 'Interest / charges paid' : 'Interest paid';
    default:
      return 'Interest paid (old payout)';
  }
}

/** Monthly interest rate (as a fraction) for bank finance. */
export function bankMonthlyRate(terms: Pick<FinanceTerms, 'monthlyRate' | 'annualRate'>) {
  if (terms.monthlyRate != null) return Number(terms.monthlyRate) / 100;
  return Number(terms.annualRate ?? 0) / 1200;
}

/** Standard EMI for a loan, with the interest rate in % per month. */
export function emiFor(principal: number, monthlyRatePercent: number, months: number) {
  if (principal <= 0 || months <= 0) return 0;
  const r = monthlyRatePercent / 100;
  if (r === 0) return round(principal / months);
  const f = Math.pow(1 + r, months);
  return round((principal * r * f) / (f - 1));
}

export function addMonths(d: Date, n: number) {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));
  const lastDay = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate();
  x.setUTCDate(Math.min(d.getUTCDate(), lastDay));
  return x;
}

export function summarize(terms: FinanceTerms, entries: FinanceEntry[], asOf: Date = localToday()): FinanceSummary {
  return terms.kind === 'BANK' ? bankSummary(terms, entries, asOf) : investorSummary(terms, entries, asOf);
}

function investorSummary(terms: FinanceTerms, entries: FinanceEntry[], asOf: Date): FinanceSummary {
  const rate = Number(terms.monthlyRate ?? 0) / 100;
  const end = dayNumber(terms.settledAt && terms.settledAt < asOf ? terms.settledAt : asOf);
  let balance = 0;
  let received = 0;
  let repaid = 0;
  let interestPaid = 0;
  let accrued = 0;
  let lastDay: number | null = null;

  for (const e of ordered(entries)) {
    const day = Math.min(dayNumber(e.date), end);
    if (lastDay !== null && day > lastDay) accrued += Math.max(0, balance) * rate * ((day - lastDay) / 30);
    if (lastDay === null || day > lastDay) lastDay = day;
    if (e.type === 'INVESTMENT') {
      balance += e.amount;
      received += e.amount;
    } else if (e.type === 'PRINCIPAL') {
      balance -= e.amount;
      repaid += e.amount;
    } else {
      interestPaid += e.amount; // INTEREST, or an old PAYOUT
    }
  }
  if (lastDay !== null && end > lastDay) accrued += Math.max(0, balance) * rate * ((end - lastDay) / 30);

  const principalLeft = round(Math.max(0, received - repaid));
  const interestLeft = round(accrued - interestPaid);
  return {
    principalReceived: round(received),
    principalRepaid: round(repaid),
    principalLeft,
    interestDue: round(accrued),
    interestPaid: round(interestPaid),
    interestLeft,
    monthlyPayment: round(principalLeft * rate),
    dueNow: { interest: Math.max(0, interestLeft), principal: 0, total: Math.max(0, interestLeft) },
    advance: 0,
    emi: null,
    splits: {},
    canSettle: received > 0 && principalLeft < 1,
  };
}

function bankSummary(terms: FinanceTerms, entries: FinanceEntry[], asOf: Date): FinanceSummary {
  const r = bankMonthlyRate(terms);
  const tenure = terms.tenureMonths ?? null;
  const today = dayNumber(asOf);

  let received = 0;
  let principalOut = 0; // principal not yet repaid (includes principal that is due but unpaid)
  let principalDue = 0; // principal that fell due and is not paid yet
  let interestDue = 0; // interest that fell due and is not paid yet
  let interestCharged = 0;
  let interestPaid = 0;
  let principalRepaid = 0;
  let emisPaid = 0;
  const splits: Record<string, EmiSplit> = {};
  const advance: { id: string; left: number }[] = []; // payments waiting for a due date
  const split = (id: string) => (splits[id] ??= { interest: 0, principal: 0 });

  const received0 = entries.filter((e) => e.type === 'INVESTMENT').reduce((t, e) => t + e.amount, 0);
  const emiAmount = Number(terms.emiAmount ?? 0) || emiFor(received0, r * 100, Number(tenure ?? 0));

  // Use waiting advances on whatever is due: interest first, then principal.
  const useAdvance = () => {
    while (advance.length && (interestDue > 0.005 || principalDue > 0.005)) {
      const a = advance[0];
      const toInterest = Math.min(a.left, Math.max(0, interestDue));
      interestDue -= toInterest;
      a.left -= toInterest;
      const toPrincipal = Math.min(a.left, principalDue);
      principalDue -= toPrincipal;
      principalOut -= toPrincipal;
      a.left -= toPrincipal;
      split(a.id).interest += toInterest;
      split(a.id).principal += toPrincipal;
      interestPaid += toInterest;
      principalRepaid += toPrincipal;
      if (a.left <= 0.005) advance.shift();
    }
  };

  // Due dates up to today, merged with the payment entries in date order (dues first on the same day).
  type Step = { day: number; due?: number; entry?: FinanceEntry };
  const steps: Step[] = [];
  if (terms.emiStartDate) {
    for (let k = 0; ; k++) {
      const d = addMonths(terms.emiStartDate, k);
      if (dayNumber(d) > today) break;
      if (tenure && k >= tenure) break;
      steps.push({ day: dayNumber(d), due: k });
      if (k > 1200) break;
    }
  }
  for (const e of ordered(entries)) steps.push({ day: dayNumber(e.date), entry: e });
  // Same day: money received first, then the EMI falls due, then payments (so a payment on the due date pays it).
  const rank = (s: Step) => (s.entry?.type === 'INVESTMENT' ? 0 : s.due !== undefined ? 1 : 2);
  steps.sort((a, b) => a.day - b.day || rank(a) - rank(b));

  let duesSoFar = 0;
  for (const s of steps) {
    if (s.due !== undefined) {
      duesSoFar++;
      const interest = round(Math.max(0, principalOut) * r);
      const notYetDue = Math.max(0, principalOut - principalDue);
      const last = tenure != null && s.due === tenure - 1;
      const principal = last ? notYetDue : Math.min(notYetDue, Math.max(0, emiAmount - interest));
      interestCharged += interest;
      interestDue += interest;
      principalDue += round(principal);
      useAdvance();
      continue;
    }
    const e = s.entry!;
    if (e.type === 'INVESTMENT') {
      received += e.amount;
      principalOut += e.amount;
    } else if (e.type === 'EMI') {
      emisPaid++;
      split(e.id);
      advance.push({ id: e.id, left: e.amount });
      useAdvance();
    } else if (e.type === 'PRINCIPAL') {
      // A prepayment clears any principal that is due, and reduces the loan.
      const amount = Math.min(e.amount, Math.max(0, principalOut));
      principalDue = Math.max(0, principalDue - amount);
      principalOut -= amount;
      principalRepaid += amount;
    } else {
      // INTEREST (bank charges or extra interest) or an old PAYOUT
      interestDue -= e.amount;
      interestPaid += e.amount;
    }
  }

  const advanceLeft = advance.reduce((t, a) => t + a.left, 0);
  for (const a of advance) split(a.id).advance = round(a.left);
  for (const id of Object.keys(splits)) {
    splits[id].interest = round(splits[id].interest);
    splits[id].principal = round(splits[id].principal);
  }

  const principalLeft = round(Math.max(0, principalOut));
  const dueInterest = round(Math.max(0, interestDue));
  const duePrincipal = round(Math.max(0, principalDue));
  const dueTotal = round(dueInterest + duePrincipal);

  // Interest still to come in the EMIs after today, from the principal not yet due.
  let futureInterest = 0;
  let emisLeft: number | null = 0;
  let bal = Math.max(0, principalOut - principalDue);
  while (bal > 0.5) {
    const interest = bal * r;
    if (emiAmount <= interest) {
      emisLeft = null; // this EMI never clears the loan
      break;
    }
    futureInterest += interest;
    bal -= Math.min(bal, emiAmount - interest);
    emisLeft!++;
    if (emisLeft! > 1200) break;
  }
  if (tenure != null && emisLeft != null) emisLeft = Math.min(emisLeft, Math.max(0, tenure - duesSoFar));

  let nextDate: string | null = null;
  if (terms.emiStartDate && principalLeft > 0.5 && (tenure == null || duesSoFar < tenure)) {
    nextDate = addMonths(terms.emiStartDate, duesSoFar).toISOString().slice(0, 10);
  }

  return {
    principalReceived: round(received),
    principalRepaid: round(principalRepaid),
    principalLeft,
    interestDue: round(interestCharged),
    interestPaid: round(interestPaid),
    interestLeft: round(futureInterest),
    monthlyPayment: round(emiAmount),
    dueNow: { interest: dueInterest, principal: duePrincipal, total: dueTotal },
    advance: round(advanceLeft),
    emi: {
      amount: round(emiAmount),
      paid: emisPaid,
      tenure,
      left: emisLeft,
      nextDate,
      // Months behind: never more than the EMI dates that have come (interest can exceed the EMI if the rate is wrong).
      overdue: dueTotal > 0.5 && emiAmount > 0 ? Math.min(duesSoFar, Math.ceil(dueTotal / emiAmount - 0.001)) : 0,
    },
    splits,
    canSettle: received > 0 && principalLeft < 1,
  };
}
