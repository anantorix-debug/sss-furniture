'use client';

import { useEffect, useMemo, useState } from 'react';
import useSWR from 'swr';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import { fetcher } from '@/lib/swr';
import { StatCard } from '@/components/StatCard';
import { DashboardReminders } from '@/components/DashboardReminders';
import { formatCurrency } from '@/lib/format';
import { useAuth } from '@/context/AuthContext';
import type { DashboardSummary, DashboardTrendPoint, ProductionDashboard } from '@/types';

function formatDayLabel(dateStr: string) {
  const d = new Date(dateStr + 'T00:00:00');
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
}

// --- Widgets -----------------------------------------------------------

function OverviewWidget({ data }: { data: DashboardSummary }) {
  return (
    <div className="space-y-6">
      <section>
        <h3 className="text-xs font-semibold text-brand-700 uppercase tracking-wide mb-3">Customer Orders</h3>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <StatCard label="Total Orders" value={String(data.customerOrders.count)} />
          <StatCard label="Pending Delivery" value={String(data.customerOrders.pending)} accent="warning" />
          <StatCard label="Delivered" value={String(data.customerOrders.delivered)} accent="success" />
          <StatCard label="Outstanding Balance" value={formatCurrency(data.customerOrders.totalBalance)} accent="warning" />
        </div>
      </section>
      <section>
        <h3 className="text-xs font-semibold text-brand-700 uppercase tracking-wide mb-3">Party Orders</h3>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <StatCard label="Total Orders" value={String(data.partyOrders.count)} />
          <StatCard label="Pending Delivery" value={String(data.partyOrders.pending)} accent="warning" />
          <StatCard label="Delivered" value={String(data.partyOrders.delivered)} accent="success" />
          <StatCard label="Outstanding Balance" value={formatCurrency(data.partyOrders.totalBalance)} accent="warning" />
        </div>
      </section>
      <section>
        <h3 className="text-xs font-semibold text-brand-700 uppercase tracking-wide mb-3">Suppliers</h3>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <StatCard label="Suppliers" value={String(data.suppliers.count)} />
          <StatCard label="Total Purchases" value={formatCurrency(data.suppliers.totalPurchaseValue)} />
          <StatCard label="Total Paid" value={formatCurrency(data.suppliers.totalPaid)} accent="success" />
          <StatCard label="Payable Balance" value={formatCurrency(data.suppliers.totalBalance)} accent="warning" />
        </div>
      </section>
    </div>
  );
}

function ProductionWidget() {
  const { data, isLoading } = useSWR<ProductionDashboard>('/carpenter-work-items/dashboard', fetcher, { refreshInterval: 60000 });
  if (isLoading || !data) return <p className="text-brand-400 text-sm">Loading...</p>;
  return (
    <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
      <StatCard label="Active Workers" value={String(data.kpis.activeWorkers)} />
      <StatCard label="Jobs In Progress" value={String(data.kpis.jobsInProgress)} accent="warning" />
      <StatCard label="Ready for Verification" value={String(data.kpis.readyForVerification)} accent="success" />
      <StatCard label="Completed Today" value={String(data.kpis.completedToday)} accent="success" />
      <StatCard label="Carpenter Pending" value={String(data.kpis.pendingByStage.CARPENTER)} />
      <StatCard label="Carving Pending" value={String(data.kpis.pendingByStage.CARVING)} />
      <StatCard label="Polish Pending" value={String(data.kpis.pendingByStage.POLISH)} />
      <StatCard label="Materials Used Today" value={String(data.kpis.materialsUsedToday)} />
    </div>
  );
}

function useTrends() {
  return useSWR<DashboardTrendPoint[]>('/dashboard/trends?days=14', fetcher);
}

// Chart colours (checked for colour-blind separation): maroon + gold for the two order types,
// green for money received, blue for production.
const SERIES = { customer: '#94183a', party: '#c98a1b', money: '#0f8a5f', production: '#2563eb' };
const AXIS_TICK = { fontSize: 10.5, fill: '#8a8f98' };

