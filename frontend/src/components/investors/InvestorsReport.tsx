'use client';

import { useState } from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import { fetcher } from '@/lib/swr';
import { toast } from '@/lib/toast';
import { downloadPdf } from '@/lib/sharePdf';
import { formatCurrency, formatDate } from '@/lib/format';
import { Chip } from '@/components/StatusBadge';
import { InlineLoader } from '@/components/PageLoader';
import type { InvestorSummary, InvestorTransactionType, InvestmentKind } from '@/types';

interface ReportRow extends InvestorSummary {
  id: string;
  name: string;
  kind: InvestmentKind;
  status: 'ACTIVE' | 'SETTLED';
  settledAt: string | null;
  rate: string;
  period: { received: number; interestPaid: number; principalRepaid: number };
}

interface InvestorsReportData {
  totals: {
    principalReceived: number;
    fromBanks: number;
    fromInvestors: number;
    principalRepaid: number;
    principalLeft: number;
    interestDue: number;
    interestPaid: number;
    investorInterestLeft: number;
    dueNow: number;
    bankDueNow: number;
    bankInterestLeft: number;
    active: number;
    settled: number;
    period: { received: number; interestPaid: number; principalRepaid: number };
  };
  rows: ReportRow[];
  history: {
    id: string;
    date: string;
    name: string;
    kind: InvestmentKind;
    type: InvestorTransactionType;
    label: string;
    amount: number;
    interest: number;
    principal: number;
    direction: 'IN' | 'OUT';
    mode: string | null;
    reference: string | null;
  }[];
}

