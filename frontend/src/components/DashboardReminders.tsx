'use client';

import Link from 'next/link';
import useSWR from 'swr';
import { AlarmClock, ArrowDownLeft, ArrowUpRight, BellRing, CalendarClock, CheckCircle2, ChevronRight, Landmark, type LucideIcon } from 'lucide-react';
import { fetcher } from '@/lib/swr';
import { formatCurrency } from '@/lib/format';
import { useAuth } from '@/context/AuthContext';
import type { AppNotification, Investor } from '@/types';

type Pending = { key: string; kind: string; name: string; amount: number; orders: number; link: string };
type MoneyData = { toCollect: { total: number; rows: Pending[] }; toPay: { total: number; rows: Pending[] } };

type Tone = 'red' | 'amber' | 'blue' | 'violet' | 'slate';
type Reminder = { id: string; tone: Tone; icon: LucideIcon; title: string; detail: string; amount?: number; href: string; rank: number };

const TONES: Record<Tone, { tile: string; chip: string }> = {
  red: { tile: 'from-red-500 to-red-700', chip: 'bg-red-50 text-red-700 ring-red-600/15' },
  amber: { tile: 'from-amber-400 to-amber-600', chip: 'bg-amber-50 text-amber-800 ring-amber-600/15' },
  blue: { tile: 'from-sky-500 to-blue-700', chip: 'bg-sky-50 text-sky-800 ring-sky-600/15' },
  violet: { tile: 'from-violet-500 to-violet-700', chip: 'bg-violet-50 text-violet-800 ring-violet-600/15' },
  slate: { tile: 'from-slate-500 to-slate-700', chip: 'bg-slate-100 text-slate-700 ring-slate-500/15' },
};
const TONE_LABEL: Record<Tone, string> = { red: 'Overdue', amber: 'Due soon', blue: 'To collect', violet: 'To pay', slate: 'Alert' };

const DAY = 86400000;
const fmtDate = (s: string) => new Date(s).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });

