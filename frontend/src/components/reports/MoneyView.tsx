'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import { fetcher } from '@/lib/swr';
import { formatCurrency, formatDate } from '@/lib/format';
import { Chip, type ChipColor } from '@/components/StatusBadge';
import { InlineLoader } from '@/components/PageLoader';
import { WhatsAppModal } from '@/components/WhatsAppModal';
import { useWhatsApp } from '@/hooks/useWhatsApp';
import { PAYMENT_MODES } from '@/components/PaymentModeOptions';
import { downloadPdf } from '@/lib/sharePdf';
import { toast } from '@/lib/toast';

// Reports → "Money In & Out": what came in and went out (by bank account / cash),
// and everyone we still have to collect from or pay. The four cards on top switch the view.

type Kind = 'Customer' | 'Shop' | 'Supplier' | 'Worker' | 'Expense';
type Entry = { id: string; date: string; direction: 'IN' | 'OUT'; kind: Kind; name: string; detail: string; amount: number; mode: string; link: string | null };
type Pending = { key: string; kind: Kind; name: string; amount: number; orders: number; phone: string | null; link: string; lastPayment: string | null };
type ModeRow = { mode: string; in: number; out: number; net: number; count: number };
type MoneyData = {
  totals: { in: number; out: number; net: number; inCustomers: number; inShops: number; outSuppliers: number; outWorkers: number; outExpenses: number; count: number };
  modes: ModeRow[];
  entries: Entry[];
  toCollect: { total: number; rows: Pending[] };
  toPay: { total: number; rows: Pending[] };
};
type View = 'ALL' | 'IN' | 'OUT' | 'COLLECT' | 'PAY';

const KIND_COLOR: Record<Kind, ChipColor> = { Customer: 'blue', Shop: 'darkGreen', Supplier: 'amber', Worker: 'gray', Expense: 'red' };
const PAGE = 40;

/** Counts up to the value when it changes, so new numbers are easy to notice. */
function useCountUp(value: number, ms = 700) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setShown(value);
      from.current = value;
      return;
    }
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - start) / ms);
      const eased = 1 - Math.pow(1 - k, 3);
      setShown(a + (value - a) * eased);
      if (k < 1) raf = requestAnimationFrame(tick);
      else from.current = value;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, ms]);
  return shown;
}

function BigCard({
  label,
  value,
  sub,
  tone,
  active,
  onClick,
  delay,
  icon,
}: {
  label: string;
  value: number;
  sub: string;
  tone: 'in' | 'out' | 'collect' | 'pay';
  active: boolean;
  onClick: () => void;
  delay: number;
  icon: string;
}) {
  const shown = useCountUp(value);
  const palette = {
    in: 'from-emerald-50 to-white border-emerald-200 text-emerald-800',
    out: 'from-rose-50 to-white border-rose-200 text-rose-800',
    collect: 'from-sky-50 to-white border-sky-200 text-sky-800',
    pay: 'from-amber-50 to-white border-amber-200 text-amber-800',
  }[tone];
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      style={{ animationDelay: `${delay}ms` }}
      className={`animate-money-rise group relative text-left rounded-2xl border bg-gradient-to-br p-4 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg ${palette} ${
        active ? 'ring-2 ring-brand-700 animate-money-glow' : ''
      }`}
    >
      <span className="flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-wide opacity-80">{label}</span>
        <span className="text-lg transition-transform duration-200 group-hover:scale-125" aria-hidden>
          {icon}
        </span>
      </span>
      <span className="mt-1 block text-2xl font-bold tabular-nums">{formatCurrency(Math.round(shown))}</span>
      <span className="mt-1 block text-xs opacity-80">{sub}</span>
      <span className="mt-2 block text-[11px] font-semibold text-brand-700 opacity-0 transition-opacity group-hover:opacity-100">
        {active ? 'Showing below ↓' : 'Click to view all →'}
      </span>
    </button>
  );
}

