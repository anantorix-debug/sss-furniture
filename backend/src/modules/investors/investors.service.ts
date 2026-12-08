import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { PdfService } from '../pdf/pdf.service';
import { CreateInvestorDto } from './dto/create-investor.dto';
import { UpdateInvestorDto } from './dto/update-investor.dto';
import { CreateInvestorTransactionDto } from './dto/create-investor-transaction.dto';
import { UpdateInvestorTransactionDto } from './dto/update-investor-transaction.dto';
import { escapeHtml, renderGeneratedFooter, renderReportHeader, REPORT_PDF_STYLES } from '../../common/utils/pdf-report.util';
import {
  addMonths,
  ALLOWED_TYPES,
  emiFor,
  entryLabel,
  round,
  summarize,
  type EntryType,
  type FinanceEntry,
  type FinanceTerms,
  type InvestmentKind,
} from './finance';

const num = (v: unknown) => Number(v ?? 0);
const decimalOrNull = (v: number | null | undefined) => (v === undefined ? undefined : v == null ? null : new Prisma.Decimal(v));
const rupees = (n: number) => `₹${round(n).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : '');

function dateRange(from?: string, to?: string) {
  if (!from && !to) return undefined;
  return {
    gte: from ? new Date(`${from}T00:00:00.000Z`) : undefined,
    lte: to ? new Date(`${to}T23:59:59.999Z`) : undefined,
  };
}
const inRange = (d: Date, range?: { gte?: Date; lte?: Date }) => !range || ((!range.gte || d >= range.gte) && (!range.lte || d <= range.lte));

type InvestorRow = Prisma.InvestorGetPayload<{ include: { transactions: true } }>;

/** Active means still running; SETTLED and the old INACTIVE are both "completed". */
const isCompleted = (status: string) => status !== 'ACTIVE';

function termsOf(inv: InvestorRow | Prisma.InvestorGetPayload<object>): FinanceTerms {
  const kind = (inv.kind === 'BANK' ? 'BANK' : 'INVESTOR') as InvestmentKind;
  return {
    kind,
    // A bank rate may be saved per year (as banks quote it) or per month; the yearly one is used exactly (÷ 12).
    monthlyRate: inv.monthlyRate != null ? num(inv.monthlyRate) : kind === 'BANK' && inv.annualRate != null ? num(inv.annualRate) / 12 : null,
    annualRate: inv.annualRate != null ? num(inv.annualRate) : null,
    tenureMonths: inv.tenureMonths,
    emiAmount: inv.emiAmount != null ? num(inv.emiAmount) : null,
    emiStartDate: inv.emiStartDate,
    settledAt: inv.settledAt,
  };
}

/** The rate as it was entered: "18% / year (1.5% / month)" or "1.5% / month". */
function rateText(t: FinanceTerms) {
  const perMonth = Math.round((t.monthlyRate ?? 0) * 10000) / 10000;
  if (t.kind === 'BANK' && t.annualRate != null) return `${t.annualRate}% / year (${perMonth}% / month)`;
  return `${perMonth}% / month`;
}

/** Bank rate in % per month from what the user sent (yearly rate wins when given). */
const monthlyFrom = (dto: { monthlyRate?: number | null; annualRate?: number | null }) =>
  dto.annualRate != null ? dto.annualRate / 12 : dto.monthlyRate ?? 0;

function entriesOf(txs: { id: string; type: string; date: Date; amount: Prisma.Decimal | number; createdAt: Date }[]): FinanceEntry[] {
  return txs.map((t) => ({ id: t.id, type: t.type as EntryType, date: t.date, amount: num(t.amount), createdAt: t.createdAt }));
}

@Injectable()
export class InvestorsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly pdf: PdfService,
  ) {}

  private withSummary<T extends InvestorRow>(inv: T) {
    const terms = termsOf(inv);
    const summary = summarize(terms, entriesOf(inv.transactions));
    const { transactions, ...rest } = inv;
    return {
      ...rest,
      kind: terms.kind,
      monthlyRate: terms.monthlyRate,
      annualRate: terms.annualRate,
      rateText: rateText(terms),
      emiAmount: terms.emiAmount,
      completed: isCompleted(inv.status),
      summary,
      transactions: (transactions as T['transactions']).map((t) => ({
        ...t,
        amount: num(t.amount),
        label: entryLabel(terms.kind, t.type as EntryType),
        split: summary.splits[t.id] ?? null,
      })),
    };
  }

  private validateTerms(kind: InvestmentKind, dto: Partial<CreateInvestorDto>) {
    if (kind === 'BANK') {
      if (dto.monthlyRate == null && dto.annualRate == null) throw new BadRequestException('Enter the bank interest rate (% per year or % per month).');
      if (!dto.tenureMonths) throw new BadRequestException('Enter the number of EMIs (months).');
    } else if (dto.monthlyRate == null) {
      throw new BadRequestException('Enter the interest rate (% per month). Use 0 if there is no interest.');
    }
  }

  // ---------------------------------------------------------------------------
  // Investments
  // ---------------------------------------------------------------------------

  async create(dto: CreateInvestorDto, userId: string, userEmail?: string) {
    const kind: InvestmentKind = dto.kind === 'BANK' ? 'BANK' : 'INVESTOR';
    this.validateTerms(kind, dto);
    const { initialInvestment, initialPaymentMode, initialReference, joinedDate } = dto;
    const start = joinedDate ? new Date(joinedDate) : new Date();

    let emiAmount = dto.emiAmount ?? null;
    let emiStartDate = dto.emiStartDate ? new Date(dto.emiStartDate) : null;
    if (kind === 'BANK') {
      if (!emiAmount && initialInvestment) emiAmount = emiFor(initialInvestment, monthlyFrom(dto), dto.tenureMonths ?? 0);
      if (!emiStartDate) emiStartDate = addMonths(start, 1);
    }

    const investor = await this.prisma.$transaction(async (tx) => {
      const created = await tx.investor.create({
        data: {
          kind,
          name: dto.name.trim(),
          phone: dto.phone?.trim() || null,
          email: dto.email?.trim() || null,
          address: dto.address?.trim() || null,
          panNumber: dto.panNumber?.trim() || null,
          bankDetails: dto.bankDetails?.trim() || null,
          // A bank keeps the yearly rate exactly when it was given that way.
          monthlyRate: kind === 'BANK' && dto.annualRate != null ? null : decimalOrNull(dto.monthlyRate ?? null),
          annualRate: kind === 'BANK' && dto.annualRate != null ? decimalOrNull(dto.annualRate) : null,
          tenureMonths: kind === 'BANK' ? dto.tenureMonths ?? null : null,
          emiAmount: kind === 'BANK' ? decimalOrNull(emiAmount) : null,
          emiStartDate: kind === 'BANK' ? emiStartDate : null,
          status: 'ACTIVE',
          joinedDate: start,
          notes: dto.notes?.trim() || null,
        },
      });
      if (initialInvestment && initialInvestment > 0) {
        await tx.investorTransaction.create({
          data: {
            investorId: created.id,
            type: 'INVESTMENT',
            date: start,
            amount: new Prisma.Decimal(initialInvestment),
            paymentMode: initialPaymentMode?.trim() || null,
            reference: initialReference?.trim() || null,
            notes: kind === 'BANK' ? 'Loan amount received' : 'Principal received',
            createdById: userId,
          },
        });
      }
      return created;
    });

    await this.audit.log({
      userId,
      userEmail,
      action: 'INVESTOR_CREATED',
      targetType: 'Investor',
      targetId: investor.id,
      metadata: { name: investor.name, kind, initialInvestment },
    });
    return this.findOne(investor.id);
  }

  async findAll(params: { search?: string; status?: string }) {
    const where: Prisma.InvestorWhereInput = {};
    if (params.status === 'ACTIVE') where.status = 'ACTIVE';
    else if (params.status === 'COMPLETED') where.status = { not: 'ACTIVE' };
    if (params.search?.trim()) {
      const q = params.search.trim();
      where.OR = [{ name: { contains: q } }, { phone: { contains: q } }, { email: { contains: q } }, { panNumber: { contains: q } }];
    }
    const investors = await this.prisma.investor.findMany({
      where,
      include: { transactions: { orderBy: [{ date: 'desc' }, { createdAt: 'desc' }] } },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
    });
    return investors.map((inv) => {
      const { transactions, ...rest } = this.withSummary(inv);
      return { ...rest, transactionsCount: transactions.length };
    });
  }

  async findOne(id: string) {
    const investor = await this.prisma.investor.findUnique({
      where: { id },
      include: {
        transactions: {
          include: { createdBy: { select: { id: true, name: true, email: true } } },
          orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        },
      },
    });
    if (!investor) throw new NotFoundException('Investor not found');
    return this.withSummary(investor);
  }

  async update(id: string, dto: UpdateInvestorDto, userId: string, userEmail?: string) {
    const existing = await this.prisma.investor.findUnique({ where: { id }, include: { transactions: true } });
    if (!existing) throw new NotFoundException('Investor not found');
    const kind: InvestmentKind = (dto.kind ?? existing.kind) === 'BANK' ? 'BANK' : 'INVESTOR';
    if (kind !== existing.kind) {
      const bad = existing.transactions.find((t) => !ALLOWED_TYPES[kind].includes(t.type as EntryType) && t.type !== 'PAYOUT');
      if (bad) throw new BadRequestException(`This has ${entryLabel(existing.kind as InvestmentKind, bad.type as EntryType)} entries, so it cannot be changed to ${kind === 'BANK' ? 'Bank Finance' : 'Investor'}.`);
    }
    const yearly = kind === 'BANK' && dto.annualRate != null;
    const merged = {
      annualRate: yearly ? dto.annualRate : dto.monthlyRate !== undefined ? null : kind === 'BANK' ? (existing.annualRate != null ? num(existing.annualRate) : null) : null,
      monthlyRate: yearly ? null : dto.monthlyRate !== undefined ? dto.monthlyRate : existing.monthlyRate != null ? num(existing.monthlyRate) : null,
      tenureMonths: dto.tenureMonths !== undefined ? dto.tenureMonths : existing.tenureMonths,
    };
    this.validateTerms(kind, merged);

    let emiAmount = dto.emiAmount;
    if (kind === 'BANK' && dto.emiAmount === null) {
      // Cleared by the user: work it out again from the loan received.
      const received = existing.transactions.filter((t) => t.type === 'INVESTMENT').reduce((s, t) => s + num(t.amount), 0);
      emiAmount = emiFor(received, monthlyFrom(merged), merged.tenureMonths ?? 0) || null;
    }

    await this.prisma.investor.update({
      where: { id },
      data: {
        kind,
        name: dto.name ? dto.name.trim() : undefined,
        phone: dto.phone !== undefined ? dto.phone?.trim() || null : undefined,
        email: dto.email !== undefined ? dto.email?.trim() || null : undefined,
        address: dto.address !== undefined ? dto.address?.trim() || null : undefined,
        panNumber: dto.panNumber !== undefined ? dto.panNumber?.trim() || null : undefined,
        bankDetails: dto.bankDetails !== undefined ? dto.bankDetails?.trim() || null : undefined,
        // Only one of the two is kept: the yearly rate (bank) or the monthly rate.
        monthlyRate: yearly ? null : decimalOrNull(dto.monthlyRate),
        annualRate: yearly ? decimalOrNull(dto.annualRate) : dto.monthlyRate !== undefined ? null : undefined,
        tenureMonths: kind === 'BANK' ? dto.tenureMonths : null,
        emiAmount: kind === 'BANK' ? decimalOrNull(emiAmount) : null,
        emiStartDate: kind === 'BANK' ? (dto.emiStartDate !== undefined ? (dto.emiStartDate ? new Date(dto.emiStartDate) : null) : undefined) : null,
        joinedDate: dto.joinedDate ? new Date(dto.joinedDate) : undefined,
        notes: dto.notes !== undefined ? dto.notes?.trim() || null : undefined,
      },
    });
    await this.audit.log({ userId, userEmail, action: 'INVESTOR_UPDATED', targetType: 'Investor', targetId: id, metadata: { dto } });
    return this.findOne(id);
  }

  /** Only an investment with no payment entries can be deleted; others are kept as history. */
  async remove(id: string, userId: string, userEmail?: string) {
    const existing = await this.prisma.investor.findUnique({ where: { id }, include: { transactions: true } });
    if (!existing) throw new NotFoundException('Investor not found');
    // Deletes the investor with all its entries.
    // The audit log keeps a copy of every entry for reference.
    await this.prisma.$transaction([
      this.prisma.investorTransaction.deleteMany({ where: { investorId: id } }),
      this.prisma.investor.delete({ where: { id } }),
    ]);
    await this.audit.log({
      userId,
      userEmail,
      action: 'INVESTOR_DELETED',
      targetType: 'Investor',
      targetId: id,
      metadata: {
        name: existing.name,
        kind: existing.kind,
        entries: existing.transactions.map((t) => ({ type: t.type, amount: Number(t.amount), date: t.date, note: t.notes ?? null })),
      },
    });
    return { success: true, message: `Deleted with ${existing.transactions.length} entr${existing.transactions.length === 1 ? 'y' : 'ies'}.` };
  }

  async settle(id: string, date: string | undefined, userId: string, userEmail?: string) {
    const inv = await this.findOne(id);
    if (inv.completed) throw new BadRequestException('This is already settled.');
    if (!inv.summary.canSettle) {
      throw new BadRequestException(`Principal of ${rupees(inv.summary.principalLeft)} is still to be repaid, so it cannot be settled yet.`);
    }
    const settledAt = date ? new Date(date) : new Date();
    await this.prisma.investor.update({ where: { id }, data: { status: 'SETTLED', settledAt } });
    await this.audit.log({
      userId,
      userEmail,
      action: 'INVESTOR_SETTLED',
      targetType: 'Investor',
      targetId: id,
      metadata: { interestLeft: inv.kind === 'INVESTOR' ? inv.summary.interestLeft : 0, settledAt: ymd(settledAt) },
    });
    return this.findOne(id);
  }

  async reopen(id: string, userId: string, userEmail?: string) {
    const inv = await this.prisma.investor.findUnique({ where: { id } });
    if (!inv) throw new NotFoundException('Investor not found');
    await this.prisma.investor.update({ where: { id }, data: { status: 'ACTIVE', settledAt: null } });
    await this.audit.log({ userId, userEmail, action: 'INVESTOR_REOPENED', targetType: 'Investor', targetId: id });
    return this.findOne(id);
  }

  // ---------------------------------------------------------------------------
  // Payment entries (kept on the Investors page only, not in Payments)
  // ---------------------------------------------------------------------------

  /** Checks one new or changed entry against the investment, with the other entries as they are. */
  private async checkEntry(investorId: string, type: EntryType, amount: number, excludeTxId?: string) {
    const inv = await this.prisma.investor.findUnique({ where: { id: investorId }, include: { transactions: true } });
    if (!inv) throw new NotFoundException('Investor not found');
    if (isCompleted(inv.status)) throw new BadRequestException(`${inv.name} is settled. Reopen it first to add or change entries.`);
    const kind = inv.kind === 'BANK' ? 'BANK' : 'INVESTOR';
    if (!ALLOWED_TYPES[kind].includes(type)) {
      throw new BadRequestException(`${entryLabel(kind, type)} is not used for ${kind === 'BANK' ? 'bank finance' : 'investors'}.`);
    }
    if (type === 'PRINCIPAL') {
      const others = inv.transactions.filter((t) => t.id !== excludeTxId);
      const left = summarize(termsOf(inv), entriesOf(others)).principalLeft;
      if (amount > left + 0.5) throw new BadRequestException(`That is more than the principal left (${rupees(left)}).`);
    }
    return inv;
  }

  async createTransaction(investorId: string, dto: CreateInvestorTransactionDto, userId: string, userEmail?: string) {
    await this.checkEntry(investorId, dto.type as EntryType, dto.amount);
    const tx = await this.prisma.investorTransaction.create({
      data: {
        investorId,
        type: dto.type,
        date: new Date(dto.date),
        amount: new Prisma.Decimal(dto.amount),
        paymentMode: dto.paymentMode?.trim() || null,
        reference: dto.reference?.trim() || null,
        notes: dto.notes?.trim() || null,
        createdById: userId,
      },
    });
    await this.audit.log({
      userId,
      userEmail,
      action: dto.type === 'INVESTMENT' ? 'INVESTOR_CAPITAL_ADDED' : 'INVESTOR_PAYMENT_LOGGED',
      targetType: 'InvestorTransaction',
      targetId: tx.id,
      metadata: { investorId, amount: dto.amount, type: dto.type },
    });
    return tx;
  }

  async updateTransaction(txId: string, dto: UpdateInvestorTransactionDto, userId: string, userEmail?: string) {
    const existing = await this.prisma.investorTransaction.findUnique({ where: { id: txId } });
    if (!existing) throw new NotFoundException('Entry not found');
    const type = (dto.type ?? (existing.type === 'PAYOUT' ? 'INTEREST' : existing.type)) as EntryType;
    await this.checkEntry(existing.investorId, type, dto.amount ?? num(existing.amount), txId);
    const updated = await this.prisma.investorTransaction.update({
      where: { id: txId },
      data: {
        type,
        date: dto.date ? new Date(dto.date) : undefined,
        amount: dto.amount != null ? new Prisma.Decimal(dto.amount) : undefined,
        paymentMode: dto.paymentMode !== undefined ? dto.paymentMode?.trim() || null : undefined,
        reference: dto.reference !== undefined ? dto.reference?.trim() || null : undefined,
        notes: dto.notes !== undefined ? dto.notes?.trim() || null : undefined,
      },
    });
    await this.audit.log({ userId, userEmail, action: 'INVESTOR_TRANSACTION_UPDATED', targetType: 'InvestorTransaction', targetId: txId, metadata: { dto } });
    return updated;
  }

  async removeTransaction(txId: string, userId: string, userEmail?: string) {
    const existing = await this.prisma.investorTransaction.findUnique({ where: { id: txId }, include: { investor: { select: { status: true, name: true } } } });
    if (!existing) throw new NotFoundException('Entry not found');
    if (isCompleted(existing.investor.status)) throw new BadRequestException(`${existing.investor.name} is settled. Reopen it first to change entries.`);
    await this.prisma.investorTransaction.delete({ where: { id: txId } });
    await this.audit.log({
      userId,
      userEmail,
      action: 'INVESTOR_TRANSACTION_DELETED',
      targetType: 'InvestorTransaction',
      targetId: txId,
      metadata: { investorId: existing.investorId, amount: num(existing.amount), type: existing.type },
    });
    return { success: true, message: 'Entry deleted.' };
  }

  // ---------------------------------------------------------------------------
  // Top bar (live P&L) - company figures only; investor money is not profit
  // ---------------------------------------------------------------------------

  async getStats() {
    const [investors, customerPays, partyPays, supplierPays, workerPays, expenses] = await Promise.all([
      this.prisma.investor.findMany({ include: { transactions: true } }),
      this.prisma.customerOrderPayment.findMany({ select: { amount: true } }),
      this.prisma.partyOrderPayment.findMany({ select: { amount: true } }),
      this.prisma.supplierPayment.findMany({ select: { amount: true } }),
      this.prisma.carpenterPayment.findMany({ where: { paymentType: { not: 'DEDUCTION' } }, select: { amount: true } }),
      this.prisma.expense.findMany({ where: { status: 'ACTIVE', scope: 'COMPANY' }, select: { amount: true } }),
    ]);

    let received = 0;
    let repaid = 0;
    let left = 0;
    for (const inv of investors) {
      const s = summarize(termsOf(inv), entriesOf(inv.transactions));
      received += s.principalReceived;
      repaid += s.principalRepaid + s.interestPaid;
      left += s.principalLeft;
    }
    const totalRevenue = customerPays.reduce((s, p) => s + num(p.amount), 0) + partyPays.reduce((s, p) => s + num(p.amount), 0);
    const totalCosts =
      supplierPays.reduce((s, p) => s + num(p.amount), 0) + workerPays.reduce((s, p) => s + num(p.amount), 0) + expenses.reduce((s, e) => s + num(e.amount), 0);

    return {
      totalInvestors: investors.length,
      activeInvestors: investors.filter((i) => i.status === 'ACTIVE').length,
      totalCapitalInvested: round(received),
      totalPayoutsDistributed: round(repaid),
      netActiveCapital: round(left),
      overallRoi: 0,
      lifetimeCompanyRevenue: round(totalRevenue),
      lifetimeCompanyCosts: round(totalCosts),
      lifetimeCompanyNetProfit: round(totalRevenue - totalCosts),
    };
  }

  async getLiveSensex() {
    const now = new Date();
    // Same dates as Reports → "This month": the 1st of the month to the end of today.
    const ymd = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const monthRange = { gte: new Date(`${ymd.slice(0, 8)}01T00:00:00.000Z`), lte: new Date(`${ymd}T23:59:59.999Z`) };
    const [c, p, s, w, e, stats] = await Promise.all([
      this.prisma.customerOrderPayment.findMany({ where: { date: monthRange }, select: { amount: true } }),
      this.prisma.partyOrderPayment.findMany({ where: { date: monthRange }, select: { amount: true } }),
      this.prisma.supplierPayment.findMany({ where: { date: monthRange }, select: { amount: true } }),
      this.prisma.carpenterPayment.findMany({ where: { date: monthRange, paymentType: { not: 'DEDUCTION' } }, select: { amount: true } }),
      // All active expenses (company and personal), the same as Reports "Money paid out", so the two tally.
      this.prisma.expense.findMany({ where: { date: monthRange, status: 'ACTIVE' }, select: { amount: true } }),
      this.getStats(),
    ]);
    const sum = (rows: { amount: Prisma.Decimal }[]) => rows.reduce((t, r) => t + num(r.amount), 0);
    const monthRevenue = round(sum(c) + sum(p));
    const monthCosts = round(sum(s) + sum(w) + sum(e));
    const monthProfit = round(monthRevenue - monthCosts);
    return {
      monthProfit,
      monthRevenue,
      monthCosts,
      profitMargin: monthRevenue > 0 ? round((monthProfit / monthRevenue) * 100) : 0,
      lifetimeProfit: stats.lifetimeCompanyNetProfit,
      lifetimeRevenue: stats.lifetimeCompanyRevenue,
      activeInvestors: stats.activeInvestors,
      netActiveCapital: stats.netActiveCapital,
      isProfit: monthProfit >= 0,
      timestamp: new Date().toISOString(),
    };
  }

  // ---------------------------------------------------------------------------
  // Report (shown under Reports)
  // ---------------------------------------------------------------------------

  async report(params: { from?: string; to?: string }) {
    const range = dateRange(params.from, params.to);
    const investors = await this.prisma.investor.findMany({
      include: { transactions: { orderBy: [{ date: 'desc' }, { createdAt: 'desc' }] } },
      orderBy: [{ status: 'asc' }, { createdAt: 'asc' }],
    });

    const history: {
      id: string;
      date: Date;
      investorId: string;
      name: string;
      kind: InvestmentKind;
      type: EntryType;
      label: string;
      amount: number;
      interest: number;
      principal: number;
      direction: 'IN' | 'OUT';
      mode: string | null;
      reference: string | null;
      notes: string | null;
    }[] = [];

    const rows = investors.map((inv) => {
      const terms = termsOf(inv);
      const s = summarize(terms, entriesOf(inv.transactions));
      const period = { received: 0, interestPaid: 0, principalRepaid: 0 };
      for (const t of inv.transactions) {
        const amount = num(t.amount);
        const type = t.type as EntryType;
        const split = s.splits[t.id];
        const interest = type === 'EMI' ? split?.interest ?? 0 : type === 'INTEREST' || type === 'PAYOUT' ? amount : 0;
        const principal = type === 'EMI' ? split?.principal ?? 0 : type === 'PRINCIPAL' ? amount : 0;
        if (!inRange(t.date, range)) continue;
        if (type === 'INVESTMENT') period.received += amount;
        period.interestPaid += interest;
        period.principalRepaid += principal;
        history.push({
          id: t.id,
          date: t.date,
          investorId: inv.id,
          name: inv.name,
          kind: terms.kind,
          type,
          label: entryLabel(terms.kind, type),
          amount,
          interest: round(interest),
          principal: round(principal),
          direction: type === 'INVESTMENT' ? 'IN' : 'OUT',
          mode: t.paymentMode,
          reference: t.reference,
          notes: t.notes,
        });
      }
      return {
        id: inv.id,
        name: inv.name,
        kind: terms.kind,
        status: isCompleted(inv.status) ? 'SETTLED' : 'ACTIVE',
        settledAt: inv.settledAt,
        rate: rateText(terms),
        ...s,
        splits: undefined,
        period: { received: round(period.received), interestPaid: round(period.interestPaid), principalRepaid: round(period.principalRepaid) },
      };
    });

    history.sort((a, b) => b.date.getTime() - a.date.getTime());
    const total = (pick: (r: (typeof rows)[number]) => number, filter: (r: (typeof rows)[number]) => boolean = () => true) =>
      round(rows.filter(filter).reduce((t, r) => t + pick(r), 0));
    const isBank = (r: (typeof rows)[number]) => r.kind === 'BANK';
    const isInv = (r: (typeof rows)[number]) => r.kind === 'INVESTOR';

    return {
      period: { from: params.from ?? null, to: params.to ?? null },
      totals: {
        principalReceived: total((r) => r.principalReceived),
        fromBanks: total((r) => r.principalReceived, isBank),
        fromInvestors: total((r) => r.principalReceived, isInv),
        principalRepaid: total((r) => r.principalRepaid),
        principalLeft: total((r) => r.principalLeft),
        interestDue: total((r) => r.interestDue),
        interestPaid: total((r) => r.interestPaid),
        investorInterestLeft: total((r) => Math.max(0, r.interestLeft), isInv),
        bankInterestLeft: total((r) => r.interestLeft, isBank),
        dueNow: total((r) => (r.status === 'ACTIVE' ? r.dueNow.total : 0)),
        bankDueNow: total((r) => (r.status === 'ACTIVE' ? r.dueNow.total : 0), isBank),
        active: rows.filter((r) => r.status === 'ACTIVE').length,
        settled: rows.filter((r) => r.status === 'SETTLED').length,
        period: {
          received: total((r) => r.period.received),
          interestPaid: total((r) => r.period.interestPaid),
          principalRepaid: total((r) => r.period.principalRepaid),
        },
      },
      rows,
      history,
    };
  }

  async generateReportPdf(params: { from?: string; to?: string; periodLabel?: string }): Promise<Buffer> {
    const r = await this.report(params);
    const t = r.totals;
    const periodText = params.periodLabel || (params.from || params.to ? `${params.from || '...'} to ${params.to || 'today'}` : 'All time');
    const rowHtml = r.rows
      .map(
        (x) => `<tr>
          <td><strong>${escapeHtml(x.name)}</strong><br/><span style="color:#6b7280;font-size:10px">${x.kind === 'BANK' ? 'Bank finance' : 'Investor'} · ${escapeHtml(x.rate)}</span></td>
          <td>${x.status === 'SETTLED' ? `Settled${x.settledAt ? ` ${ymd(x.settledAt)}` : ''}` : 'Active'}</td>
          <td style="text-align:right">${rupees(x.principalReceived)}</td>
          <td style="text-align:right">${rupees(x.principalRepaid)}</td>
          <td style="text-align:right;font-weight:700">${rupees(x.principalLeft)}</td>
          <td style="text-align:right">${rupees(x.interestPaid)}</td>
          <td style="text-align:right">${x.kind === 'BANK' ? `${rupees(x.interestLeft)}<br/><span style="color:#6b7280;font-size:10px">in future EMIs</span>` : rupees(Math.max(0, x.interestLeft))}</td>
          <td style="text-align:right;font-weight:700;color:${x.status === 'ACTIVE' && x.dueNow.total > 0 ? '#b91c1c' : '#166534'}">${x.status === 'ACTIVE' ? rupees(x.dueNow.total) : '-'}${x.kind === 'BANK' && x.dueNow.total > 0 ? `<br/><span style="color:#6b7280;font-size:10px;font-weight:400">Int ${rupees(x.dueNow.interest)} + Prin ${rupees(x.dueNow.principal)}</span>` : ''}</td>
        </tr>`,
      )
      .join('');
    const historyHtml = r.history
      .map(
        (h) => `<tr>
          <td>${ymd(h.date)}</td>
          <td>${escapeHtml(h.name)}</td>
          <td>${escapeHtml(h.label)}${h.type === 'EMI' ? `<br/><span style="color:#6b7280;font-size:10px">Interest ${rupees(h.interest)} + Principal ${rupees(h.principal)}</span>` : ''}</td>
          <td>${h.direction === 'IN' ? 'In' : 'Out'}</td>
          <td style="text-align:right">${rupees(h.amount)}</td>
          <td>${escapeHtml(h.mode || '-')}</td>
          <td>${escapeHtml(h.reference || '-')}</td>
        </tr>`,
      )
      .join('');

    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Investors & Finance</title>
      <style>${REPORT_PDF_STYLES}</style></head><body>
      ${renderReportHeader('Investors & Finance Report')}
      <div class="body">
        <p style="font-size:12px;color:#6b7280;margin:0 0 12px">Payments in period: <strong style="color:#80011f">${escapeHtml(periodText)}</strong>. Balances are as of today.</p>
        <div class="summary">
          <div><div class="label">Total received</div><div class="value">${rupees(t.principalReceived)}</div><div style="font-size:10px;color:#6b7280">Bank ${rupees(t.fromBanks)} · Investors ${rupees(t.fromInvestors)}</div></div>
          <div><div class="label">Principal repaid</div><div class="value">${rupees(t.principalRepaid)}</div></div>
          <div><div class="label">Principal left</div><div class="value" style="color:#b91c1c">${rupees(t.principalLeft)}</div></div>
          <div><div class="label">Interest paid</div><div class="value">${rupees(t.interestPaid)}</div><div style="font-size:10px;color:#6b7280">Due now (incl. carried forward) ${rupees(t.dueNow)}</div></div>
        </div>
        <p style="font-size:11px;margin:4px 0 14px">In this period: received ${rupees(t.period.received)} · interest paid ${rupees(t.period.interestPaid)} · principal repaid ${rupees(t.period.principalRepaid)} · ${t.active} active, ${t.settled} settled.</p>
        <table><thead><tr><th>Name</th><th>Status</th><th style="text-align:right">Received</th><th style="text-align:right">Principal repaid</th><th style="text-align:right">Principal left</th><th style="text-align:right">Interest paid</th><th style="text-align:right">Interest left</th><th style="text-align:right">Due now</th></tr></thead>
        <tbody>${rowHtml || '<tr><td colspan="8" style="text-align:center;color:#6b7280;padding:16px">No investors or bank finance yet.</td></tr>'}</tbody></table>
        <h3 style="font-size:13px;margin:20px 0 8px;color:#80011f">Payment history</h3>
        <table><thead><tr><th>Date</th><th>Name</th><th>Entry</th><th>In/Out</th><th style="text-align:right">Amount</th><th>Mode</th><th>Ref No</th></tr></thead>
        <tbody>${historyHtml || '<tr><td colspan="7" style="text-align:center;color:#6b7280;padding:16px">No payments in this period.</td></tr>'}</tbody></table>
        ${renderGeneratedFooter(r.history.length, 'payment')}
      </div></body></html>`;
    return this.pdf.renderHtmlToPdf(html);
  }

  async generateStatementPdf(investorId: string): Promise<Buffer> {
    const inv = await this.findOne(investorId);
    const s = inv.summary;
    const bank = inv.kind === 'BANK';
    const rows = inv.transactions
      .map(
        (tx) => `<tr>
        <td>${ymd(tx.date)}</td>
        <td>${escapeHtml(tx.label)}${tx.split ? `<br/><span style="color:#6b7280;font-size:10px">Interest ${rupees(tx.split.interest)} + Principal ${rupees(tx.split.principal)}</span>` : ''}</td>
        <td style="text-align:right;font-weight:600">${rupees(tx.amount)}</td>
        <td>${escapeHtml(tx.paymentMode || '-')}</td>
        <td>${escapeHtml(tx.reference || '-')}</td>
        <td>${escapeHtml(tx.notes || '-')}</td>
      </tr>`,
      )
      .join('');
    const terms = bank
      ? `${inv.rateText} · EMI ${rupees(s.emi?.amount ?? 0)} × ${inv.tenureMonths ?? '-'} months${inv.emiStartDate ? ` from ${ymd(inv.emiStartDate)}` : ''}`
      : `${inv.rateText} on the principal left`;

    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Statement - ${escapeHtml(inv.name)}</title>
      <style>${REPORT_PDF_STYLES}
        .card { border:1px solid #e3e1d9; background:#faf9f6; border-radius:8px; padding:12px 16px; margin-bottom:16px; font-size:12px; display:grid; grid-template-columns:1fr 1fr; gap:6px; }
      </style></head><body>
      ${renderReportHeader(`${bank ? 'Bank Finance' : 'Investor'} Statement: ${inv.name}`)}
      <div class="body">
        <div class="card">
          <div><strong>Name:</strong> ${escapeHtml(inv.name)}</div>
          <div><strong>Status:</strong> ${inv.completed ? `Settled${inv.settledAt ? ` on ${ymd(inv.settledAt)}` : ''}` : 'Active'}</div>
          <div><strong>Terms:</strong> ${escapeHtml(terms)}</div>
          <div><strong>Started:</strong> ${ymd(inv.joinedDate)}</div>
          ${inv.phone ? `<div><strong>Phone:</strong> ${escapeHtml(inv.phone)}</div>` : ''}
          ${inv.bankDetails ? `<div><strong>Bank / UPI:</strong> ${escapeHtml(inv.bankDetails)}</div>` : ''}
        </div>
        <div class="summary">
          <div><div class="label">Principal received</div><div class="value">${rupees(s.principalReceived)}</div></div>
          <div><div class="label">Principal repaid</div><div class="value">${rupees(s.principalRepaid)}</div></div>
          <div><div class="label">Principal left</div><div class="value" style="color:#b91c1c">${rupees(s.principalLeft)}</div></div>
          <div><div class="label">Interest paid</div><div class="value">${rupees(s.interestPaid)}</div></div>
          <div><div class="label">Due now</div><div class="value" style="color:#b91c1c">${rupees(s.dueNow.total)}</div>${bank && s.dueNow.total > 0 ? `<div style="font-size:10px;color:#6b7280">Interest ${rupees(s.dueNow.interest)} + Principal ${rupees(s.dueNow.principal)}</div>` : ''}</div>
        </div>
        <h3 style="font-size:14px;margin:18px 0 8px;color:#80011f">Entries</h3>
        <table><thead><tr><th>Date</th><th>Entry</th><th style="text-align:right">Amount</th><th>Mode</th><th>Ref No</th><th>Notes</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="6" style="text-align:center;color:#6b7280;padding:16px">No entries yet.</td></tr>'}</tbody></table>
        ${renderGeneratedFooter(inv.transactions.length, 'entry')}
      </div></body></html>`;
    return this.pdf.renderHtmlToPdf(html);
  }
}
