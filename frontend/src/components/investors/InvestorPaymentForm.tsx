'use client';

import { useEffect, useMemo, useState } from 'react';
import useSWR, { mutate as globalMutate } from 'swr';
import { fetcher } from '@/lib/swr';
import { api } from '@/lib/api';
import { toast } from '@/lib/toast';
import { formatCurrency, formatDate } from '@/lib/format';
import { Modal } from '@/components/Modal';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import type { Investor, InvestorTransaction, InvestorTransactionType, InvestmentKind } from '@/types';

/**
 * The one form for investor and bank finance money: used on the Investors page and on the
 * Payments page, so each payment is entered once and shows in both places.
 */

const TYPE_OPTIONS: Record<InvestmentKind, { value: InvestorTransactionType; label: string; help: string }[]> = {
  INVESTOR: [
    { value: 'INTEREST', label: 'Interest payment', help: 'Interest paid to the investor.' },
    { value: 'PRINCIPAL', label: 'Principal (asal) repayment', help: 'Part or all of the principal paid back. Interest goes down from this date.' },
    { value: 'INVESTMENT', label: 'Money received (principal)', help: 'More money the investor puts into the business.' },
  ],
  BANK: [
    { value: 'EMI', label: 'EMI payment', help: 'Pays what is due: interest first, then principal. Unpaid amounts carry forward to the next month.' },
    { value: 'PRINCIPAL', label: 'Principal prepayment', help: 'Extra amount paid to reduce the loan.' },
    { value: 'INTEREST', label: 'Interest / bank charges', help: 'Extra interest or charges outside the EMI.' },
    { value: 'INVESTMENT', label: 'Loan amount received', help: 'Money received from the bank.' },
  ],
};

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Refresh everything that shows these numbers. */
export const refreshInvestorData = () =>
  globalMutate((key) => typeof key === 'string' && (key.startsWith('/investors') || key.startsWith('/payments')));

