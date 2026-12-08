'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import { fetcher } from '@/lib/swr';
import { api } from '@/lib/api';
import { toast } from '@/lib/toast';
import { formatCurrency, formatDate } from '@/lib/format';
import { downloadPdf } from '@/lib/sharePdf';
import { RoleGate } from '@/components/RoleGate';
import { StatCard } from '@/components/StatCard';
import { Chip } from '@/components/StatusBadge';
import { Modal } from '@/components/Modal';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { ActionsMenu } from '@/components/ActionsMenu';
import { InlineLoader } from '@/components/PageLoader';
import { InvestorPaymentForm, refreshInvestorData } from '@/components/investors/InvestorPaymentForm';
import { PeriodPicker, periodRange, periodText, type PeriodKey } from '@/components/PeriodPicker';
import type { Investor, InvestorTransaction, InvestorTransactionType, InvestmentKind } from '@/types';

type View = 'ACTIVE' | 'COMPLETED' | 'ALL';
const VIEWS: { key: View; label: string }[] = [
  { key: 'ACTIVE', label: 'Active' },
  { key: 'COMPLETED', label: 'Completed' },
  { key: 'ALL', label: 'All' },
];

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const today = () => iso(new Date());
const nextMonth = (from: string) => {
  const d = new Date(`${from}T00:00:00`);
  d.setMonth(d.getMonth() + 1);
  return iso(d);
};

function emiFor(principal: number, monthlyRate: number, months: number) {
  if (!(principal > 0) || !(months > 0)) return 0;
  const r = monthlyRate / 100;
  if (r === 0) return Math.round((principal / months) * 100) / 100;
  const f = Math.pow(1 + r, months);
  return Math.round(((principal * r * f) / (f - 1)) * 100) / 100;
}

const rateOf = (inv: Investor) => inv.rateText ?? `${inv.monthlyRate ?? 0}% / month`;
const terms = (inv: Investor) => (inv.kind === 'BANK' ? `${rateOf(inv)} · EMI ${formatCurrency(inv.summary.emi?.amount ?? 0)}` : rateOf(inv));

/** Period figures from /investors/report: the same numbers the Investors section of Reports shows. */
type PeriodFigures = { received: number; interestPaid: number; principalRepaid: number };
type PeriodReport = { totals: { period: PeriodFigures }; rows: { id: string; period: PeriodFigures }[] };

type PayTarget = { investorId: string; type?: InvestorTransactionType; entry?: InvestorTransaction };

