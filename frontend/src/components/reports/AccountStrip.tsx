'use client';

import Link from 'next/link';
import useSWR from 'swr';
import { fetcher } from '@/lib/swr';
import { formatCurrency } from '@/lib/format';
import { useAuth } from '@/context/AuthContext';
import { PAYMENT_MODES } from '@/components/PaymentModeOptions';

// A strip on Customer Orders / Party Orders: money received this month in each
// account, and what is still to collect. Same numbers as Reports → Money In & Out.

type Entry = { direction: 'IN' | 'OUT'; kind: string; amount: number; mode: string };
type Data = { entries: Entry[]; toCollect: { rows: { kind: string; amount: number }[] } };

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function AccountStrip({ kind }: { kind: 'Customer' | 'Shop' }) {
  const { hasRole } = useAuth();
  const allowed = hasRole('SUPERADMIN');
  const now = new Date();
  const qs = `from=${iso(new Date(now.getFullYear(), now.getMonth(), 1))}&to=${iso(now)}`;
  const { data } = useSWR<Data>(allowed ? `/reports/money?${qs}` : null, fetcher);
  if (!allowed || !data) return null;

  const mine = data.entries.filter((e) => e.direction === 'IN' && e.kind === kind);
  const byMode = (m: string) => mine.filter((e) => e.mode === m).reduce((s, e) => s + e.amount, 0);
  const other = mine.filter((e) => !PAYMENT_MODES.includes(e.mode)).reduce((s, e) => s + e.amount, 0);
  const total = mine.reduce((s, e) => s + e.amount, 0);
  const pending = data.toCollect.rows.filter((r) => r.kind === kind);
  const toCollect = pending.reduce((s, r) => s + r.amount, 0);
  const who = kind === 'Customer' ? 'customers' : 'shops';

  const tiles: { label: string; value: number; sub: string; tone: string }[] = [
    { label: 'Received this month', value: total, sub: `${mine.length} payment${mine.length === 1 ? '' : 's'}`, tone: 'border-emerald-200 bg-emerald-50 text-emerald-800' },
    ...PAYMENT_MODES.map((m) => ({ label: m, value: byMode(m), sub: 'this month', tone: 'border-brand-100 bg-white text-brand-900' })),
    ...(other > 0 ? [{ label: 'Old modes', value: other, sub: 'GPAY, UPI, ...', tone: 'border-brand-100 bg-white text-brand-900' }] : []),
    { label: 'Still to collect', value: toCollect, sub: `${pending.length} ${who} · today`, tone: 'border-sky-200 bg-sky-50 text-sky-800' },
  ];

  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
      {tiles.map((t, i) => (
        <Link
          key={t.label}
          href="/reports#money"
          title="Open Reports → Money In & Out"
          style={{ animationDelay: `${i * 50}ms` }}
          className={`animate-money-rise rounded-xl border px-3 py-2 transition-all hover:-translate-y-0.5 hover:shadow-md ${t.tone}`}
        >
          <span className="block text-[11px] font-semibold uppercase tracking-wide opacity-80">{t.label}</span>
          <span className="block text-base font-bold tabular-nums">{formatCurrency(t.value)}</span>
          <span className="block text-[11px] opacity-70">{t.sub}</span>
        </Link>
      ))}
    </div>
  );
}
