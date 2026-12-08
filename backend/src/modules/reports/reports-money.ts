import { PrismaService } from '../prisma/prisma.service';

// Reports → "Money In & Out": every rupee received and paid in the period, split by
// payment mode (bank account / cash), plus everyone who still owes us or whom we owe.
// Uses the same rules as the Business tab (reports-overview.ts) so the totals agree:
//   In  = customer + shop payments
//   Out = supplier payments + worker payments (not deductions) + active expenses
//   Still to collect / Still to pay = balances as of today, all dates.
// Investor and bank finance money is not part of it (it lives on the Investors page).
// Deactivated workers and shops are left out of the pending lists.

type Range = { gte?: Date; lte?: Date } | undefined;
const toRange = (from?: string, to?: string): Range =>
  !from && !to ? undefined : { gte: from ? new Date(`${from}T00:00:00.000Z`) : undefined, lte: to ? new Date(`${to}T23:59:59.999Z`) : undefined };

const round = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown) => Number(v ?? 0);
const norm = (s: string | null | undefined) => (s ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
/** A payment mode as one label: "SSS HDFC", "CASH"... blank shows as "NOT SET". */
export const modeLabel = (m: string | null | undefined) => norm(m) || 'NOT SET';

export type MoneyEntry = {
  id: string;
  date: Date;
  direction: 'IN' | 'OUT';
  kind: 'Customer' | 'Shop' | 'Supplier' | 'Worker' | 'Expense';
  name: string;
  detail: string;
  amount: number;
  mode: string;
  link: string | null;
};

export type PendingRow = {
  key: string;
  kind: 'Customer' | 'Shop' | 'Supplier' | 'Worker';
  name: string;
  amount: number;
  orders: number;
  phone: string | null;
  link: string;
  lastPayment: Date | null;
};

const firstPhone = (...p: (string | null | undefined)[]) => p.map((x) => (x ?? '').trim()).find(Boolean) ?? null;

export async function buildMoney(prisma: PrismaService, params: { from?: string; to?: string; mode?: string }) {
  const range = toRange(params.from, params.to);
  const wantMode = params.mode ? modeLabel(params.mode) : null;
  const notCancelled = { not: 'CANCELLED' as const };

  const [customerPays, partyPays, supplierPays, workerPays, expenses] = await Promise.all([
    prisma.customerOrderPayment.findMany({
      where: { date: range },
      select: { id: true, date: true, amount: true, mode: true, note: true, order: { select: { orderId: true, jobNumber: true, customerName: true } } },
    }),
    prisma.partyOrderPayment.findMany({
      where: { date: range },
      select: { id: true, date: true, amount: true, mode: true, note: true, order: { select: { jobNumber: true, shopName: true, shopId: true } } },
    }),
    prisma.supplierPayment.findMany({
      where: { date: range },
      select: { id: true, date: true, amount: true, mode: true, particulars: true, supplier: { select: { id: true, name: true } } },
    }),
    prisma.carpenterPayment.findMany({
      where: { date: range, paymentType: { not: 'DEDUCTION' } },
      select: { id: true, date: true, amount: true, mode: true, note: true, paymentType: true, carpenter: { select: { id: true, name: true } } },
    }),
    prisma.expense.findMany({
      where: { date: range, status: 'ACTIVE' },
      select: { id: true, date: true, amount: true, particulars: true, paymentMode: { select: { name: true } }, category: { select: { name: true } } },
    }),
  ]);

  const all: MoneyEntry[] = [
    ...customerPays.map((p) => ({
      id: `c-${p.id}`,
      date: p.date,
      direction: 'IN' as const,
      kind: 'Customer' as const,
      name: p.order.customerName,
      detail: [p.order.jobNumber ?? p.order.orderId, p.note].filter(Boolean).join(' · '),
      amount: num(p.amount),
      mode: modeLabel(p.mode),
      link: `/customer-orders?search=${encodeURIComponent(p.order.customerName)}`,
    })),
    ...partyPays.map((p) => ({
      id: `p-${p.id}`,
      date: p.date,
      direction: 'IN' as const,
      kind: 'Shop' as const,
      name: p.order.shopName,
      detail: [p.order.jobNumber, p.note].filter(Boolean).join(' · '),
      amount: num(p.amount),
      mode: modeLabel(p.mode),
      link: p.order.shopId ? `/party-orders/shop/${p.order.shopId}` : null,
    })),
    ...supplierPays.map((p) => ({
      id: `s-${p.id}`,
      date: p.date,
      direction: 'OUT' as const,
      kind: 'Supplier' as const,
      name: p.supplier.name,
      detail: p.particulars ?? '',
      amount: num(p.amount),
      mode: modeLabel(p.mode),
      link: `/suppliers/${p.supplier.id}`,
    })),
    ...workerPays.map((p) => ({
      id: `w-${p.id}`,
      date: p.date,
      direction: 'OUT' as const,
      kind: 'Worker' as const,
      name: p.carpenter.name,
      detail: [p.paymentType === 'ADVANCE' ? 'Advance' : 'Wages', p.note].filter(Boolean).join(' · '),
      amount: num(p.amount),
      mode: modeLabel(p.mode),
      link: `/carpenters/${p.carpenter.id}`,
    })),
    ...expenses.map((e) => ({
      id: `e-${e.id}`,
      date: e.date,
      direction: 'OUT' as const,
      kind: 'Expense' as const,
      name: e.category.name,
      detail: e.particulars,
      amount: num(e.amount),
      mode: modeLabel(e.paymentMode.name),
      link: '/expenses',
    })),
  ];

  // Per mode, for every mode used in the period (so the filter can show them all).
  const byMode = new Map<string, { mode: string; in: number; out: number; count: number }>();
  for (const e of all) {
    const cur = byMode.get(e.mode) ?? { mode: e.mode, in: 0, out: 0, count: 0 };
    if (e.direction === 'IN') cur.in += e.amount;
    else cur.out += e.amount;
    cur.count++;
    byMode.set(e.mode, cur);
  }
  const modes = [...byMode.values()]
    .map((m) => ({ ...m, in: round(m.in), out: round(m.out), net: round(m.in - m.out) }))
    .sort((a, b) => b.in + b.out - (a.in + a.out));

  const entries = (wantMode ? all.filter((e) => e.mode === wantMode) : all).sort((a, b) => b.date.getTime() - a.date.getTime());
  const sum = (d: 'IN' | 'OUT', k?: MoneyEntry['kind']) => round(entries.filter((e) => e.direction === d && (!k || e.kind === k)).reduce((t, e) => t + e.amount, 0));
  const totals = {
    in: sum('IN'),
    out: sum('OUT'),
    net: round(sum('IN') - sum('OUT')),
    inCustomers: sum('IN', 'Customer'),
    inShops: sum('IN', 'Shop'),
    outSuppliers: sum('OUT', 'Supplier'),
    outWorkers: sum('OUT', 'Worker'),
    outExpenses: sum('OUT', 'Expense'),
    count: entries.length,
  };

  // ---- still to collect / still to pay, as of today (all dates)
  const [openCustomer, openParty, suppliers, carpenters] = await Promise.all([
    prisma.customerOrder.findMany({
      where: { deliveryStatus: notCancelled },
      select: { customerName: true, phone: true, whatsapp: true, orderValue: true, orderDate: true, payments: { select: { amount: true, date: true } } },
    }),
    prisma.partyOrder.findMany({
      where: { deliveryStatus: notCancelled },
      select: { shopName: true, shopId: true, phone: true, shop: { select: { whatsapp: true, isActive: true } }, totalAmount: true, payments: { select: { amount: true, date: true } } },
    }),
    prisma.supplier.findMany({ select: { id: true, name: true, phone: true, purchases: { select: { value: true } }, payments: { select: { amount: true, date: true } } } }),
    prisma.carpenter.findMany({ where: { isActive: true }, select: { id: true, name: true, phone: true, workItems: { select: { total: true } }, payments: { select: { amount: true, date: true } } } }),
  ]);

  const latest = (dates: Date[], cur: Date | null) => dates.reduce<Date | null>((m, d) => (!m || d > m ? d : m), cur);
  const owed = new Map<string, PendingRow>();
  for (const o of openCustomer) {
    const due = num(o.orderValue) - o.payments.reduce((s, p) => s + num(p.amount), 0);
    if (due <= 0.5) continue;
    const k = `C|${norm(o.customerName)}`;
    const cur = owed.get(k) ?? {
      key: k,
      kind: 'Customer' as const,
      name: o.customerName.trim(),
      amount: 0,
      orders: 0,
      phone: null,
      link: `/customer-orders?search=${encodeURIComponent(o.customerName.trim())}`,
      lastPayment: null,
    };
    cur.amount += due;
    cur.orders += 1;
    cur.phone = cur.phone ?? firstPhone(o.whatsapp, o.phone);
    cur.lastPayment = latest(o.payments.map((p) => p.date), cur.lastPayment);
    owed.set(k, cur);
  }
  for (const o of openParty) {
    if (o.shop && !o.shop.isActive) continue; // deactivated shops are not listed
    const due = num(o.totalAmount) - o.payments.reduce((s, p) => s + num(p.amount), 0);
    if (due <= 0.5) continue;
    const k = o.shopId ? `S|${o.shopId}` : `S|${norm(o.shopName)}`;
    const cur = owed.get(k) ?? {
      key: k,
      kind: 'Shop' as const,
      name: o.shopName.trim(),
      amount: 0,
      orders: 0,
      phone: null,
      link: o.shopId ? `/party-orders/shop/${o.shopId}` : '/party-orders',
      lastPayment: null,
    };
    cur.amount += due;
    cur.orders += 1;
    cur.phone = cur.phone ?? firstPhone(o.shop?.whatsapp, o.phone);
    cur.lastPayment = latest(o.payments.map((p) => p.date), cur.lastPayment);
    owed.set(k, cur);
  }
  const toCollect = [...owed.values()].map((r) => ({ ...r, amount: round(r.amount) })).sort((a, b) => b.amount - a.amount);

  const toPay: PendingRow[] = [
    ...suppliers.map((s) => ({
      key: `SU|${s.id}`,
      kind: 'Supplier' as const,
      name: s.name.trim(),
      amount: round(s.purchases.reduce((t, p) => t + num(p.value), 0) - s.payments.reduce((t, p) => t + num(p.amount), 0)),
      orders: s.purchases.length,
      phone: firstPhone(s.phone),
      link: `/suppliers/${s.id}`,
      lastPayment: latest(s.payments.map((p) => p.date), null),
    })),
    // Same rule as the worker page: work value - payments (deductions count too).
    ...carpenters.map((c) => ({
      key: `W|${c.id}`,
      kind: 'Worker' as const,
      name: c.name,
      amount: round(c.workItems.reduce((t, w) => t + num(w.total), 0) - c.payments.reduce((t, p) => t + num(p.amount), 0)),
      orders: c.workItems.length,
      phone: firstPhone(c.phone),
      link: `/carpenters/${c.id}`,
      lastPayment: latest(c.payments.map((p) => p.date), null),
    })),
  ]
    .filter((r) => r.amount > 0.5)
    .sort((a, b) => b.amount - a.amount);

  return {
    period: { from: params.from ?? null, to: params.to ?? null, mode: wantMode },
    totals,
    modes,
    entries,
    toCollect: { total: round(toCollect.reduce((t, r) => t + r.amount, 0)), rows: toCollect },
    toPay: { total: round(toPay.reduce((t, r) => t + r.amount, 0)), rows: toPay },
  };
}