export function MoneyView({ range, periodLabel }: { range: { from: string; to: string }; periodLabel: string }) {
  const [view, setView] = useState<View>('ALL');
  const [mode, setMode] = useState('');
  const [search, setSearch] = useState('');
  const [shownCount, setShownCount] = useState(PAGE);
  const qs = new URLSearchParams({ ...(range.from ? { from: range.from } : {}), ...(range.to ? { to: range.to } : {}), ...(mode ? { mode } : {}) });
  const { data, isLoading } = useSWR<MoneyData>(`/reports/money?${qs}`, fetcher, { keepPreviousData: true });
  const { showModal, whatsappOptions, openWhatsApp, closeWhatsApp } = useWhatsApp();

  useEffect(() => setShownCount(PAGE), [view, mode, search, range.from, range.to]);

  // The four accounts first (even with nothing in this period), then any old mode names still in use.
  const modeRows = useMemo(() => {
    const got = new Map((data?.modes ?? []).map((m) => [m.mode, m]));
    const main = PAYMENT_MODES.map((m) => got.get(m) ?? { mode: m, in: 0, out: 0, net: 0, count: 0 });
    const old = (data?.modes ?? []).filter((m) => !PAYMENT_MODES.includes(m.mode));
    return { main, old };
  }, [data]);

  const q = search.trim().toUpperCase();
  const entries = useMemo(
    () =>
      (data?.entries ?? []).filter(
        (e) => (view === 'ALL' || (view === 'IN' ? e.direction === 'IN' : e.direction === 'OUT')) && (!q || `${e.name} ${e.detail} ${e.kind}`.toUpperCase().includes(q)),
      ),
    [data, view, q],
  );
  const pending = useMemo(() => {
    const rows = view === 'COLLECT' ? data?.toCollect.rows : view === 'PAY' ? data?.toPay.rows : [];
    return (rows ?? []).filter((r) => !q || `${r.name} ${r.kind}`.toUpperCase().includes(q));
  }, [data, view, q]);
  const maxPending = Math.max(1, ...pending.map((r) => r.amount));

  function remind(r: Pending) {
    const amount = formatCurrency(r.amount);
    const message =
      view === 'COLLECT'
        ? `Dear ${r.name},\n\nGreetings from *SSS Furniture*.\nThis is a gentle reminder that a balance of *${amount}* is pending${r.orders > 1 ? ` on ${r.orders} orders` : ''}.\n\nKindly arrange the payment at the earliest. Please ignore if already paid.\n\nThank you.`
        : `Dear ${r.name},\n\nGreetings from *SSS Furniture*.\nAs per our records, a balance of *${amount}* is payable to you.\n\nWe will arrange the payment. Please share your account statement if anything differs.\n\nThank you.`;
    // The balance statement PDF is attached automatically.
    openWhatsApp({
      recipientName: r.name,
      recipientPhone: r.phone ?? undefined,
      defaultMessage: message,
      pdfUrl: `/reports/statement-pdf?key=${encodeURIComponent(r.key)}`,
      pdfFilename: `Statement - ${r.name}.pdf`,
      autoAttachPdf: true,
    });
  }

  const [pdfBusy, setPdfBusy] = useState(false);
  async function downloadMoneyPdf() {
    setPdfBusy(true);
    try {
      const q = new URLSearchParams({ ...Object.fromEntries(qs), periodLabel });
      await downloadPdf(`/reports/money-pdf?${q}`, `Money_In_Out${range.from ? `_${range.from}` : ''}${range.to ? `_to_${range.to}` : ''}${mode ? `_${mode.replace(/\s+/g, '_')}` : ''}.pdf`);
      toast.success('PDF downloaded');
    } catch {
      toast.error('Failed to download the PDF');
    } finally {
      setPdfBusy(false);
    }
  }

  if (!data) return <InlineLoader />;
  const t = data.totals;
  const pick = (v: View) => setView((cur) => (cur === v ? 'ALL' : v));
  const isPending = view === 'COLLECT' || view === 'PAY';

  return (
    <div className="space-y-5">
      {/* Four cards: click one to see its full list below */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <BigCard
          label="Money In"
          icon="⬇️"
          tone="in"
          value={t.in}
          delay={0}
          active={view === 'IN'}
          onClick={() => pick('IN')}
          sub={`Customers ${formatCurrency(t.inCustomers)} · Shops ${formatCurrency(t.inShops)}`}
        />
        <BigCard
          label="Money Out"
          icon="⬆️"
          tone="out"
          value={t.out}
          delay={70}
          active={view === 'OUT'}
          onClick={() => pick('OUT')}
          sub={`Suppliers ${formatCurrency(t.outSuppliers)} · Workers ${formatCurrency(t.outWorkers)} · Expenses ${formatCurrency(t.outExpenses)}`}
        />
        <BigCard
          label="Still to Collect"
          icon="📥"
          tone="collect"
          value={data.toCollect.total}
          delay={140}
          active={view === 'COLLECT'}
          onClick={() => pick('COLLECT')}
          sub={`${data.toCollect.rows.length} customers / shops · as of today`}
        />
        <BigCard
          label="Still to Pay"
          icon="📤"
          tone="pay"
          value={data.toPay.total}
          delay={210}
          active={view === 'PAY'}
          onClick={() => pick('PAY')}
          sub={`${data.toPay.rows.length} suppliers / workers · as of today`}
        />
      </div>

      {/* Accounts: click one to see only that bank / cash */}
      <div className="card p-4 animate-money-rise" style={{ animationDelay: '260ms' }}>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h2 className="font-semibold text-brand-900">By account</h2>
            <p className="text-xs text-brand-500">
              {periodLabel} · Net {mode ? `in ${mode}` : 'all accounts'}:{' '}
              <strong className={t.net < 0 ? 'text-rose-700' : 'text-emerald-700'}>{formatCurrency(t.net)}</strong> (in − out)
            </p>
          </div>
          <div className="flex items-center gap-3">
            {mode && (
              <button type="button" className="text-xs font-semibold text-brand-700 hover:underline" onClick={() => setMode('')}>
                Show all accounts
              </button>
            )}
            <button type="button" className="btn-primary text-sm" onClick={downloadMoneyPdf} disabled={pdfBusy}>
              {pdfBusy ? 'Preparing...' : '⬇ Download PDF'}
            </button>
          </div>
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-2">
          <button
            type="button"
            onClick={() => setMode('')}
            aria-pressed={!mode}
            className={`rounded-xl border px-3 py-2 text-left transition-all hover:-translate-y-0.5 hover:shadow ${!mode ? 'border-brand-700 bg-brand-700 text-white' : 'border-brand-100 bg-white'}`}
          >
            <span className="block text-xs font-semibold uppercase tracking-wide">All accounts</span>
            <span className="block text-[11px] opacity-80">Everything together</span>
          </button>
          {modeRows.main.map((m) => (
            <button
              key={m.mode}
              type="button"
              onClick={() => setMode(mode === m.mode ? '' : m.mode)}
              aria-pressed={mode === m.mode}
              className={`rounded-xl border px-3 py-2 text-left transition-all hover:-translate-y-0.5 hover:shadow ${
                mode === m.mode ? 'border-brand-700 bg-brand-700 text-white' : 'border-brand-100 bg-white'
              }`}
            >
              <span className="block text-xs font-semibold uppercase tracking-wide">{m.mode}</span>
              <span className="block text-[11px] tabular-nums">
                <span className={mode === m.mode ? '' : 'text-emerald-700'}>↓ {formatCurrency(m.in)}</span> ·{' '}
                <span className={mode === m.mode ? '' : 'text-rose-700'}>↑ {formatCurrency(m.out)}</span>
              </span>
            </button>
          ))}
        </div>
        {modeRows.old.length > 0 && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-brand-500">Old mode names in this period:</span>
            {modeRows.old.map((m) => (
              <button
                key={m.mode}
                type="button"
                onClick={() => setMode(mode === m.mode ? '' : m.mode)}
                className={`rounded-full border px-2.5 py-0.5 text-[11px] transition-colors ${
                  mode === m.mode ? 'border-brand-700 bg-brand-700 text-white' : 'border-brand-100 bg-white text-brand-700 hover:border-brand-400'
                }`}
              >
                {m.mode} · ↓{formatCurrency(m.in)} ↑{formatCurrency(m.out)}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* The list for the chosen card */}
      <div className="card overflow-hidden animate-money-rise" style={{ animationDelay: '320ms' }}>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-brand-100 p-4">
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ['ALL', `All (${data.entries.length})`],
                ['IN', 'Money In'],
                ['OUT', 'Money Out'],
                ['COLLECT', `To Collect (${data.toCollect.rows.length})`],
                ['PAY', `To Pay (${data.toPay.rows.length})`],
              ] as [View, string][]
            ).map(([v, label]) => (
              <button
                key={v}
                type="button"
                onClick={() => setView(v)}
                aria-pressed={view === v}
                className={`rounded-full border px-3 py-1 text-sm font-medium transition-colors ${
                  view === v ? 'border-brand-700 bg-brand-700 text-white' : 'border-brand-100 bg-white text-brand-700 hover:bg-brand-50'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            {isLoading && <span className="text-xs text-ink-muted">Updating...</span>}
            <input className="input !py-1.5 w-56" placeholder="Search name..." value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search" />
          </div>
        </div>

        {isPending ? (
          <>
            <p className="px-4 pt-3 text-xs text-brand-500">
              {view === 'COLLECT' ? 'Everyone who still owes us, as of today' : 'Suppliers and workers we still have to pay, as of today'} · total{' '}
              <strong>{formatCurrency(pending.reduce((s, r) => s + r.amount, 0))}</strong>. Not affected by the period or account filter.
            </p>
            <ul className="divide-y divide-brand-50">
              {pending.length === 0 && <li className="p-8 text-center text-brand-400">{view === 'COLLECT' ? 'Nobody owes us money.' : 'Nothing to pay.'}</li>}
              {pending.slice(0, shownCount).map((r, i) => (
                <li key={r.key} className="animate-money-rise px-4 py-3 hover:bg-brand-50/60 transition-colors" style={{ animationDelay: `${Math.min(i, 12) * 30}ms` }}>
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2 font-semibold text-brand-900">
                        {r.name} <Chip color={KIND_COLOR[r.kind]} label={r.kind} />
                      </p>
                      <p className="text-xs text-brand-500">
                        {r.kind === 'Customer' || r.kind === 'Shop' ? `${r.orders} open order${r.orders === 1 ? '' : 's'}` : r.kind === 'Supplier' ? `${r.orders} purchases` : `${r.orders} work entries`}
                        {r.lastPayment ? ` · last payment ${formatDate(r.lastPayment)}` : ' · no payment yet'}
                        {r.phone ? ` · ${r.phone}` : ' · no phone saved'}
                      </p>
                      <div className="mt-1.5 h-1.5 w-full max-w-md overflow-hidden rounded-full bg-brand-50">
                        <div
                          className={`h-full rounded-full animate-money-bar ${view === 'COLLECT' ? 'bg-sky-600' : 'bg-amber-500'}`}
                          style={{ width: `${(r.amount / maxPending) * 100}%`, animationDelay: `${Math.min(i, 12) * 30 + 150}ms` }}
                        />
                      </div>
                    </div>
                    <p className={`text-lg font-bold tabular-nums ${view === 'COLLECT' ? 'text-sky-800' : 'text-amber-800'}`}>{formatCurrency(r.amount)}</p>
                    <div className="flex gap-1.5">
                      <Link href={r.link} className="btn-secondary text-xs">
                        Open
                      </Link>
                      <button type="button" className="btn-primary text-xs" onClick={() => remind(r)} title={r.phone ? `Send to ${r.phone}` : 'No phone saved - you can pick the chat'}>
                        WhatsApp
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
            {pending.length > shownCount && (
              <div className="p-3 text-center">
                <button type="button" className="btn-secondary text-sm" onClick={() => setShownCount((n) => n + PAGE)}>
                  Show more ({pending.length - shownCount} left)
                </button>
              </div>
            )}
          </>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="table-shell">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Name</th>
                    <th>Details</th>
                    <th>Account</th>
                    <th className="!text-right">In</th>
                    <th className="!text-right">Out</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {entries.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-brand-400">
                        No money {view === 'IN' ? 'received' : view === 'OUT' ? 'paid out' : 'in or out'} in this period{mode ? ` in ${mode}` : ''}.
                      </td>
                    </tr>
                  )}
                  {entries.slice(0, shownCount).map((e, i) => (
                    <tr key={e.id} className="animate-money-rise" style={{ animationDelay: `${Math.min(i, 12) * 25}ms` }}>
                      <td className="whitespace-nowrap">{formatDate(e.date)}</td>
                      <td>
                        <span className="flex flex-wrap items-center gap-1.5 font-medium text-brand-900">
                          {e.name} <Chip color={KIND_COLOR[e.kind]} label={e.kind} />
                        </span>
                      </td>
                      <td className="text-xs text-brand-600 max-w-[280px] truncate" title={e.detail}>
                        {e.detail || '-'}
                      </td>
                      <td className="whitespace-nowrap text-xs font-semibold">{e.mode}</td>
                      <td className="text-right whitespace-nowrap font-semibold text-emerald-700 tabular-nums">{e.direction === 'IN' ? formatCurrency(e.amount) : ''}</td>
                      <td className="text-right whitespace-nowrap font-semibold text-rose-700 tabular-nums">{e.direction === 'OUT' ? formatCurrency(e.amount) : ''}</td>
                      <td className="text-right">
                        {e.link && (
                          <Link href={e.link} className="text-xs font-semibold text-brand-700 hover:underline">
                            Open
                          </Link>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
                {entries.length > 0 && (
                  <tfoot>
                    <tr className="font-bold">
                      <td colSpan={4} className="text-right">
                        Total ({entries.length})
                      </td>
                      <td className="text-right text-emerald-700 tabular-nums">{formatCurrency(entries.filter((e) => e.direction === 'IN').reduce((s, e) => s + e.amount, 0))}</td>
                      <td className="text-right text-rose-700 tabular-nums">{formatCurrency(entries.filter((e) => e.direction === 'OUT').reduce((s, e) => s + e.amount, 0))}</td>
                      <td></td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
            {entries.length > shownCount && (
              <div className="p-3 text-center">
                <button type="button" className="btn-secondary text-sm" onClick={() => setShownCount((n) => n + PAGE)}>
                  Show more ({entries.length - shownCount} left)
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {showModal && whatsappOptions && (
        <WhatsAppModal
          onClose={closeWhatsApp}
          recipientInfo={{ name: whatsappOptions.recipientName, phone: whatsappOptions.recipientPhone }}
          defaultMessage={whatsappOptions.defaultMessage}
          pdfUrl={whatsappOptions.pdfUrl}
          pdfFilename={whatsappOptions.pdfFilename}
          autoAttachPdf={whatsappOptions.autoAttachPdf}
        />
      )}
    </div>
  );
}
