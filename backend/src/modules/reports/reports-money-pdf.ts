import { NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { escapeHtml } from '../../common/utils/pdf-report.util';
import type { buildMoney } from './reports-money';

// PDFs for Reports → Money In & Out:
//   renderMoneyPdfHtml  - the whole tab for a period (and account), for printing or sharing
//   buildStatementHtml  - one person's balance statement, attached to the WhatsApp reminder

type Money = Awaited<ReturnType<typeof buildMoney>>;

const num = (v: unknown) => Number(v ?? 0);
const round = (n: number) => Math.round(n * 100) / 100;
const rupees = (n: number) => `₹${round(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const day = (d: Date | string | null | undefined) =>
  d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '-';
const e = (s: unknown) => escapeHtml(String(s ?? ''));

// One look for both PDFs: brand maroon, soft colour cards, clear tables.
const STYLES = `
  * { box-sizing: border-box; }
  body { font-family: 'Noto Sans', Arial, Helvetica, sans-serif; color: #1f2933; margin: 0; font-size: 11.5px; }
  .top { background: linear-gradient(120deg, #5c0016 0%, #80011f 55%, #a3123a 100%); color: #fff; padding: 22px 28px 20px; position: relative; overflow: hidden; }
  .top:after { content: ''; position: absolute; right: -60px; top: -60px; width: 220px; height: 220px; border-radius: 50%; background: rgba(255,255,255,0.07); }
  .top .brand { font-size: 11px; letter-spacing: 2px; text-transform: uppercase; color: #f5c2c9; }
  .top h1 { margin: 4px 0 2px; font-size: 22px; }
  .top .sub { font-size: 12px; color: #fde2e7; }
  .wrap { padding: 20px 28px 28px; }
  .cards { display: flex; gap: 12px; margin: 0 0 18px; }
  .card { flex: 1; border-radius: 12px; padding: 12px 14px; border: 1px solid; }
  .card .l { font-size: 9.5px; text-transform: uppercase; letter-spacing: 0.8px; font-weight: 700; opacity: 0.85; }
  .card .v { font-size: 18px; font-weight: 800; margin-top: 3px; }
  .card .s { font-size: 9.5px; margin-top: 3px; opacity: 0.85; }
  .in { background: #ecfdf3; border-color: #a7f3d0; color: #065f46; }
  .out { background: #fff1f2; border-color: #fecdd3; color: #9f1239; }
  .collect { background: #eff6ff; border-color: #bfdbfe; color: #1e40af; }
  .pay { background: #fffbeb; border-color: #fde68a; color: #92400e; }
  .net { background: #faf5f0; border-color: #e7d9c9; color: #5c0016; }
  h2 { font-size: 13.5px; color: #80011f; margin: 20px 0 8px; padding-left: 9px; border-left: 4px solid #80011f; }
  h2 small { font-weight: 400; color: #6b7280; font-size: 10.5px; margin-left: 6px; }
  table { width: 100%; border-collapse: collapse; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; }
  th { background: #f6f1ea; color: #5c0016; text-align: left; padding: 7px 8px; font-size: 10px; text-transform: uppercase; letter-spacing: 0.4px; border-bottom: 2px solid #e7d9c9; }
  td { padding: 6px 8px; border-bottom: 1px solid #f0ebe3; vertical-align: top; }
  tbody tr:nth-child(even) td { background: #fcfaf7; }
  .r { text-align: right; white-space: nowrap; }
  .g { color: #047857; font-weight: 700; }
  .red { color: #be123c; font-weight: 700; }
  .muted { color: #6b7280; font-size: 10px; }
  .pill { display: inline-block; padding: 1px 7px; border-radius: 999px; font-size: 9.5px; font-weight: 700; background: #f3e8ea; color: #80011f; }
  .bar { height: 6px; background: #f0ebe3; border-radius: 99px; overflow: hidden; margin-top: 4px; }
  .bar > i { display: block; height: 100%; border-radius: 99px; }
  tfoot td { font-weight: 800; background: #f6f1ea !important; border-top: 2px solid #e7d9c9; }
  .note { font-size: 10px; color: #6b7280; margin: 0 0 12px; }
  .foot { margin-top: 22px; padding-top: 10px; border-top: 1px dashed #e7d9c9; font-size: 9.5px; color: #9ca3af; display: flex; justify-content: space-between; }
  .due { border-radius: 14px; padding: 16px 18px; background: linear-gradient(120deg, #fff1f2, #ffffff); border: 1px solid #fecdd3; display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px; }
  .due .v { font-size: 26px; font-weight: 800; color: #9f1239; }
  .due.pay { background: linear-gradient(120deg, #fffbeb, #ffffff); border-color: #fde68a; }
  .due.pay .v { color: #92400e; }
  .to { font-size: 12px; margin-bottom: 14px; }
  .to b { font-size: 14px; color: #5c0016; }
`;

const page = (title: string, sub: string, body: string, footLeft: string) => `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${e(title)}</title><style>${STYLES}</style></head><body>
  <div class="top"><div class="brand">SSS Furniture</div><h1>${e(title)}</h1><div class="sub">${sub}</div></div>
  <div class="wrap">${body}
    <div class="foot"><span>${footLeft}</span><span>Generated ${e(new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }))}</span></div>
  </div></body></html>`;

const table = (head: [string, boolean?][], rows: string[][], empty: string, foot?: string[]) => {
  const th = head.map(([h, right]) => `<th${right ? ' class="r"' : ''}>${h}</th>`).join('');
  const body = rows.length
    ? rows.map((r) => `<tr>${r.map((c, i) => `<td${head[i]?.[1] ? ' class="r"' : ''}>${c}</td>`).join('')}</tr>`).join('')
    : `<tr><td colspan="${head.length}" style="text-align:center;color:#9ca3af;padding:14px">${empty}</td></tr>`;
  const tf = foot && rows.length ? `<tfoot><tr>${foot.map((c, i) => `<td${head[i]?.[1] ? ' class="r"' : ''}>${c}</td>`).join('')}</tr></tfoot>` : '';
  return `<table><thead><tr>${th}</tr></thead><tbody>${body}</tbody>${tf}</table>`;
};

/** The whole Money In & Out tab as one PDF. */
export function renderMoneyPdfHtml(d: Money, periodText: string) {
  const t = d.totals;
  const account = d.period.mode ? `Account: <b>${e(d.period.mode)}</b>` : 'All accounts';
  const maxMode = Math.max(1, ...d.modes.map((m) => Math.max(m.in, m.out)));
  const cards = `<div class="cards">
      <div class="card in"><div class="l">Money in</div><div class="v">${rupees(t.in)}</div><div class="s">Customers ${rupees(t.inCustomers)} · Shops ${rupees(t.inShops)}</div></div>
      <div class="card out"><div class="l">Money out</div><div class="v">${rupees(t.out)}</div><div class="s">Suppliers ${rupees(t.outSuppliers)} · Workers ${rupees(t.outWorkers)} · Expenses ${rupees(t.outExpenses)}</div></div>
      <div class="card net"><div class="l">Net (in − out)</div><div class="v" style="color:${t.net < 0 ? '#be123c' : '#047857'}">${rupees(t.net)}</div><div class="s">${t.count} entries</div></div>
    </div>
    <div class="cards">
      <div class="card collect"><div class="l">Still to collect · today</div><div class="v">${rupees(d.toCollect.total)}</div><div class="s">${d.toCollect.rows.length} customers / shops</div></div>
      <div class="card pay"><div class="l">Still to pay · today</div><div class="v">${rupees(d.toPay.total)}</div><div class="s">${d.toPay.rows.length} suppliers / workers</div></div>
    </div>`;

  const byAccount = table(
    [['Account'], ['Money in', true], ['Money out', true], ['Net', true], ['Entries', true]],
    d.modes.map((m) => [
      `<b>${e(m.mode)}</b><div class="bar"><i style="width:${(m.in / maxMode) * 100}%;background:#10b981"></i></div><div class="bar"><i style="width:${(m.out / maxMode) * 100}%;background:#f43f5e"></i></div>`,
      `<span class="g">${rupees(m.in)}</span>`,
      `<span class="red">${rupees(m.out)}</span>`,
      `<b style="color:${m.net < 0 ? '#be123c' : '#047857'}">${rupees(m.net)}</b>`,
      String(m.count),
    ]),
    'No money in or out in this period.',
    ['Total', rupees(d.modes.reduce((s, m) => s + m.in, 0)), rupees(d.modes.reduce((s, m) => s + m.out, 0)), rupees(d.modes.reduce((s, m) => s + m.net, 0)), String(d.modes.reduce((s, m) => s + m.count, 0))],
  );

  const pending = (rows: Money['toCollect']['rows'], color: string) => {
    const max = Math.max(1, ...rows.map((r) => r.amount));
    return table(
      [['Name'], ['Type'], ['Phone'], ['Last payment'], ['Balance', true]],
      rows.map((r) => [
        `<b>${e(r.name)}</b><div class="bar"><i style="width:${(r.amount / max) * 100}%;background:${color}"></i></div>`,
        `<span class="pill">${e(r.kind)}</span>`,
        e(r.phone ?? '-'),
        day(r.lastPayment),
        `<b>${rupees(r.amount)}</b>`,
      ]),
      'Nothing pending.',
      ['Total', '', '', '', rupees(rows.reduce((s, r) => s + r.amount, 0))],
    );
  };

  const entries = table(
    [['Date'], ['Name'], ['Details'], ['Account'], ['In', true], ['Out', true]],
    d.entries.map((x) => [
      day(x.date),
      `<b>${e(x.name)}</b> <span class="pill">${e(x.kind)}</span>`,
      `<span class="muted">${e(x.detail || '-')}</span>`,
      e(x.mode),
      x.direction === 'IN' ? `<span class="g">${rupees(x.amount)}</span>` : '',
      x.direction === 'OUT' ? `<span class="red">${rupees(x.amount)}</span>` : '',
    ]),
    'No money in or out in this period.',
    ['', '', '', 'Total', rupees(t.in), rupees(t.out)],
  );

  const body = `${cards}
    <h2>By account <small>${e(periodText)}</small></h2>${byAccount}
    <h2>Still to collect <small>everyone who owes us, as of today</small></h2>${pending(d.toCollect.rows, '#3b82f6')}
    <h2>Still to pay <small>suppliers and workers, as of today</small></h2>${pending(d.toPay.rows, '#f59e0b')}
    <h2>Every entry <small>${e(periodText)} · ${d.period.mode ? e(d.period.mode) : 'all accounts'}</small></h2>${entries}`;
  return page('Money In & Out', `${e(periodText)} &nbsp;·&nbsp; ${account}`, body, 'Investor and bank finance money is not included (see the Investors report).');
}

/** One person's balance statement (customer, shop, supplier or worker), for the WhatsApp reminder. */
export async function buildStatementHtml(prisma: PrismaService, key: string) {
  const [kind, ...rest] = key.split('|');
  const ref = rest.join('|');
  const today = day(new Date());

  if (kind === 'C' || kind === 'S') {
    // A shop key holds the shop id (or the name, for old orders without a shop record).
    const shopById = kind === 'S' ? await prisma.shop.findUnique({ where: { id: ref }, select: { id: true } }) : null;
    const where = kind === 'C' ? { customerName: ref } : shopById ? { shopId: ref } : { shopName: ref };
    const orders =
      kind === 'C'
        ? (
            await prisma.customerOrder.findMany({
              where: { ...where, deliveryStatus: { not: 'CANCELLED' } } as never,
              select: { id: true, orderId: true, jobNumber: true, orderDate: true, product: true, orderValue: true, customerName: true, phone: true, whatsapp: true, payments: { select: { date: true, amount: true, mode: true } } },
              orderBy: { orderDate: 'asc' },
            })
          ).map((o) => ({ ref: o.jobNumber ?? o.orderId, date: o.orderDate, item: o.product, value: num(o.orderValue), payments: o.payments, name: o.customerName, phone: o.whatsapp || o.phone }))
        : (
            await prisma.partyOrder.findMany({
              where: { ...where, deliveryStatus: { not: 'CANCELLED' } } as never,
              select: { jobNumber: true, orderDate: true, model: true, totalAmount: true, shopName: true, phone: true, items: { select: { productName: true } }, payments: { select: { date: true, amount: true, mode: true } } },
              orderBy: { orderDate: 'asc' },
            })
          ).map((o) => ({ ref: o.jobNumber ?? '-', date: o.orderDate, item: o.items.map((i) => i.productName).filter(Boolean).join(', ') || o.model || '-', value: num(o.totalAmount), payments: o.payments, name: o.shopName, phone: o.phone }));
    // A customer is grouped by name in Reports, so match the name the same way (case and spaces).
    const norm = (s: string) => s.trim().toUpperCase().replace(/\s+/g, ' ');
    const list = kind === 'C' ? orders.filter((o) => norm(o.name) === norm(ref)) : orders;
    if (!list.length) throw new NotFoundException('No orders found for this statement');
    const rows = list
      .map((o) => {
        const paid = o.payments.reduce((s, p) => s + num(p.amount), 0);
        return { ...o, paid, balance: round(o.value - paid) };
      })
      .filter((o) => o.balance > 0.5);
    const due = round(rows.reduce((s, o) => s + o.balance, 0));
    const pays = list.flatMap((o) => o.payments.map((p) => ({ ...p, ref: o.ref }))).sort((a, b) => b.date.getTime() - a.date.getTime()).slice(0, 15);
    const name = list[0].name;
    const body = `
      <div class="to">To: <b>${e(name)}</b>${list[0].phone ? ` &nbsp;·&nbsp; ${e(list[0].phone)}` : ''}<br/><span class="muted">Statement as of ${today}</span></div>
      <div class="due"><div><div class="muted" style="text-transform:uppercase;letter-spacing:1px;font-weight:700">Balance due</div><div class="v">${rupees(due)}</div></div>
        <div class="muted" style="text-align:right">${rows.length} open order${rows.length === 1 ? '' : 's'}<br/>Kindly arrange the payment.</div></div>
      <h2>Open orders</h2>
      ${table(
        [['Date'], ['Job / Order'], ['Item'], ['Order value', true], ['Paid', true], ['Balance', true]],
        rows.map((o) => [day(o.date), e(o.ref), `<span class="muted">${e(o.item)}</span>`, rupees(o.value), `<span class="g">${rupees(o.paid)}</span>`, `<b class="red">${rupees(o.balance)}</b>`]),
        'No balance pending.',
        ['', '', 'Total', rupees(rows.reduce((s, o) => s + o.value, 0)), rupees(rows.reduce((s, o) => s + o.paid, 0)), rupees(due)],
      )}
      <h2>Recent payments received <small>thank you</small></h2>
      ${table([['Date'], ['Job / Order'], ['Mode'], ['Amount', true]], pays.map((p) => [day(p.date), e(p.ref), e(p.mode ?? '-'), `<span class="g">${rupees(num(p.amount))}</span>`]), 'No payments yet.')}`;
    return { html: page('Balance Statement', `${kind === 'C' ? 'Customer' : 'Shop'} · as of ${today}`, body, 'Please ignore if already paid. For any difference, contact SSS Furniture.'), name, due };
  }

  if (kind === 'SU') {
    const s = await prisma.supplier.findUnique({
      where: { id: ref },
      select: { name: true, phone: true, purchases: { select: { date: true, value: true, particulars: true } }, payments: { select: { date: true, amount: true, mode: true, voucherNo: true } } },
    });
    if (!s) throw new NotFoundException('Supplier not found');
    const bought = s.purchases.reduce((t, p) => t + num(p.value), 0);
    const paid = s.payments.reduce((t, p) => t + num(p.amount), 0);
    const due = round(bought - paid);
    const recentBuys = [...s.purchases].sort((a, b) => b.date.getTime() - a.date.getTime()).slice(0, 15);
    const recentPays = [...s.payments].sort((a, b) => b.date.getTime() - a.date.getTime()).slice(0, 15);
    const body = `
      <div class="to">To: <b>${e(s.name)}</b>${s.phone ? ` &nbsp;·&nbsp; ${e(s.phone)}` : ''}<br/><span class="muted">Statement as of ${today}</span></div>
      <div class="due pay"><div><div class="muted" style="text-transform:uppercase;letter-spacing:1px;font-weight:700">Balance payable to you</div><div class="v">${rupees(due)}</div></div>
        <div class="muted" style="text-align:right">Purchases ${rupees(bought)}<br/>Paid ${rupees(paid)}</div></div>
      <h2>Recent purchases</h2>
      ${table([['Date'], ['Particulars'], ['Value', true]], recentBuys.map((p) => [day(p.date), `<span class="muted">${e(p.particulars || '-')}</span>`, rupees(num(p.value))]), 'No purchases.')}
      <h2>Recent payments</h2>
      ${table([['Date'], ['Voucher'], ['Mode'], ['Amount', true]], recentPays.map((p) => [day(p.date), e(p.voucherNo ?? '-'), e(p.mode ?? '-'), `<span class="g">${rupees(num(p.amount))}</span>`]), 'No payments yet.')}`;
    return { html: page('Account Statement', `Supplier · as of ${today}`, body, 'Please share your statement if anything differs.'), name: s.name, due };
  }

  if (kind === 'W') {
    const c = await prisma.carpenter.findUnique({
      where: { id: ref },
      select: { name: true, phone: true, workItems: { select: { workDate: true, total: true, quantity: true, stage: true, productName: true } }, payments: { select: { date: true, amount: true, mode: true, paymentType: true } } },
    });
    if (!c) throw new NotFoundException('Worker not found');
    const work = c.workItems.reduce((t, w) => t + num(w.total), 0);
    const paid = c.payments.reduce((t, p) => t + num(p.amount), 0);
    const due = round(work - paid);
    const recentWork = [...c.workItems].sort((a, b) => b.workDate.getTime() - a.workDate.getTime()).slice(0, 15);
    const recentPays = [...c.payments].sort((a, b) => b.date.getTime() - a.date.getTime()).slice(0, 15);
    const body = `
      <div class="to">To: <b>${e(c.name)}</b>${c.phone ? ` &nbsp;·&nbsp; ${e(c.phone)}` : ''}<br/><span class="muted">Statement as of ${today}</span></div>
      <div class="due pay"><div><div class="muted" style="text-transform:uppercase;letter-spacing:1px;font-weight:700">Balance payable to you</div><div class="v">${rupees(due)}</div></div>
        <div class="muted" style="text-align:right">Work value ${rupees(work)}<br/>Paid ${rupees(paid)}</div></div>
      <h2>Recent work</h2>
      ${table([['Date'], ['Work'], ['Qty', true], ['Value', true]], recentWork.map((w) => [day(w.workDate), `<span class="muted">${e([w.productName, String(w.stage ?? '').replace(/_/g, ' ')].filter(Boolean).join(' · ') || '-')}</span>`, String(w.quantity ?? 1), rupees(num(w.total))]), 'No work recorded.')}
      <h2>Recent payments</h2>
      ${table([['Date'], ['Type'], ['Mode'], ['Amount', true]], recentPays.map((p) => [day(p.date), e(p.paymentType), e(p.mode ?? '-'), `<span class="g">${rupees(num(p.amount))}</span>`]), 'No payments yet.')}`;
    return { html: page('Work Statement', `Worker · as of ${today}`, body, 'Please contact SSS Furniture if anything differs.'), name: c.name, due };
  }

  throw new NotFoundException('Unknown statement');
}