/** Last 7 days vs the 7 before: the "trend" chip. */
function weekTrend(values: number[]) {
  const last = values.slice(-7).reduce((a, b) => a + b, 0);
  const prev = values.slice(-14, -7).reduce((a, b) => a + b, 0);
  if (prev === 0 && last === 0) return { text: 'No change', tone: 'flat' as const };
  if (prev === 0) return { text: 'New this week', tone: 'up' as const };
  const pct = Math.round(((last - prev) / prev) * 100);
  if (pct === 0) return { text: 'Same as last week', tone: 'flat' as const };
  return { text: `${pct > 0 ? '▲' : '▼'} ${Math.abs(pct)}% vs last week`, tone: pct > 0 ? ('up' as const) : ('down' as const) };
}

function TrendChip({ values }: { values: number[] }) {
  const t = weekTrend(values);
  const cls =
    t.tone === 'up' ? 'bg-emerald-50 text-emerald-700 ring-emerald-600/15' : t.tone === 'down' ? 'bg-red-50 text-red-700 ring-red-600/15' : 'bg-slate-100 text-slate-600 ring-slate-500/10';
  return <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ${cls}`}>{t.text}</span>;
}

function ChartHead({ items, values }: { items: { label: string; value: string; color: string; dashed?: boolean }[]; values: number[] }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div className="flex flex-wrap gap-6">
        {items.map((i) => (
          <div key={i.label}>
            <p className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.6px] text-ink-muted">
              <span className="inline-block h-[3px] w-4 rounded-full" style={i.dashed ? { backgroundImage: `linear-gradient(90deg, ${i.color} 60%, transparent 0)`, backgroundSize: '6px 3px' } : { background: i.color }} />
              {i.label}
            </p>
            <p className="mt-0.5 text-2xl font-bold tracking-tight text-ink tabular-nums">{i.value}</p>
          </div>
        ))}
      </div>
      <TrendChip values={values} />
    </div>
  );
}

type TipPayload = { name?: string; value?: number | string; color?: string; dataKey?: string | number };
function GlassTooltip({ active, payload, label, money }: { active?: boolean; payload?: TipPayload[]; label?: string; money?: boolean }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-xl border border-white/70 bg-white/85 px-3 py-2 text-xs shadow-[0_12px_30px_-10px_rgba(60,20,30,0.35)] backdrop-blur-xl">
      <p className="mb-1 font-semibold text-ink">{label}</p>
      {payload.map((p) => (
        <p key={String(p.dataKey)} className="flex items-center gap-2 text-ink-muted">
          <span className="h-2 w-2 rounded-full" style={{ background: p.color }} />
          {p.name}
          <span className="ml-auto pl-3 font-semibold text-ink tabular-nums">{money ? formatCurrency(Number(p.value ?? 0)) : p.value}</span>
        </p>
      ))}
    </div>
  );
}

function EmptyOverlay({ show, text }: { show: boolean; text: string }) {
  if (!show) return null;
  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
      <p className="rounded-full border border-white/70 bg-white/80 px-4 py-1.5 text-xs font-medium text-ink-muted shadow-sm backdrop-blur">{text}</p>
    </div>
  );
}

const rupeeTick = (v: number) => `₹${v >= 100000 ? `${(v / 100000).toFixed(1)}L` : v >= 1000 ? `${(v / 1000).toFixed(0)}k` : v}`;

function OrderTrendsChart() {
  const { data, isLoading } = useTrends();
  if (isLoading || !data) return <p className="text-brand-400 text-sm">Loading...</p>;
  const chartData = data.map((d) => ({ ...d, label: formatDayLabel(d.date) }));
  const cTotal = data.reduce((a, d) => a + d.customerOrders, 0);
  const pTotal = data.reduce((a, d) => a + d.partyOrders, 0);
  return (
    <div>
      <ChartHead
        values={data.map((d) => d.customerOrders + d.partyOrders)}
        items={[
          { label: 'Customer orders', value: String(cTotal), color: SERIES.customer },
          { label: 'Party orders', value: String(pTotal), color: SERIES.party, dashed: true },
        ]}
      />
      <div className="relative">
        <ResponsiveContainer width="100%" height={240}>
          <AreaChart data={chartData} margin={{ left: -18, right: 8, top: 8 }}>
            <defs>
              <linearGradient id="gCust" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={SERIES.customer} stopOpacity={0.28} />
                <stop offset="100%" stopColor={SERIES.customer} stopOpacity={0} />
              </linearGradient>
              <linearGradient id="gParty" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={SERIES.party} stopOpacity={0.22} />
                <stop offset="100%" stopColor={SERIES.party} stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} stroke="#00000010" />
            <XAxis dataKey="label" tick={AXIS_TICK} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={18} />
            <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} allowDecimals={false} />
            <Tooltip content={<GlassTooltip />} cursor={{ stroke: '#94183a33', strokeWidth: 1 }} />
            <Area type="monotone" dataKey="customerOrders" name="Customer Orders" stroke={SERIES.customer} strokeWidth={2} fill="url(#gCust)" dot={false} activeDot={{ r: 5, strokeWidth: 2, stroke: '#fff' }} animationDuration={900} />
            <Area type="monotone" dataKey="partyOrders" name="Party Orders" stroke={SERIES.party} strokeWidth={2} strokeDasharray="6 3" fill="url(#gParty)" dot={false} activeDot={{ r: 5, strokeWidth: 2, stroke: '#fff' }} animationDuration={900} animationBegin={150} />
          </AreaChart>
        </ResponsiveContainer>
        <EmptyOverlay show={cTotal + pTotal === 0} text="No new orders in the last 14 days" />
      </div>
    </div>
  );
}

function PaymentsChart() {
  const { data, isLoading } = useTrends();
  if (isLoading || !data) return <p className="text-brand-400 text-sm">Loading...</p>;
  const chartData = data.map((d) => ({ ...d, label: formatDayLabel(d.date) }));
  const total = data.reduce((a, d) => a + d.paymentsReceived, 0);
  return (
    <div>
      <ChartHead values={data.map((d) => d.paymentsReceived)} items={[{ label: 'Received', value: formatCurrency(total), color: SERIES.money }]} />
      <div className="relative">
        <ResponsiveContainer width="100%" height={240}>
          <AreaChart data={chartData} margin={{ left: -6, right: 8, top: 8 }}>
            <defs>
              <linearGradient id="gMoney" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={SERIES.money} stopOpacity={0.3} />
                <stop offset="100%" stopColor={SERIES.money} stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} stroke="#00000010" />
            <XAxis dataKey="label" tick={AXIS_TICK} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={18} />
            <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} tickFormatter={rupeeTick} />
            <Tooltip content={<GlassTooltip money />} cursor={{ stroke: '#0f8a5f33', strokeWidth: 1 }} />
            <Area type="monotone" dataKey="paymentsReceived" name="Payments Received" stroke={SERIES.money} strokeWidth={2} fill="url(#gMoney)" dot={false} activeDot={{ r: 5, strokeWidth: 2, stroke: '#fff' }} animationDuration={900} />
          </AreaChart>
        </ResponsiveContainer>
        <EmptyOverlay show={total === 0} text="No payments received in the last 14 days" />
      </div>
    </div>
  );
}

function ProductionTrendChart() {
  const { data, isLoading } = useTrends();
  if (isLoading || !data) return <p className="text-brand-400 text-sm">Loading...</p>;
  const chartData = data.map((d) => ({ ...d, label: formatDayLabel(d.date) }));
  const total = data.reduce((a, d) => a + d.productionCompleted, 0);
  return (
    <div>
      <ChartHead values={data.map((d) => d.productionCompleted)} items={[{ label: 'Units completed', value: String(total), color: SERIES.production }]} />
      <div className="relative">
        <ResponsiveContainer width="100%" height={240}>
          <BarChart data={chartData} margin={{ left: -18, right: 8, top: 8 }} barCategoryGap="28%">
            <defs>
              <linearGradient id="gProd" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#3b82f6" />
                <stop offset="100%" stopColor={SERIES.production} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} stroke="#00000010" />
            <XAxis dataKey="label" tick={AXIS_TICK} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={18} />
            <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} allowDecimals={false} />
            <Tooltip content={<GlassTooltip />} cursor={{ fill: '#2563eb0d', radius: 6 }} />
            <Bar dataKey="productionCompleted" name="Units Completed" fill="url(#gProd)" radius={[4, 4, 0, 0]} maxBarSize={28} animationDuration={800} />
          </BarChart>
        </ResponsiveContainer>
        <EmptyOverlay show={total === 0} text="Nothing completed in the last 14 days" />
      </div>
    </div>
  );
}

function DeliveryStatusChart({ data }: { data: DashboardSummary }) {
  const pending = data.customerOrders.pending + data.partyOrders.pending;
  const delivered = data.customerOrders.delivered + data.partyOrders.delivered;
  const total = pending + delivered;
  const chartData = [
    { name: 'Pending', value: pending, color: SERIES.party },
    { name: 'Delivered', value: delivered, color: SERIES.money },
  ];
  if (total === 0) return <p className="text-brand-400 text-sm">No orders yet.</p>;
  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row sm:justify-center sm:gap-10">
      <div className="relative h-[220px] w-[220px]">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={chartData} dataKey="value" nameKey="name" innerRadius={70} outerRadius={100} paddingAngle={2} cornerRadius={4} stroke="#fff" strokeWidth={2} startAngle={90} endAngle={-270} animationDuration={900}>
              {chartData.map((entry) => (
                <Cell key={entry.name} fill={entry.color} />
              ))}
            </Pie>
            <Tooltip content={<GlassTooltip />} />
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <p className="text-3xl font-bold tracking-tight text-ink tabular-nums">{total}</p>
          <p className="text-[10.5px] font-semibold uppercase tracking-[0.6px] text-ink-muted">orders</p>
        </div>
      </div>
      <div className="space-y-3">
        {chartData.map((d) => (
          <div key={d.name} className="flex items-center gap-3">
            <span className="h-3 w-3 rounded-full" style={{ background: d.color }} />
            <div>
              <p className="text-xs text-ink-muted">{d.name}</p>
              <p className="text-lg font-bold text-ink tabular-nums">
                {d.value} <span className="text-xs font-medium text-ink-muted">({Math.round((d.value / total) * 100)}%)</span>
              </p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// --- Widget registry + customization -----------------------------------

type WidgetId = 'overview' | 'production' | 'orderTrends' | 'paymentsChart' | 'productionChart' | 'deliveryStatus';

const WIDGET_DEFS: { id: WidgetId; title: string }[] = [
  { id: 'overview', title: 'Business Overview' },
  { id: 'production', title: 'Production Status' },
  { id: 'orderTrends', title: 'Order Trends (14 days)' },
  { id: 'paymentsChart', title: 'Payments Received (14 days)' },
  { id: 'productionChart', title: 'Production Completed (14 days)' },
  { id: 'deliveryStatus', title: 'Delivery Status' },
];

const DEFAULT_ORDER: WidgetId[] = WIDGET_DEFS.map((w) => w.id);

function layoutKey(userId: string) {
  return `sss.dashboard.layout.${userId}`;
}

function loadLayout(userId: string): { order: WidgetId[]; hidden: WidgetId[] } {
  try {
    const raw = window.localStorage.getItem(layoutKey(userId));
    if (!raw) return { order: DEFAULT_ORDER, hidden: [] };
    const parsed = JSON.parse(raw);
    const order: WidgetId[] = Array.isArray(parsed.order) ? parsed.order.filter((id: string) => DEFAULT_ORDER.includes(id as WidgetId)) : DEFAULT_ORDER;
    // Any widget added after this layout was saved (new feature) still shows up, appended at the end.
    for (const id of DEFAULT_ORDER) if (!order.includes(id)) order.push(id);
    const hidden: WidgetId[] = Array.isArray(parsed.hidden) ? parsed.hidden : [];
    return { order, hidden };
  } catch {
    return { order: DEFAULT_ORDER, hidden: [] };
  }
}

function CustomizePanel({
  order,
  hidden,
  onToggle,
  onMove,
  onClose,
}: {
  order: WidgetId[];
  hidden: WidgetId[];
  onToggle: (id: WidgetId) => void;
  onMove: (id: WidgetId, direction: -1 | 1) => void;
  onClose: () => void;
}) {
  const titleFor = (id: WidgetId) => WIDGET_DEFS.find((w) => w.id === id)?.title ?? id;
  return (
    <div className="absolute right-0 top-full mt-2 w-80 card z-30 p-3 space-y-1">
      <div className="flex items-center justify-between mb-2">
        <p className="text-xs font-semibold text-ink-muted uppercase tracking-wide">Customize Dashboard</p>
        <button onClick={onClose} className="text-brand-400 hover:text-brand-700 text-sm">
          ✕
        </button>
      </div>
      {order.map((id, idx) => (
        <div key={id} className="flex items-center gap-2 py-1.5 px-2 rounded hover:bg-brand-50">
          <input type="checkbox" checked={!hidden.includes(id)} onChange={() => onToggle(id)} />
          <span className={`flex-1 text-sm ${hidden.includes(id) ? 'text-brand-300' : 'text-ink'}`}>{titleFor(id)}</span>
          <button
            className="text-brand-400 hover:text-brand-700 disabled:opacity-20 text-xs px-1"
            disabled={idx === 0}
            onClick={() => onMove(id, -1)}
            title="Move up"
          >
            ▲
          </button>
          <button
            className="text-brand-400 hover:text-brand-700 disabled:opacity-20 text-xs px-1"
            disabled={idx === order.length - 1}
            onClick={() => onMove(id, 1)}
            title="Move down"
          >
            ▼
          </button>
        </div>
      ))}
    </div>
  );
}

export default function DashboardPage() {
  const { user } = useAuth();
  const { data, isLoading } = useSWR<DashboardSummary>('/dashboard/summary', fetcher);
  const [order, setOrder] = useState<WidgetId[]>(DEFAULT_ORDER);
  const [hidden, setHidden] = useState<WidgetId[]>([]);
  const [panelOpen, setPanelOpen] = useState(false);

  useEffect(() => {
    if (user?.id) {
      const loaded = loadLayout(user.id);
      setOrder(loaded.order);
      setHidden(loaded.hidden);
    }
  }, [user?.id]);

  function persist(nextOrder: WidgetId[], nextHidden: WidgetId[]) {
    setOrder(nextOrder);
    setHidden(nextHidden);
    if (user?.id) {
      try {
        window.localStorage.setItem(layoutKey(user.id), JSON.stringify({ order: nextOrder, hidden: nextHidden }));
      } catch {
        // ignore (private browsing / storage disabled)
      }
    }
  }

  function toggleWidget(id: WidgetId) {
    persist(order, hidden.includes(id) ? hidden.filter((h) => h !== id) : [...hidden, id]);
  }

  function moveWidget(id: WidgetId, direction: -1 | 1) {
    const idx = order.indexOf(id);
    const swapWith = idx + direction;
    if (swapWith < 0 || swapWith >= order.length) return;
    const next = [...order];
    [next[idx], next[swapWith]] = [next[swapWith], next[idx]];
    persist(next, hidden);
  }

  const visibleWidgets = useMemo(() => order.filter((id) => !hidden.includes(id)), [order, hidden]);

  return (
    <div className="space-y-8">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold text-brand-900">Welcome back, {user?.name?.split(' ')[0]}</h1>
          <p className="text-brand-500 text-sm mt-1">Here&apos;s what&apos;s happening across the business today.</p>
        </div>
        <div className="relative">
          <button className="btn-secondary" onClick={() => setPanelOpen((v) => !v)}>
            ⚙ Customize
          </button>
          {panelOpen && (
            <CustomizePanel order={order} hidden={hidden} onToggle={toggleWidget} onMove={moveWidget} onClose={() => setPanelOpen(false)} />
          )}
        </div>
      </div>

      <DashboardReminders />

      {isLoading || !data ? (
        <p className="text-brand-400 text-sm">Loading summary...</p>
      ) : (
        <div className="space-y-8">
          {visibleWidgets.map((id) => {
            if (id === 'overview') return <OverviewWidget key={id} data={data} />;
            const title = WIDGET_DEFS.find((w) => w.id === id)?.title ?? id;
            return (
              <section key={id} className="card p-5">
                <h3 className="text-sm font-semibold text-brand-900 mb-3">{title}</h3>
                {id === 'production' && <ProductionWidget />}
                {id === 'orderTrends' && <OrderTrendsChart />}
                {id === 'paymentsChart' && <PaymentsChart />}
                {id === 'productionChart' && <ProductionTrendChart />}
                {id === 'deliveryStatus' && <DeliveryStatusChart data={data} />}
              </section>
            );
          })}
          {visibleWidgets.length === 0 && (
            <p className="text-brand-400 text-sm">All widgets are hidden - click Customize to bring some back.</p>
          )}
        </div>
      )}
    </div>
  );
}