/** Investors & bank finance, shown on the Reports page. Payments follow the chosen period; balances are as of today. */
export function InvestorsReport({ range, periodLabel }: { range: { from: string; to: string }; periodLabel: string }) {
  const qs = new URLSearchParams({ ...(range.from ? { from: range.from } : {}), ...(range.to ? { to: range.to } : {}) });
  const { data } = useSWR<InvestorsReportData>(`/investors/report?${qs}`, fetcher, { keepPreviousData: true });
  const [showAll, setShowAll] = useState(false);
  const [downloading, setDownloading] = useState(false);

  async function download() {
    setDownloading(true);
    try {
      await downloadPdf(`/investors/report-pdf?${new URLSearchParams({ ...Object.fromEntries(qs), periodLabel })}`, `Investors_Finance_${range.from || 'all'}_${range.to || 'now'}.pdf`);
      toast.success('Report downloaded');
    } catch {
      toast.error('Failed to download the report');
    } finally {
      setDownloading(false);
    }
  }

  const t = data?.totals;
  const history = showAll ? data?.history ?? [] : (data?.history ?? []).slice(0, 15);

  return (
    <section id="investors" className="card p-4 sm:p-5 space-y-4 scroll-mt-24">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-brand-900">Investors &amp; Bank Finance</h2>
          <p className="text-sm text-brand-500">Balances are as of today. &quot;In this period&quot; and the payment history follow the period above ({periodLabel}).</p>
        </div>
        <div className="flex gap-2">
          <Link href="/investors" className="btn-secondary text-sm">Open Investors</Link>
          <button className="btn-secondary text-sm" onClick={download} disabled={downloading || !data}>
            {downloading ? 'Preparing...' : 'Download PDF'}
          </button>
        </div>
      </div>

      {!data || !t ? (
        <InlineLoader />
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-sm">
            <Figure label="Total received" value={t.principalReceived} sub={`Bank ${formatCurrency(t.fromBanks)} · Investors ${formatCurrency(t.fromInvestors)}`} />
            <Figure label="Principal repaid" value={t.principalRepaid} sub={`Left to repay ${formatCurrency(t.principalLeft)}`} />
            <Figure label="Due now" value={t.dueNow} sub={`Bank EMIs ${formatCurrency(t.bankDueNow)} · Investor interest ${formatCurrency(t.investorInterestLeft)}`} />
            <Figure label="Interest paid" value={t.interestPaid} sub={`Bank interest still to come ${formatCurrency(t.bankInterestLeft)} · ${t.active} active, ${t.settled} settled`} />
          </div>

          <p className="text-sm rounded-lg bg-brand-50/70 px-3 py-2">
            <strong>In this period:</strong> received {formatCurrency(t.period.received)} · interest paid {formatCurrency(t.period.interestPaid)} · principal repaid{' '}
            {formatCurrency(t.period.principalRepaid)}
          </p>

          <div className="overflow-x-auto">
            <table className="table-shell text-sm">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Status</th>
                  <th className="!text-right">Received</th>
                  <th className="!text-right">Principal Repaid</th>
                  <th className="!text-right">Principal Left</th>
                  <th className="!text-right">Interest Paid</th>
                  <th className="!text-right">Interest Left</th>
                  <th className="!text-right">Due Now</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.length === 0 && (
                  <tr>
                    <td colSpan={8} className="text-center text-brand-400 py-6">No investors or bank finance yet.</td>
                  </tr>
                )}
                {data.rows.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <p className="font-semibold text-brand-900">{r.name}</p>
                      <p className="text-xs text-brand-500">
                        {r.kind === 'BANK' ? 'Bank finance' : 'Investor'} · {r.rate}
                      </p>
                    </td>
                    <td>
                      {r.status === 'SETTLED' ? (
                        <Chip color="green" label={r.settledAt ? `Settled ${formatDate(r.settledAt)}` : 'Settled'} />
                      ) : (
                        <Chip color="amber" label="Active" />
                      )}
                    </td>
                    <td className="text-right whitespace-nowrap">{formatCurrency(r.principalReceived)}</td>
                    <td className="text-right whitespace-nowrap">{formatCurrency(r.principalRepaid)}</td>
                    <td className="text-right whitespace-nowrap font-semibold">{formatCurrency(r.principalLeft)}</td>
                    <td className="text-right whitespace-nowrap">{formatCurrency(r.interestPaid)}</td>
                    <td className="text-right whitespace-nowrap">
                      {r.kind === 'BANK' ? (
                        <>
                          {formatCurrency(r.interestLeft)}
                          <p className="text-xs text-brand-500">in future EMIs</p>
                        </>
                      ) : r.status === 'SETTLED' ? (
                        '-'
                      ) : (
                        formatCurrency(Math.max(0, r.interestLeft))
                      )}
                    </td>
                    <td className={`text-right whitespace-nowrap font-semibold ${r.status === 'ACTIVE' && r.dueNow.total > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                      {r.status === 'ACTIVE' ? formatCurrency(r.dueNow.total) : '-'}
                      {r.kind === 'BANK' && r.status === 'ACTIVE' && r.dueNow.total > 0 && (
                        <p className="text-xs font-normal">
                          Int {formatCurrency(r.dueNow.interest)} + Prin {formatCurrency(r.dueNow.principal)}
                        </p>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div>
            <h3 className="text-sm font-semibold text-brand-900 mb-2">Payment history ({data.history.length})</h3>
            <div className="overflow-x-auto">
              <table className="table-shell text-sm">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Name</th>
                    <th>Entry</th>
                    <th>In / Out</th>
                    <th className="!text-right">Amount</th>
                    <th>Mode</th>
                    <th>Ref No</th>
                  </tr>
                </thead>
                <tbody>
                  {data.history.length === 0 && (
                    <tr>
                      <td colSpan={7} className="text-center text-brand-400 py-6">No payments in this period.</td>
                    </tr>
                  )}
                  {history.map((h) => (
                    <tr key={h.id}>
                      <td className="whitespace-nowrap">{formatDate(h.date)}</td>
                      <td>{h.name}</td>
                      <td>
                        {h.label}
                        {h.type === 'EMI' && (
                          <p className="text-xs text-brand-500">
                            Interest {formatCurrency(h.interest)} + Principal {formatCurrency(h.principal)}
                          </p>
                        )}
                      </td>
                      <td className={h.direction === 'IN' ? 'text-emerald-600' : 'text-red-600'}>{h.direction === 'IN' ? 'In' : 'Out'}</td>
                      <td className="text-right whitespace-nowrap font-medium">{formatCurrency(h.amount)}</td>
                      <td>{h.mode || '-'}</td>
                      <td>{h.reference || '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {data.history.length > 15 && (
              <button className="mt-2 text-sm font-medium text-brand-700 hover:underline" onClick={() => setShowAll((v) => !v)}>
                {showAll ? 'Show less' : `Show all ${data.history.length}`}
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}

function Figure({ label, value, sub }: { label: string; value: number; sub: string }) {
  return (
    <div className="rounded-lg border border-brand-100 p-3">
      <p className="text-xs uppercase tracking-wide text-brand-500">{label}</p>
      <p className="text-lg font-bold text-brand-900">{formatCurrency(value)}</p>
      <p className="text-xs text-brand-500">{sub}</p>
    </div>
  );
}