export default function InvestorsPage() {
  const [view, setView] = useState<View>('ACTIVE');
  const { data: all, isLoading } = useSWR<Investor[]>('/investors', fetcher);

  // Same period buttons and dates as Reports, so the two pages tally.
  const [periodKey, setPeriodKey] = useState<PeriodKey>('this-month');
  const [custom, setCustom] = useState({ from: '', to: '' });
  const range = periodRange(periodKey, custom);
  const qs = new URLSearchParams({ ...(range.from ? { from: range.from } : {}), ...(range.to ? { to: range.to } : {}) });
  const { data: report, isLoading: periodLoading } = useSWR<PeriodReport>(`/investors/report?${qs}`, fetcher, { keepPreviousData: true });
  const periodOf = useMemo(() => new Map((report?.rows ?? []).map((r) => [r.id, r.period])), [report]);
  const pt = report?.totals.period;
  const shownPeriod = periodText(periodKey, range);

  const [form, setForm] = useState<Investor | 'new' | null>(null);
  const [pay, setPay] = useState<PayTarget | null>(null);
  const [history, setHistory] = useState<Investor | null>(null);
  const [settle, setSettle] = useState<Investor | null>(null);
  const [reopen, setReopen] = useState<Investor | null>(null);
  const [remove, setRemove] = useState<Investor | null>(null);

  const list = useMemo(
    () => (all ?? []).filter((i) => (view === 'ALL' ? true : view === 'ACTIVE' ? !i.completed : i.completed)),
    [all, view],
  );
  const running = (all ?? []).filter((i) => !i.completed);
  const sum = (rows: Investor[], pick: (i: Investor) => number) => rows.reduce((t, i) => t + pick(i), 0);
  const banks = running.filter((i) => i.kind === 'BANK');
  const people = running.filter((i) => i.kind === 'INVESTOR');
  const bankDue = sum(banks, (i) => i.summary.dueNow.total);

  async function downloadStatement(inv: Investor) {
    try {
      await downloadPdf(`/investors/${inv.id}/statement-pdf`, `Statement_${inv.name.replace(/\s+/g, '_')}.pdf`);
      toast.success('Statement downloaded');
    } catch {
      toast.error('Failed to download the statement');
    }
  }

  async function doRemove() {
    if (!remove) return;
    try {
      await api.delete(`/investors/${remove.id}`);
      toast.success('Deleted');
      refreshInvestorData();
    } catch {
      // the API helper shows why
    }
    setRemove(null);
  }

  async function doReopen() {
    if (!reopen) return;
    try {
      await api.post(`/investors/${reopen.id}/reopen`);
      toast.success(`${reopen.name} is active again`);
      refreshInvestorData();
    } catch {
      // the API helper shows why
    }
    setReopen(null);
  }

  return (
    <RoleGate minRole="SUPERADMIN">
      <div className="space-y-5 pb-12">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-brand-900">Investors</h1>
            <p className="text-sm text-brand-500 mt-1">Money taken from investors and banks: principal, interest and what is still to repay.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href="/reports#investors" className="btn-secondary">
              Investors Report
            </Link>
            <button className="btn-primary" onClick={() => setForm('new')}>
              + Add Investor / Bank
            </button>
          </div>
        </div>

        <PeriodPicker value={periodKey} onChange={setPeriodKey} custom={custom} onCustomChange={setCustom} busy={periodLoading} />

        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-brand-500 mb-2">
            In this period · {shownPeriod} <span className="normal-case font-normal">(same as Reports → Investors &amp; Bank Finance)</span>
          </p>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <StatCard label="Received" accent="success" value={pt ? formatCurrency(pt.received) : '-'} sub="Principal / loan money taken in" />
            <StatCard label="Interest Paid" value={pt ? formatCurrency(pt.interestPaid) : '-'} sub="Incl. the interest part of EMIs" />
            <StatCard label="Principal Repaid" value={pt ? formatCurrency(pt.principalRepaid) : '-'} sub="Incl. the principal part of EMIs" />
            <StatCard label="Total Paid Out" accent="warning" value={pt ? formatCurrency(pt.interestPaid + pt.principalRepaid) : '-'} sub="Interest + principal" />
          </div>
        </div>

        <p className="text-xs font-semibold uppercase tracking-wide text-brand-500 -mb-2">As of today</p>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <StatCard
            label="Total Received"
            accent="success"
            value={all ? formatCurrency(sum(running, (i) => i.summary.principalReceived)) : '-'}
            sub={`Banks ${formatCurrency(sum(banks, (i) => i.summary.principalReceived))} + Investors ${formatCurrency(sum(people, (i) => i.summary.principalReceived))}`}
          />
          <StatCard
            label="Principal Left"
            accent="warning"
            value={all ? formatCurrency(sum(running, (i) => i.summary.principalLeft)) : '-'}
            sub={`Repaid so far ${formatCurrency(sum(running, (i) => i.summary.principalRepaid))}`}
          />
          <StatCard
            label="Investor Interest Due"
            value={all ? formatCurrency(sum(people, (i) => Math.max(0, i.summary.interestLeft))) : '-'}
            sub={`${formatCurrency(sum(people, (i) => i.summary.monthlyPayment))} builds up each month`}
          />
          <StatCard
            label="Bank EMIs per Month"
            value={all ? formatCurrency(sum(banks, (i) => (i.summary.principalLeft > 0 ? i.summary.emi?.amount ?? 0 : 0))) : '-'}
            sub={bankDue > 0 ? `${formatCurrency(bankDue)} due now (incl. carried forward)` : `${banks.length} bank loan${banks.length === 1 ? '' : 's'} running, nothing due`}
            accent={bankDue > 0 ? 'warning' : undefined}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-2">
            {VIEWS.map((v) => {
              const count = (all ?? []).filter((i) => (v.key === 'ALL' ? true : v.key === 'ACTIVE' ? !i.completed : i.completed)).length;
              return (
                <button
                  key={v.key}
                  type="button"
                  aria-pressed={view === v.key}
                  onClick={() => setView(v.key)}
                  className={`rounded-full border px-3 py-1 text-sm font-medium ${
                    view === v.key ? 'border-brand-700 bg-brand-700 text-white' : 'border-brand-100 bg-white text-brand-700 hover:bg-brand-50'
                  }`}
                >
                  {v.label} ({count})
                </button>
              );
            })}
          </div>
          <p className="text-xs text-brand-500">Investor and bank money is kept here only, not on the Payments page.</p>
        </div>

        <div className="card overflow-x-auto">
          <table className="table-shell">
            <thead>
              <tr>
                <th>Investor / Bank</th>
                <th className="!text-right">
                  Received
                  <span className="block text-[10px] font-normal normal-case">in period</span>
                </th>
                <th className="!text-right">
                  Principal Repaid
                  <span className="block text-[10px] font-normal normal-case">in period</span>
                </th>
                <th className="!text-right">
                  Principal Left
                  <span className="block text-[10px] font-normal normal-case">today</span>
                </th>
                <th className="!text-right">
                  Interest Paid
                  <span className="block text-[10px] font-normal normal-case">in period</span>
                </th>
                <th className="!text-right">
                  Interest
                  <span className="block text-[10px] font-normal normal-case">due today</span>
                </th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {isLoading && !all && (
                <tr>
                  <td colSpan={7} className="py-6">
                    <InlineLoader label="Loading investors..." />
                  </td>
                </tr>
              )}
              {all && list.length === 0 && (
                <tr>
                  <td colSpan={7} className="text-center text-brand-400 py-8">
                    {view === 'COMPLETED' ? 'Nothing settled yet.' : 'No investors or bank finance yet. Click "+ Add Investor / Bank" to begin.'}
                  </td>
                </tr>
              )}
              {list.map((inv) => {
                const s = inv.summary;
                const bank = inv.kind === 'BANK';
                const per = periodOf.get(inv.id);
                return (
                  <tr key={inv.id} className={inv.completed ? 'opacity-75' : undefined}>
                    <td>
                      <p className="font-semibold text-brand-900 flex flex-wrap items-center gap-1.5">
                        {inv.name}
                        {bank && <Chip color="blue" label="Bank Finance" />}
                        {inv.completed && <Chip color="green" label={inv.settledAt ? `Settled ${formatDate(inv.settledAt)}` : 'Closed'} />}
                      </p>
                      <p className="text-xs text-brand-500">
                        {terms(inv)}
                        {inv.phone ? ` · ${inv.phone}` : ''}
                      </p>
                    </td>
                    <td className="text-right whitespace-nowrap">{per ? formatCurrency(per.received) : '-'}</td>
                    <td className="text-right whitespace-nowrap">{per ? formatCurrency(per.principalRepaid) : '-'}</td>
                    <td className={`text-right whitespace-nowrap font-bold ${s.principalLeft > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                      {formatCurrency(s.principalLeft)}
                    </td>
                    <td className="text-right whitespace-nowrap">{per ? formatCurrency(per.interestPaid) : '-'}</td>
                    <td className="text-right whitespace-nowrap">
                      {bank ? (
                        <>
                          {!inv.completed && s.dueNow.total > 0 ? (
                            <>
                              <p className="font-semibold text-red-700">{formatCurrency(s.dueNow.total)} due now</p>
                              <p className="text-xs text-red-700">
                                Interest {formatCurrency(s.dueNow.interest)} + Principal {formatCurrency(s.dueNow.principal)}
                                {(s.emi?.overdue ?? 0) > 1 ? ` · ${s.emi!.overdue} months` : ''}
                              </p>
                            </>
                          ) : (
                            <p className="font-semibold text-brand-500">{inv.completed ? '-' : 'Nothing due'}</p>
                          )}
                          <p className="text-xs text-brand-500">
                            {s.emi?.paid ?? 0}
                            {s.emi?.tenure ? ` / ${s.emi.tenure}` : ''} EMIs paid
                            {s.emi?.nextDate && !inv.completed ? ` · next ${formatDate(s.emi.nextDate)}` : ''}
                          </p>
                          {s.advance > 0 && <p className="text-xs text-emerald-700">{formatCurrency(s.advance)} paid in advance</p>}
                        </>
                      ) : inv.completed ? (
                        <span className="text-brand-500">-</span>
                      ) : (
                        <>
                          <p className={`font-semibold ${s.interestLeft > 0 ? 'text-amber-700' : s.interestLeft < 0 ? 'text-emerald-700' : 'text-brand-500'}`}>
                            {s.interestLeft > 0 ? `${formatCurrency(s.interestLeft)} due` : s.interestLeft < 0 ? `${formatCurrency(-s.interestLeft)} paid ahead` : 'Nothing due'}
                          </p>
                          <p className="text-xs text-brand-500">{formatCurrency(s.monthlyPayment)} / month</p>
                        </>
                      )}
                    </td>
                    <td className="text-right whitespace-nowrap">
                      <span className="inline-flex items-center justify-end gap-1.5">
                        {!inv.completed && s.canSettle && (
                          <button className="btn-primary text-xs" onClick={() => setSettle(inv)}>
                            Mark as Settled
                          </button>
                        )}
                        {!inv.completed && !s.canSettle && (
                          <>
                            <button className="btn-secondary text-xs" onClick={() => setPay({ investorId: inv.id, type: bank ? 'EMI' : 'INTEREST' })}>
                              {bank ? 'Pay EMI' : 'Pay Interest'}
                            </button>
                            <button className="btn-primary text-xs" onClick={() => setPay({ investorId: inv.id, type: 'PRINCIPAL' })}>
                              {bank ? 'Prepay' : 'Repay Principal'}
                            </button>
                          </>
                        )}
                        <ActionsMenu
                          items={[
                            { label: 'View History', onClick: () => setHistory(inv) },
                            { label: 'Record Other Payment', hidden: inv.completed, onClick: () => setPay({ investorId: inv.id }) },
                            { label: bank ? 'Add Loan Amount Received' : 'Add Money Received', hidden: inv.completed, onClick: () => setPay({ investorId: inv.id, type: 'INVESTMENT' }) },
                            { label: 'Download Statement', onClick: () => downloadStatement(inv) },
                            { label: 'Edit Details', onClick: () => setForm(inv) },
                            { label: 'Reopen', hidden: !inv.completed, onClick: () => setReopen(inv) },
                            { label: 'Delete', danger: true, onClick: () => setRemove(inv) },
                          ]}
                        />
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <p className="text-xs text-brand-500">
          Investor interest is worked out each day on the principal left (30 days = 1 month), so repaying principal lowers it from that date. Each bank EMI first
          pays that month&apos;s interest, and the rest reduces the principal.
        </p>

        {form && <InvestorForm investor={form === 'new' ? null : form} onClose={() => setForm(null)} />}
        {history && <HistoryModal investorId={history.id} onClose={() => setHistory(null)} onEdit={(entry) => setPay({ investorId: history.id, entry })} onStatement={() => downloadStatement(history)} />}
        {/* After History, so an entry being edited opens on top of it. */}
        {pay && <InvestorPaymentForm investorId={pay.investorId} defaultType={pay.type} entry={pay.entry} onClose={() => setPay(null)} />}
        {settle && <SettleDialog investor={settle} onClose={() => setSettle(null)} />}
        {reopen && (
          <ConfirmDialog
            title="Reopen"
            message={`Make ${reopen.name} active again? Use this to add or correct entries.`}
            confirmLabel="Reopen"
            onConfirm={doReopen}
            onCancel={() => setReopen(null)}
          />
        )}
        {remove && (
          <ConfirmDialog
            title="Delete"
            message={
              (remove.transactionsCount ?? 0) > 0
                ? `Delete ${remove.name} and all ${remove.transactionsCount} of its entries (received ${formatCurrency(remove.summary.principalReceived)}, repaid ${formatCurrency(remove.summary.principalRepaid + remove.summary.interestPaid)})? This cannot be undone.`
                : `Delete ${remove.name}? This cannot be undone.`
            }
            confirmLabel="Delete"
            danger
            onConfirm={doRemove}
            onCancel={() => setRemove(null)}
          />
        )}
      </div>
    </RoleGate>
  );
}

function SettleDialog({ investor, onClose }: { investor: Investor; onClose: () => void }) {
  const [date, setDate] = useState(today());
  const [saving, setSaving] = useState(false);
  const unpaid = investor.kind === 'INVESTOR' ? Math.max(0, investor.summary.interestLeft) : 0;

  async function submit() {
    setSaving(true);
    try {
      await api.post(`/investors/${investor.id}/settle`, { date });
      toast.success(`${investor.name} marked as settled`);
      refreshInvestorData();
      onClose();
    } catch {
      // the API helper shows why
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={`Settle ${investor.name}`} onClose={onClose}>
      <div className="space-y-3 text-sm">
        <p>The full principal of {formatCurrency(investor.summary.principalReceived)} is repaid. Settling moves this to Completed and keeps all its history.</p>
        {unpaid > 0 && (
          <p className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-amber-800">
            Interest of <strong>{formatCurrency(unpaid)}</strong> is still unpaid. Record it with &quot;Pay Interest&quot; first if you are paying it.
          </p>
        )}
        <div>
          <label className="label" htmlFor="settle-date">Settled on</label>
          <input id="settle-date" type="date" className="input w-full" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div className="flex justify-end gap-2">
          <button className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={saving} onClick={submit}>
            {saving ? 'Saving...' : 'Mark as Settled'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function InvestorForm({ investor, onClose }: { investor: Investor | null; onClose: () => void }) {
  const isEdit = Boolean(investor);
  const { data: modes } = useSWR<{ id: string; name: string }[]>('/expense-config/payment-modes', fetcher);
  const [kind, setKind] = useState<InvestmentKind>(investor?.kind ?? 'INVESTOR');
  const [name, setName] = useState(investor?.name ?? '');
  const [phone, setPhone] = useState(investor?.phone ?? '');
  const [joinedDate, setJoinedDate] = useState(investor?.joinedDate ? investor.joinedDate.slice(0, 10) : today());
  const [amount, setAmount] = useState('');
  const [mode, setMode] = useState('');
  const [reference, setReference] = useState('');
  const [monthlyRate, setMonthlyRate] = useState(investor?.monthlyRate != null ? String(investor.monthlyRate) : '');
  // Bank: rate and tenure are entered the way banks quote them (% per year, years), or per month.
  const savedYearly = investor?.kind === 'BANK' && investor.annualRate != null;
  const [rateUnit, setRateUnit] = useState<'YEAR' | 'MONTH'>(investor && !savedYearly ? 'MONTH' : 'YEAR');
  const [bankRate, setBankRate] = useState(savedYearly ? String(investor!.annualRate) : investor?.kind === 'BANK' && investor.monthlyRate != null ? String(investor.monthlyRate) : '');
  const [tenureUnit, setTenureUnit] = useState<'YEARS' | 'MONTHS'>(investor ? 'MONTHS' : 'YEARS');
  const [tenure, setTenure] = useState(investor?.tenureMonths != null ? String(investor.tenureMonths) : '');
  const [emi, setEmi] = useState(investor?.emiAmount != null ? String(investor.emiAmount) : '');
  const [emiStart, setEmiStart] = useState(investor?.emiStartDate ? investor.emiStartDate.slice(0, 10) : '');
  const [email, setEmail] = useState(investor?.email ?? '');
  const [panNumber, setPanNumber] = useState(investor?.panNumber ?? '');
  const [bankDetails, setBankDetails] = useState(investor?.bankDetails ?? '');
  const [address, setAddress] = useState(investor?.address ?? '');
  const [notes, setNotes] = useState(investor?.notes ?? '');
  const [saving, setSaving] = useState(false);
  const bank = kind === 'BANK';

  const loanAmount = isEdit ? investor!.summary.principalReceived : Number(amount);
  const months = tenureUnit === 'YEARS' ? Math.round(Number(tenure) * 12) : Math.round(Number(tenure));
  const bankMonthly = rateUnit === 'YEAR' ? Number(bankRate) / 12 : Number(bankRate);
  const autoEmi = emiFor(loanAmount, bankMonthly, months);
  const shownEmi = Number(emi) > 0 ? Number(emi) : autoEmi;
  const totalPayable = shownEmi * months;
  const modeValue = mode || modes?.find((m) => m.name.toUpperCase() === 'SSS HDFC')?.name || modes?.[0]?.name || '';

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return toast.error(bank ? 'Enter the bank name' : 'Enter the investor name');
    if (bank && bankRate === '') return toast.error('Enter the rate of interest (0 if none)');
    if (!bank && monthlyRate === '') return toast.error('Enter the interest % per month (0 if none)');
    if (bank && !(months > 0)) return toast.error('Enter the tenure');
    setSaving(true);
    const payload: Record<string, unknown> = {
      kind,
      name: name.trim(),
      phone: phone.trim() || undefined,
      email: email.trim() || undefined,
      panNumber: panNumber.trim() || undefined,
      bankDetails: bankDetails.trim() || undefined,
      address: address.trim() || undefined,
      notes: notes.trim() || undefined,
      joinedDate,
      ...(bank
        ? {
            ...(rateUnit === 'YEAR' ? { annualRate: Number(bankRate) } : { monthlyRate: Number(bankRate) }),
            tenureMonths: months,
            emiAmount: emi ? Number(emi) : isEdit ? null : undefined,
            emiStartDate: emiStart || nextMonth(joinedDate),
          }
        : { monthlyRate: Number(monthlyRate) }),
    };
    try {
      if (isEdit && investor) {
        await api.patch(`/investors/${investor.id}`, payload);
        toast.success('Saved');
      } else {
        if (Number(amount) > 0) {
          payload.initialInvestment = Number(amount);
          payload.initialPaymentMode = modeValue || undefined;
          payload.initialReference = reference.trim() || undefined;
        }
        await api.post('/investors', payload);
        toast.success(bank ? 'Bank finance added' : 'Investor added');
      }
      refreshInvestorData();
      onClose();
    } catch {
      // the API helper shows why
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={isEdit ? `Edit ${investor?.name}` : 'Add Investor / Bank'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        {!isEdit && (
          <div className="grid grid-cols-2 gap-2">
            {(['INVESTOR', 'BANK'] as const).map((k) => (
              <label key={k} className={`flex items-start gap-2 rounded-lg border p-2.5 cursor-pointer ${kind === k ? 'border-brand-600 bg-brand-50' : 'border-brand-100'}`}>
                <input type="radio" name="kind" className="mt-0.5" checked={kind === k} onChange={() => setKind(k)} />
                <span className="text-sm">
                  <strong className="block text-brand-900">{k === 'BANK' ? 'Bank Finance' : 'Normal Investor'}</strong>
                  <span className="text-xs text-brand-500">{k === 'BANK' ? 'Loan repaid by fixed EMI' : 'Interest % per month on the balance'}</span>
                </span>
              </label>
            ))}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="inv-name">{bank ? 'Bank name *' : 'Investor name *'}</label>
            <input id="inv-name" className="input w-full" required value={name} onChange={(e) => setName(e.target.value)} placeholder={bank ? 'e.g. HDFC Bank business loan' : ''} />
          </div>
          <div>
            <label className="label" htmlFor="inv-phone">Phone</label>
            <input id="inv-phone" type="tel" className="input w-full" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </div>
        </div>

        {!isEdit && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="label" htmlFor="inv-amount">{bank ? 'Loan amount (₹)' : 'Principal received (₹)'}</label>
              <input id="inv-amount" type="number" step="0.01" min="0" className="input w-full" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor="inv-date">Received on</label>
              <input id="inv-date" type="date" className="input w-full" value={joinedDate} onChange={(e) => setJoinedDate(e.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor="inv-mode">Received in</label>
              <select id="inv-mode" className="input w-full" value={modeValue} onChange={(e) => setMode(e.target.value)}>
                {(modes ?? []).map((m) => (
                  <option key={m.id} value={m.name}>{m.name}</option>
                ))}
              </select>
            </div>
          </div>
        )}

        {bank ? (
          <div className="rounded-lg border border-brand-100 p-3 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:items-end">
              <div>
                <label className="label whitespace-nowrap" htmlFor="inv-brate">Rate of interest *</label>
                <div className="flex gap-1">
                  <input id="inv-brate" type="number" step="0.001" min="0" max="100" className="input w-full min-w-0" value={bankRate} onChange={(e) => setBankRate(e.target.value)} placeholder={rateUnit === 'YEAR' ? 'e.g. 18' : 'e.g. 1.5'} />
                  <select aria-label="Rate per" className="input w-auto px-2" value={rateUnit} onChange={(e) => setRateUnit(e.target.value as 'YEAR' | 'MONTH')}>
                    <option value="YEAR">% / year</option>
                    <option value="MONTH">% / month</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="label whitespace-nowrap" htmlFor="inv-tenure">Tenure *</label>
                <div className="flex gap-1">
                  <input id="inv-tenure" type="number" step={tenureUnit === 'YEARS' ? '0.5' : '1'} min="0" max={tenureUnit === 'YEARS' ? '50' : '600'} className="input w-full min-w-0" value={tenure} onChange={(e) => setTenure(e.target.value)} placeholder={tenureUnit === 'YEARS' ? 'e.g. 3' : 'e.g. 36'} />
                  <select aria-label="Tenure in" className="input w-auto px-2" value={tenureUnit} onChange={(e) => setTenureUnit(e.target.value as 'YEARS' | 'MONTHS')}>
                    <option value="YEARS">Years</option>
                    <option value="MONTHS">Months</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="label whitespace-nowrap" htmlFor="inv-emistart">First EMI date</label>
                <input id="inv-emistart" type="date" className="input w-full" value={emiStart || nextMonth(joinedDate)} onChange={(e) => setEmiStart(e.target.value)} />
              </div>
            </div>

            <div className="rounded-lg bg-brand-50 px-4 py-3" data-testid="emi-result">
              <p className="text-sm text-brand-600">Your EMI is</p>
              <p className="text-2xl font-bold text-brand-800">
                {shownEmi > 0 ? formatCurrency(Math.round(shownEmi)) : '₹ -'}
                <span className="text-sm font-medium text-brand-600"> / month</span>
              </p>
              {shownEmi > 0 && months > 0 && loanAmount > 0 && (
                <p className="text-xs text-brand-500 mt-1">
                  {months} EMIs{rateUnit === 'YEAR' && Number(bankRate) > 0 ? ` · ${Math.round((Number(bankRate) / 12) * 10000) / 10000}% per month` : ''} · Total interest{' '}
                  {formatCurrency(Math.round(totalPayable - loanAmount))} · Total payable {formatCurrency(Math.round(totalPayable))}
                </p>
              )}
            </div>

            <div>
              <label className="label" htmlFor="inv-emi">EMI from bank letter (₹, optional)</label>
              <input
                id="inv-emi"
                type="number"
                step="0.01"
                min="0"
                className="input w-full"
                value={emi}
                onChange={(e) => setEmi(e.target.value)}
                placeholder={autoEmi > 0 ? `${autoEmi} (worked out)` : 'Leave empty to use the worked-out EMI'}
              />
              <p className="text-xs text-brand-500 mt-1">
                Leave empty to use the worked-out EMI. If your bank&apos;s EMI differs by a few rupees, enter it here. If an EMI is not paid, its interest and principal carry
                forward to the next month.
              </p>
            </div>
          </div>
        ) : (
          <div>
            <label className="label" htmlFor="inv-mrate">Interest % per month *</label>
            <input id="inv-mrate" type="number" step="0.001" min="0" max="100" className="input w-full" value={monthlyRate} onChange={(e) => setMonthlyRate(e.target.value)} placeholder="e.g. 2 (use 0 if no interest)" />
            {Number(amount) > 0 && Number(monthlyRate) > 0 && (
              <p className="text-xs text-brand-500 mt-1">That is {formatCurrency((Number(amount) * Number(monthlyRate)) / 100)} interest per month on {formatCurrency(Number(amount))}.</p>
            )}
          </div>
        )}

        <details className="rounded-lg border border-brand-100">
          <summary className="cursor-pointer select-none px-3 py-2 text-sm font-medium text-brand-700">More details (optional)</summary>
          <div className="px-3 pb-3 pt-1 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {isEdit && (
                <div>
                  <label className="label" htmlFor="inv-start">Start date</label>
                  <input id="inv-start" type="date" className="input w-full" value={joinedDate} onChange={(e) => setJoinedDate(e.target.value)} />
                </div>
              )}
              {!isEdit && (
                <div>
                  <label className="label" htmlFor="inv-ref">Ref No / UTR</label>
                  <input id="inv-ref" className="input w-full" value={reference} onChange={(e) => setReference(e.target.value)} />
                </div>
              )}
              <div>
                <label className="label" htmlFor="inv-email">Email</label>
                <input id="inv-email" type="email" className="input w-full" value={email} onChange={(e) => setEmail(e.target.value)} />
              </div>
              <div>
                <label className="label" htmlFor="inv-pan">{bank ? 'Loan account no' : 'PAN'}</label>
                <input id="inv-pan" className="input w-full uppercase" value={panNumber} onChange={(e) => setPanNumber(e.target.value.toUpperCase())} />
              </div>
            </div>
            <div>
              <label className="label" htmlFor="inv-bank">Bank / UPI details</label>
              <input id="inv-bank" className="input w-full" value={bankDetails} onChange={(e) => setBankDetails(e.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor="inv-address">Address</label>
              <input id="inv-address" className="input w-full" value={address} onChange={(e) => setAddress(e.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor="inv-notes">Notes</label>
              <textarea id="inv-notes" rows={2} className="input w-full" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
          </div>
        </details>

        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? 'Saving...' : isEdit ? 'Save' : bank ? 'Add Bank Finance' : 'Add Investor'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function HistoryModal({
  investorId,
  onClose,
  onEdit,
  onStatement,
}: {
  investorId: string;
  onClose: () => void;
  onEdit: (entry: InvestorTransaction) => void;
  onStatement: () => void;
}) {
  const { data: inv } = useSWR<Investor>(`/investors/${investorId}`, fetcher);
  if (!inv) {
    return (
      <Modal title="History" onClose={onClose} wide>
        <InlineLoader />
      </Modal>
    );
  }
  const s = inv.summary;
  return (
    <Modal title={`${inv.name}: History`} onClose={onClose} wide>
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
            <span>Received <strong>{formatCurrency(s.principalReceived)}</strong></span>
            <span>Principal repaid <strong>{formatCurrency(s.principalRepaid)}</strong></span>
            <span>Principal left <strong className="text-amber-700">{formatCurrency(s.principalLeft)}</strong></span>
            <span>Interest paid <strong>{formatCurrency(s.interestPaid)}</strong></span>
            {!inv.completed && s.dueNow.total > 0 && (
              <span className="text-red-700">
                Due now <strong>{formatCurrency(s.dueNow.total)}</strong>
                {inv.kind === 'BANK' ? ` (Interest ${formatCurrency(s.dueNow.interest)} + Principal ${formatCurrency(s.dueNow.principal)})` : ''}
              </span>
            )}
          </div>
          <button className="btn-secondary text-sm" onClick={onStatement}>Download Statement</button>
        </div>
        <p className="text-xs text-brand-500">
          {terms(inv)} · started {formatDate(inv.joinedDate)}
          {inv.completed && inv.settledAt ? ` · settled ${formatDate(inv.settledAt)}` : ''}
          {inv.completed ? ' · reopen it to change entries' : ''}
        </p>
        <div className="overflow-x-auto rounded-lg border border-brand-100 max-h-96 overflow-y-auto">
          <table className="table-shell text-sm">
            <thead>
              <tr>
                <th>Date</th>
                <th>Entry</th>
                <th className="!text-right">Amount</th>
                <th>Paid By</th>
                <th>Ref No</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {!inv.transactions?.length && (
                <tr>
                  <td colSpan={6} className="text-center text-brand-400 py-6">No entries yet.</td>
                </tr>
              )}
              {inv.transactions?.map((tx) => (
                <tr key={tx.id}>
                  <td className="whitespace-nowrap">{formatDate(tx.date)}</td>
                  <td>
                    <span className={tx.type === 'INVESTMENT' ? 'font-medium text-emerald-700' : 'font-medium text-blue-700'}>{tx.label}</span>
                    {tx.split && (
                      <p className="text-xs text-brand-500">
                        Interest {formatCurrency(tx.split.interest)} + Principal {formatCurrency(tx.split.principal)}
                        {tx.split.advance ? ` + ${formatCurrency(tx.split.advance)} advance (used on the next EMI date)` : ''}
                      </p>
                    )}
                    {tx.notes && <p className="text-xs text-brand-500">{tx.notes}</p>}
                  </td>
                  <td className="text-right whitespace-nowrap font-semibold">{formatCurrency(tx.amount)}</td>
                  <td className="whitespace-nowrap">{tx.paymentMode || '-'}</td>
                  <td>{tx.reference || '-'}</td>
                  <td className="text-right whitespace-nowrap">
                    {!inv.completed && (
                      <button className="text-xs font-medium text-brand-700 hover:underline" onClick={() => onEdit(tx)}>
                        Edit
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex justify-end">
          <button className="btn-secondary" onClick={onClose}>Close</button>
        </div>
      </div>
    </Modal>
  );
}