export function InvestorPaymentForm({
  investorId,
  defaultType,
  entry,
  onClose,
}: {
  /** Leave empty to pick the investor or bank in the form (Payments page). */
  investorId?: string;
  defaultType?: InvestorTransactionType;
  /** Edit an existing entry. */
  entry?: InvestorTransaction;
  onClose: () => void;
}) {
  const [selectedId, setSelectedId] = useState(investorId ?? entry?.investorId ?? '');
  const { data: active } = useSWR<Investor[]>(!investorId && !entry ? '/investors?status=ACTIVE' : null, fetcher);
  const { data: investor } = useSWR<Investor>(selectedId ? `/investors/${selectedId}` : null, fetcher);
  const { data: modes } = useSWR<{ id: string; name: string }[]>('/expense-config/payment-modes', fetcher);

  const kind: InvestmentKind = investor?.kind ?? 'INVESTOR';
  const options = TYPE_OPTIONS[kind];
  const s = investor?.summary;

  const [type, setType] = useState<InvestorTransactionType | ''>(entry ? (entry.type === 'PAYOUT' ? 'INTEREST' : entry.type) : defaultType ?? '');
  const [amount, setAmount] = useState(entry ? String(entry.amount) : '');
  const [amountTouched, setAmountTouched] = useState(Boolean(entry));
  const [date, setDate] = useState(entry ? entry.date.slice(0, 10) : iso(new Date()));
  const [mode, setMode] = useState(entry?.paymentMode ?? '');
  const [reference, setReference] = useState(entry?.reference ?? '');
  const [notes, setNotes] = useState(entry?.notes ?? '');
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Pick a sensible type once we know whether this is a bank or an investor.
  useEffect(() => {
    if (!investor) return;
    if (!type || !TYPE_OPTIONS[investor.kind].some((o) => o.value === type)) setType(investor.kind === 'BANK' ? 'EMI' : 'INTEREST');
  }, [investor, type]);

  // Default payment mode: UPI-HDFC when it exists, otherwise the first one.
  useEffect(() => {
    if (mode || !modes?.length) return;
    setMode(modes.find((m) => m.name.toUpperCase() === 'UPI-HDFC')?.name ?? modes[0].name);
  }, [modes, mode]);

  const suggested = useMemo(() => {
    if (!s) return 0;
    if (type === 'INTEREST' && kind === 'INVESTOR') return Math.max(0, s.interestLeft);
    if (type === 'PRINCIPAL') return s.principalLeft;
    // Everything due now (carried forward included); when nothing is due, the next EMI.
    if (type === 'EMI') return s.dueNow.total > 0 ? s.dueNow.total : Math.max(0, Math.min(s.emi?.amount ?? 0, s.principalLeft * (1 + (investor?.monthlyRate ?? 0) / 100)) - s.advance);
    return 0;
  }, [s, type, kind, investor]);

  // Fill in the expected amount until the user types their own.
  useEffect(() => {
    if (!amountTouched) setAmount(suggested > 0 ? String(Math.round(suggested * 100) / 100) : '');
  }, [suggested, amountTouched]);

  const help = options.find((o) => o.value === type)?.help;
  const settled = investor?.completed;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedId) return toast.error('Choose the investor or bank');
    if (!type) return toast.error('Choose what this payment is');
    if (!(Number(amount) > 0)) return toast.error('Enter the amount');
    setSaving(true);
    const body = { type, amount: Number(amount), date, paymentMode: mode || undefined, reference: reference.trim() || undefined, notes: notes.trim() || undefined };
    try {
      if (entry) {
        await api.patch(`/investors/transactions/${entry.id}`, body);
        toast.success('Entry updated');
      } else {
        await api.post(`/investors/${selectedId}/transactions`, body);
        toast.success(`${formatCurrency(Number(amount))} recorded for ${investor?.name ?? ''}`);
      }
      refreshInvestorData();
      onClose();
    } catch {
      // the API helper shows the error
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!entry) return;
    try {
      await api.delete(`/investors/transactions/${entry.id}`);
      toast.success('Entry deleted');
      refreshInvestorData();
      onClose();
    } catch {
      setConfirmDelete(false);
    }
  }

  const title = entry ? `Edit Entry${investor ? `: ${investor.name}` : ''}` : investor ? `Payment: ${investor.name}` : 'Investor / Bank Payment';

  return (
    <Modal title={title} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        {!investorId && !entry && (
          <div>
            <label className="label" htmlFor="ip-investor">Investor / Bank *</label>
            <select id="ip-investor" className="input w-full" value={selectedId} onChange={(e) => { setSelectedId(e.target.value); setType(''); setAmountTouched(false); }}>
              <option value="">Choose...</option>
              {(active ?? []).map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name} ({i.kind === 'BANK' ? 'Bank Finance' : 'Investor'})
                </option>
              ))}
            </select>
            {active && active.length === 0 && <p className="text-xs text-brand-500 mt-1">No active investors or bank finance. Add one on the Investors page first.</p>}
          </div>
        )}

        {settled && (
          <p className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-sm text-amber-800">This is settled. Reopen it on the Investors page to add or change entries.</p>
        )}

        {s && (
          <div className="rounded-lg border border-brand-100 bg-brand-50/60 p-3 text-sm grid grid-cols-2 gap-x-4 gap-y-1">
            <span className="text-brand-600">Principal left</span>
            <strong className="text-right">{formatCurrency(s.principalLeft)}</strong>
            {kind === 'INVESTOR' ? (
              <>
                <span className="text-brand-600">Interest due now</span>
                <strong className="text-right">{s.interestLeft < 0 ? `${formatCurrency(-s.interestLeft)} paid ahead` : formatCurrency(s.interestLeft)}</strong>
                <span className="text-brand-600">Interest per month</span>
                <span className="text-right">{formatCurrency(s.monthlyPayment)} ({investor?.monthlyRate ?? 0}%)</span>
              </>
            ) : (
              <>
                <span className="text-brand-600">EMI</span>
                <strong className="text-right">{formatCurrency(s.emi?.amount ?? 0)}</strong>
                <span className={s.dueNow.total > 0 ? 'text-red-700' : 'text-brand-600'}>Due now</span>
                <strong className={`text-right ${s.dueNow.total > 0 ? 'text-red-700' : ''}`}>
                  {formatCurrency(s.dueNow.total)}
                  {s.dueNow.total > 0 && (
                    <span className="block text-xs font-normal">
                      Interest {formatCurrency(s.dueNow.interest)} + Principal {formatCurrency(s.dueNow.principal)}
                    </span>
                  )}
                </strong>
                {s.advance > 0 && (
                  <>
                    <span className="text-brand-600">Paid in advance</span>
                    <span className="text-right">{formatCurrency(s.advance)}</span>
                  </>
                )}
                <span className="text-brand-600">EMIs paid</span>
                <span className="text-right">
                  {s.emi?.paid ?? 0}
                  {s.emi?.tenure ? ` of ${s.emi.tenure}` : ''}
                  {s.emi?.nextDate ? ` · next ${formatDate(s.emi.nextDate)}` : ''}
                </span>
              </>
            )}
          </div>
        )}

        {investor && (
          <div>
            <label className="label" htmlFor="ip-type">Payment for *</label>
            <select id="ip-type" className="input w-full" value={type} onChange={(e) => { setType(e.target.value as InvestorTransactionType); setAmountTouched(false); }}>
              {options.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
            {help && <p className="text-xs text-brand-500 mt-1">{help}</p>}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="label" htmlFor="ip-amount">Amount (₹) *</label>
            <input
              id="ip-amount"
              type="number"
              step="0.01"
              min="0.01"
              required
              className="input w-full font-bold"
              value={amount}
              onChange={(e) => { setAmount(e.target.value); setAmountTouched(true); }}
            />
          </div>
          <div>
            <label className="label" htmlFor="ip-date">Date *</label>
            <input id="ip-date" type="date" required className="input w-full" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="ip-mode">Paid by</label>
            <select id="ip-mode" className="input w-full" value={mode} onChange={(e) => setMode(e.target.value)}>
              {mode && !(modes ?? []).some((m) => m.name === mode) && <option value={mode}>{mode}</option>}
              {(modes ?? []).map((m) => (
                <option key={m.id} value={m.name}>{m.name}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="ip-ref">Ref No / UTR</label>
            <input id="ip-ref" className="input w-full" value={reference} onChange={(e) => setReference(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="ip-notes">Notes</label>
            <input id="ip-notes" className="input w-full" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 pt-1">
          <div>
            {entry && !settled && (
              <button type="button" className="text-sm font-medium text-red-600 hover:underline" onClick={() => setConfirmDelete(true)}>
                Delete entry
              </button>
            )}
          </div>
          <div className="flex gap-2">
            <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={saving || !investor || settled}>
              {saving ? 'Saving...' : entry ? 'Save' : 'Record Payment'}
            </button>
          </div>
        </div>
      </form>
      {confirmDelete && entry && (
        <ConfirmDialog
          title="Delete Entry"
          message={`Delete this ${formatCurrency(entry.amount)} entry from ${formatDate(entry.date)}? Balances are worked out again.`}
          confirmLabel="Delete"
          danger
          onConfirm={remove}
          onCancel={() => setConfirmDelete(false)}
        />
      )}
    </Modal>
  );
}
