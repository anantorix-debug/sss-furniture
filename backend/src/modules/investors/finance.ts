/**
 * Principal and interest for one investment, worked out only from its payment entries.
 *
 * INVESTOR (a person): interest is a % per month on the principal still left, counted by
 *   day with 30 days = 1 month, from the day the money came in until today (or until the
 *   day it was settled).
 * BANK (bank finance): repaid by EMI. Each EMI first pays the month's interest on the
 *   principal left (yearly rate / 12), and the rest of it reduces the principal.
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
  monthlyRate?: number | null;
  annualRate?: number | null;
  tenureMonths?: number | null;
  emiAmount?: number | null;
  emiStartDate?: Date | null;
  settledAt?: Date | null;
}

export interface EmiSplit {
  interest: number;
  principal: number;
}

export interface FinanceSummary {
  principalReceived: number;
  principalRepaid: number;
  principalLeft: number;
  /** INVESTOR: interest built up to date. BANK: interest paid so far (it is charged inside each EMI). */
  interestDue: number;
  interestPaid: number;
  /** INVESTOR: interest due but not paid yet. BANK: interest inside the EMIs still to come. */
  interestLeft: number;
  /** INVESTOR: interest for one month on today's principal left. BANK: the EMI. */
  monthlyPayment: number;
  emi: null | {
    amount: number;
    paid: number;
    tenure: number | null;
    left: number | null;
    nextDate: string | null;
    overdue: number;
  };
  /** How each EMI entry was split, by entry id. */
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

/** Standard EMI for a loan. */
export function emiFor(principal: number, annualRate: number, months: number) {
  if (principal <= 0 || months <= 0) return 0;
  const r = annualRate / 1200;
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
  return {
    principalReceived: round(received),
    principalRepaid: round(repaid),
    principalLeft,
    interestDue: round(accrued),
    interestPaid: round(interestPaid),
    interestLeft: round(accrued - interestPaid),
    monthlyPayment: round(principalLeft * rate),
    emi: null,
    splits: {},
    canSettle: received > 0 && principalLeft < 1,
  };
}

function bankSummary(terms: FinanceTerms, entries: FinanceEntry[], asOf: Date): FinanceSummary {
  const r = Number(terms.annualRate ?? 0) / 1200;
  let balance = 0;
  let received = 0;
  let repaid = 0;
  let interestPaid = 0;
  let emisPaid = 0;
  const splits: Record<string, EmiSplit> = {};

  for (const e of ordered(entries)) {
    if (e.type === 'INVESTMENT') {
      balance += e.amount;
      received += e.amount;
    } else if (e.type === 'EMI') {
      emisPaid++;
      const interest = round(Math.min(e.amount, Math.max(0, balance) * r));
      const principal = round(Math.min(Math.max(0, balance), e.amount - interest));
      splits[e.id] = { interest, principal };
      balance -= principal;
      repaid += principal;
      interestPaid += interest;
    } else if (e.type === 'PRINCIPAL') {
      balance -= e.amount;
      repaid += e.amount;
    } else {
      interestPaid += e.amount; // INTEREST (bank charges) or an old PAYOUT
    }
  }

  const principalLeft = round(Math.max(0, balance));
  const emiAmount = Number(terms.emiAmount ?? 0) || emiFor(received, Number(terms.annualRate ?? 0), Number(terms.tenureMonths ?? 0));

  // Interest still inside the EMIs to come, following the schedule from today's principal left.
  let futureInterest = 0;
  let emisLeft: number | null = 0;
  let bal = principalLeft;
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

  let nextDate: string | null = null;
  let overdue = 0;
  if (terms.emiStartDate && principalLeft > 0.5) {
    nextDate = addMonths(terms.emiStartDate, emisPaid).toISOString().slice(0, 10);
    // EMIs that should have been paid by today.
    const start = terms.emiStartDate;
    let expected = 0;
    if (dayNumber(asOf) >= dayNumber(start)) {
      expected = (asOf.getUTCFullYear() - start.getUTCFullYear()) * 12 + (asOf.getUTCMonth() - start.getUTCMonth()) + (asOf.getUTCDate() >= start.getUTCDate() ? 1 : 0);
    }
    if (terms.tenureMonths) expected = Math.min(expected, terms.tenureMonths);
    overdue = Math.max(0, expected - emisPaid);
  }

  return {
    principalReceived: round(received),
    principalRepaid: round(repaid),
    principalLeft,
    interestDue: round(interestPaid),
    interestPaid: round(interestPaid),
    interestLeft: round(futureInterest),
    monthlyPayment: round(emiAmount),
    emi: {
      amount: round(emiAmount),
      paid: emisPaid,
      tenure: terms.tenureMonths ?? null,
      left: emisLeft,
      nextDate,
      overdue,
    },
    splits,
    canSettle: received > 0 && principalLeft < 1,
  };
}