/** Reminders at the top of the Dashboard: dues, EMIs, money to collect / pay, unread alerts. */
export function DashboardReminders() {
  const { hasRole } = useAuth();
  const boss = hasRole('SUPERADMIN');
  const { data: investors } = useSWR<Investor[]>(boss ? '/investors' : null, fetcher);
  const { data: money } = useSWR<MoneyData>(boss ? '/reports/money' : null, fetcher);
  const { data: alerts } = useSWR<AppNotification[]>('/notifications', fetcher);

  const items: Reminder[] = [];
  const now = Date.now();

  for (const inv of investors ?? []) {
    if (inv.status !== 'ACTIVE' || inv.completed) continue;
    const s = inv.summary;
    const bank = inv.kind === 'BANK';
    if (s.dueNow.total > 0.5) {
      const behind = s.emi?.overdue ?? 0;
      items.push({
        id: `inv-${inv.id}`,
        tone: 'red',
        icon: Landmark,
        title: bank ? `${inv.name} EMI due` : `${inv.name} interest due`,
        detail: behind > 1 ? `${behind} months behind` : bank ? 'EMI date has passed' : 'Interest for this month',
        amount: s.dueNow.total,
        href: '/investors',
        rank: 0,
      });
    } else if (s.emi?.nextDate) {
      const days = Math.ceil((new Date(s.emi.nextDate).getTime() - now) / DAY);
      if (days >= 0 && days <= 7) {
        items.push({
          id: `emi-${inv.id}`,
          tone: 'amber',
          icon: CalendarClock,
          title: `${inv.name} EMI on ${fmtDate(s.emi.nextDate)}`,
          detail: days === 0 ? 'Due today' : `In ${days} day${days === 1 ? '' : 's'}`,
          amount: s.emi.amount,
          href: '/investors',
          rank: 1,
        });
      }
    }
  }

  for (const r of (money?.toCollect.rows ?? []).slice(0, 3)) {
    items.push({ id: `c-${r.key}`, tone: 'blue', icon: ArrowDownLeft, title: `Collect from ${r.name}`, detail: `${r.kind} · ${r.orders} open order${r.orders === 1 ? '' : 's'}`, amount: r.amount, href: r.link, rank: 2 });
  }
  for (const r of (money?.toPay.rows ?? []).slice(0, 3)) {
    items.push({ id: `p-${r.key}`, tone: 'violet', icon: ArrowUpRight, title: `Pay ${r.name}`, detail: r.kind, amount: r.amount, href: r.link, rank: 3 });
  }
  for (const a of (alerts ?? []).filter((n) => !n.isRead).slice(0, 3)) {
    items.push({ id: `n-${a.id}`, tone: 'slate', icon: BellRing, title: a.title, detail: a.message, href: '#', rank: 4 });
  }
  items.sort((a, b) => a.rank - b.rank || (b.amount ?? 0) - (a.amount ?? 0));

  const loading = boss ? !investors || !money : !alerts;
  const overdue = items.filter((i) => i.tone === 'red').length;

  return (
    <section className="card overflow-hidden p-5" data-testid="dashboard-reminders">
      <div className="pointer-events-none absolute -right-16 -top-20 h-48 w-48 rounded-full bg-red-500/10 blur-3xl" />
      <div className="relative mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <div className="relative flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-brand-600 to-brand-800 text-white shadow-[0_6px_14px_-6px_rgba(101,1,25,0.7)]">
            <AlarmClock className="h-5 w-5" aria-hidden="true" />
            {overdue > 0 && <span className="absolute -right-1 -top-1 h-3 w-3 animate-ping rounded-full bg-red-500" />}
          </div>
          <div>
            <h3 className="text-sm font-semibold text-brand-900">Today&apos;s reminders</h3>
            <p className="text-xs text-ink-muted">
              {loading ? 'Checking…' : items.length === 0 ? 'Nothing needs you right now' : `${items.length} thing${items.length === 1 ? '' : 's'} to look at${overdue ? ` · ${overdue} overdue` : ''}`}
            </p>
          </div>
        </div>
        {boss && money && (
          <div className="flex gap-2 text-[11px] font-semibold">
            <span className={`rounded-full px-2.5 py-1 ring-1 ${TONES.blue.chip}`}>To collect {formatCurrency(money.toCollect.total)}</span>
            <span className={`rounded-full px-2.5 py-1 ring-1 ${TONES.violet.chip}`}>To pay {formatCurrency(money.toPay.total)}</span>
          </div>
        )}
      </div>

      {!loading && items.length === 0 ? (
        <div className="relative flex items-center gap-3 rounded-2xl border border-emerald-600/10 bg-emerald-50/70 px-4 py-3 text-sm text-emerald-800">
          <CheckCircle2 className="h-5 w-5" aria-hidden="true" /> All clear - no dues, EMIs or alerts waiting.
        </div>
      ) : (
        <div className="relative grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
          {items.slice(0, 9).map((it, i) => {
            const t = TONES[it.tone];
            const Icon = it.icon;
            return (
              <Link
                key={it.id}
                href={it.href}
                className="group flex items-center gap-3 rounded-2xl border border-white/80 bg-white/70 px-3 py-2.5 transition-all duration-200 hover:-translate-y-0.5 hover:bg-white hover:shadow-[0_12px_28px_-14px_rgba(60,20,30,0.35)] animate-money-rise"
                style={{ animationDelay: `${i * 45}ms` }}
              >
                <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-white ${t.tile}`}>
                  <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <span className={`rounded-full px-1.5 py-px text-[9px] font-bold uppercase tracking-wide ring-1 ${t.chip}`}>{TONE_LABEL[it.tone]}</span>
                  </span>
                  <span className="mt-0.5 block truncate text-[13px] font-semibold text-ink">{it.title}</span>
                  <span className="block truncate text-[11px] text-ink-muted">{it.detail}</span>
                </span>
                {it.amount !== undefined && <span className="shrink-0 text-sm font-bold text-ink tabular-nums">{formatCurrency(it.amount)}</span>}
                <ChevronRight className="h-4 w-4 shrink-0 text-ink-muted/60 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
              </Link>
            );
          })}
        </div>
      )}
    </section>
  );
}
