import { escapeHtml, renderGeneratedFooter, renderReportHeader, REPORT_PDF_STYLES } from '../../common/utils/pdf-report.util';
import type { buildOverview } from './reports-overview';

type Overview = Awaited<ReturnType<typeof buildOverview>>;

const rupees = (n: number) => `₹${(Math.round(n * 100) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const ymd = (d: Date | string) => new Date(d).toISOString().slice(0, 10);
const right = 'style="text-align:right"';
const empty = (cols: number, text: string) => `<tr><td colspan="${cols}" style="text-align:center;color:#6b7280;padding:12px">${text}</td></tr>`;

function table(head: string[], rows: string[][], rightCols: number[], emptyText: string) {
  const th = head.map((h, i) => `<th${rightCols.includes(i) ? ` ${right}` : ''}>${h}</th>`).join('');
  const body = rows.length ? rows.map((r) => `<tr>${r.map((c, i) => `<td${rightCols.includes(i) ? ` ${right}` : ''}>${c}</td>`).join('')}</tr>`).join('') : empty(head.length, emptyText);
  return `<table><thead><tr>${th}</tr></thead><tbody>${body}</tbody></table>`;
}
const h3 = (t: string, sub?: string) => `<h3 style="font-size:13px;margin:18px 0 6px;color:#80011f">${t}${sub ? ` <span style="font-weight:400;color:#6b7280;font-size:11px">${sub}</span>` : ''}</h3>`;

/** The Business Reports page as a PDF, for the same period. Investor and bank money is not part of it. */
export function renderOverviewPdfHtml(d: Overview, periodText: string): string {
  const cards = `
    <div class="summary">
      <div><div class="label">Sales booked</div><div class="value">${rupees(d.sales.total)}</div><div style="font-size:10px;color:#6b7280">${d.sales.orders} orders · Retail ${rupees(d.sales.retail)} · Wholesale ${rupees(d.sales.wholesale)}</div></div>
      <div><div class="label">Money received</div><div class="value">${rupees(d.moneyIn.total)}</div><div style="font-size:10px;color:#6b7280">Customers ${rupees(d.moneyIn.retail)} · Shops ${rupees(d.moneyIn.wholesale)}</div></div>
      <div><div class="label">Money paid out</div><div class="value">${rupees(d.moneyOut.total)}</div><div style="font-size:10px;color:#6b7280">Suppliers ${rupees(d.moneyOut.suppliers)} · Workers ${rupees(d.moneyOut.workers)} · Expenses ${rupees(d.moneyOut.expenses)}</div></div>
      <div><div class="label">Cash left (in − out)</div><div class="value" style="color:${d.cashLeft < 0 ? '#b91c1c' : '#80011f'}">${rupees(d.cashLeft)}</div></div>
    </div>
    <div class="summary">
      <div><div class="label">Still to collect (today)</div><div class="value">${rupees(d.toCollect.total)}</div><div style="font-size:10px;color:#6b7280">Owed by ${d.toCollect.parties} customers/shops</div></div>
      <div><div class="label">Still to pay (today)</div><div class="value">${rupees(d.toPay.total)}</div><div style="font-size:10px;color:#6b7280">Suppliers ${rupees(d.toPay.suppliers)} · Workers ${rupees(d.toPay.workers)}</div></div>
      <div><div class="label">Production</div><div class="value">${d.production.pieces} pcs</div><div style="font-size:10px;color:#6b7280">Work value ${rupees(d.production.workValue)}</div></div>
      <div><div class="label">Average order</div><div class="value">${rupees(d.sales.averageOrder)}</div></div>
    </div>`;

  const trend = d.trend.filter((t) => t.sales || t.moneyIn || t.moneyOut);
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Business Report</title>
    <style>${REPORT_PDF_STYLES}</style></head><body>
    ${renderReportHeader('Business Report')}
    <div class="body">
      <p style="font-size:12px;color:#6b7280;margin:0 0 12px">Period: <strong style="color:#80011f">${escapeHtml(periodText)}</strong>. "Still to collect" and "Still to pay" are as of today. Investor and bank money is not included (see the Investors report).</p>
      ${cards}
      ${h3(`Sales and cash, ${d.period.bucket === 'day' ? 'day by day' : 'month by month'}`)}
      ${table(['Period', 'Sales booked', 'Money received', 'Money paid out'], trend.map((t) => [escapeHtml(t.period), rupees(t.sales), rupees(t.moneyIn), rupees(t.moneyOut)]), [1, 2, 3], 'No sales or payments in this period.')}
      ${h3('Who owes us money', `as of today · total ${rupees(d.toCollect.total)}`)}
      ${table(['Name', 'Type', 'Orders', 'Amount'], d.toCollect.top.map((r) => [escapeHtml(r.name), r.channel, String(r.orders), rupees(r.amount)]), [2, 3], 'Nobody owes us money.')}
      ${h3('What we still have to pay', `as of today · total ${rupees(d.toPay.total)}`)}
      ${table(['Name', 'Type', 'Amount'], d.toPay.top.map((r) => [escapeHtml(r.name), r.kind, rupees(r.amount)]), [2], 'Nothing to pay.')}
      ${h3('Where the money went', rupees(d.moneyOut.total))}
      ${table(['Paid for', 'Amount'], d.moneyOut.breakdown.map((r) => [escapeHtml(r.name), rupees(r.amount)]), [1], 'Nothing paid out in this period.')}
      ${h3('Best customers & shops')}
      ${table(['Name', 'Type', 'Orders', 'Sales'], d.topBuyers.map((r) => [escapeHtml(r.name), r.channel, String(r.orders), rupees(r.amount)]), [2, 3], 'No sales in this period.')}
      ${h3('Best-selling products')}
      ${table(['Product', 'Qty', 'Value'], d.topProducts.map((r) => [escapeHtml(r.name), String(r.qty), rupees(r.amount)]), [1, 2], 'No sales in this period.')}
      ${h3('Production by worker')}
      ${table(['Worker', 'Type', 'Pieces', 'Work value'], d.production.topWorkers.map((r) => [escapeHtml(r.name), escapeHtml(r.type), String(r.pieces), rupees(r.value)]), [2, 3], 'No work recorded in this period.')}
      ${h3('Orders in this period', `${d.orders.length} orders`)}
      ${table(
        ['Date', 'Type', 'Job / Order', 'Customer / Shop', 'Value', 'Received', 'Balance', 'Status'],
        d.orders.map((o) => [ymd(o.date), o.channel, escapeHtml(String(o.reference ?? '-')), escapeHtml(o.party), rupees(o.value), rupees(o.received), rupees(o.balance), escapeHtml(String(o.status).replace(/_/g, ' '))]),
        [4, 5, 6],
        'No orders in this period.',
      )}
      ${renderGeneratedFooter(d.orders.length, 'order')}
    </div></body></html>`;
  return html;
}
