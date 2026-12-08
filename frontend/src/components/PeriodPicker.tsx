'use client';

import { formatDate } from '@/lib/format';

/** The period buttons used on Reports and Investors, so both pages always show the same dates. */
export type PeriodKey = 'this-month' | 'last-month' | 'last-3' | 'this-year' | 'all' | 'custom';

export const PERIODS: { key: PeriodKey; label: string }[] = [
  { key: 'this-month', label: 'This month' },
  { key: 'last-month', label: 'Last month' },
  { key: 'last-3', label: 'Last 3 months' },
  { key: 'this-year', label: 'This year' },
  { key: 'all', label: 'All time' },
  { key: 'custom', label: 'Custom dates' },
];

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function periodRange(key: PeriodKey, custom: { from: string; to: string }): { from: string; to: string } {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  switch (key) {
    case 'this-month':
      return { from: iso(new Date(y, m, 1)), to: iso(now) };
    case 'last-month':
      return { from: iso(new Date(y, m - 1, 1)), to: iso(new Date(y, m, 0)) };
    case 'last-3':
      return { from: iso(new Date(y, m - 2, 1)), to: iso(now) };
    case 'this-year':
      return { from: iso(new Date(y, 0, 1)), to: iso(now) };
    case 'all':
      return { from: '', to: '' };
    default:
      return custom;
  }
}

/** "01 Dec 2026 – 08 Dec 2026", "from …", "up to …" or "all time". */
export function periodText(key: PeriodKey, range: { from: string; to: string }) {
  if (key === 'all') return 'all time';
  if (range.from && range.to) return `${formatDate(range.from)} – ${formatDate(range.to)}`;
  if (range.from) return `from ${formatDate(range.from)}`;
  if (range.to) return `up to ${formatDate(range.to)}`;
  return 'all time';
}

export function PeriodPicker({
  value,
  onChange,
  custom,
  onCustomChange,
  busy,
}: {
  value: PeriodKey;
  onChange: (key: PeriodKey) => void;
  custom: { from: string; to: string };
  onCustomChange: (custom: { from: string; to: string }) => void;
  busy?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {PERIODS.map((p) => (
        <button
          key={p.key}
          type="button"
          onClick={() => onChange(p.key)}
          className={`rounded-full px-3.5 py-1.5 text-sm border transition-colors ${
            value === p.key ? 'bg-brand-700 border-brand-700 text-white' : 'bg-white border-brand-200 text-ink hover:border-brand-400'
          }`}
        >
          {p.label}
        </button>
      ))}
      {value === 'custom' && (
        <div className="flex items-center gap-2">
          <input type="date" aria-label="From" className="input !py-1.5 max-w-[160px]" value={custom.from} onChange={(e) => onCustomChange({ ...custom, from: e.target.value })} />
          <span className="text-ink-muted text-sm">to</span>
          <input type="date" aria-label="To" className="input !py-1.5 max-w-[160px]" value={custom.to} onChange={(e) => onCustomChange({ ...custom, to: e.target.value })} />
        </div>
      )}
      {busy && <span className="text-xs text-ink-muted">Updating...</span>}
    </div>
  );
}
