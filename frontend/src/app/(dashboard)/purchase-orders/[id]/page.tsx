'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import useSWR from 'swr';
import { fetcher } from '@/lib/swr';
import { api, ApiError, getAccessToken, assetUrl } from '@/lib/api';
import { useAuth } from '@/context/AuthContext';
import { RoleGate } from '@/components/RoleGate';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Chip, type ChipColor } from '@/components/StatusBadge';
import { StatCard } from '@/components/StatCard';
import { PurchaseProcessTracker } from '@/components/PurchaseProcessTracker';
import { formatCurrency, formatDate } from '@/lib/format';
import { PURCHASE_STATUS_LABEL } from '@/types';
import { WhatsAppModal } from '@/components/WhatsAppModal';
import { WhatsAppActionButton } from '@/components/WhatsAppActionButton';
import { useWhatsApp } from '@/hooks/useWhatsApp';
import type { Purchase, PurchaseStatus } from '@/types';

const STATUS_CHIP: Record<PurchaseStatus, ChipColor> = {
  PENDING_APPROVAL: 'amber',
  APPROVED: 'blue',
  RECORDED: 'green',
  CANCELLED: 'red',
};

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api';

function PurchaseDetailContent() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { hasRole } = useAuth();
  const { data: purchase, isLoading, mutate } = useSWR<Purchase>(`/purchase-orders/${id}`, fetcher);
  const [notice, setNotice] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [approving, setApproving] = useState(false);
  const [receiving, setReceiving] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [recordDirectOpen, setRecordDirectOpen] = useState(false);
  const [recordingDirect, setRecordingDirect] = useState(false);
  const {
    showModal,
    whatsappOptions,
    openWhatsApp,
    closeWhatsApp,
  } = useWhatsApp();

  // The automatic post-approval WhatsApp send runs server-side, after the
  // approve request has already returned - poll while it's in flight
  // (PENDING/SENDING) so the tracker's WhatsApp step reflects real status
  // instead of freezing on "Sending..." forever. Stops itself the instant
  // the status settles to SENT/FAILED (or the purchase isn't approved at
  // all yet), so this is never a continuous/idle poll.
  useEffect(() => {
    if (purchase?.status === 'PENDING_APPROVAL' || purchase?.status === 'CANCELLED') return;
    if (purchase?.whatsappStatus !== 'PENDING' && purchase?.whatsappStatus !== 'SENDING') return;
    const t = setInterval(() => mutate(), 1500);
    return () => clearInterval(t);
  }, [purchase?.status, purchase?.whatsappStatus, mutate]);

  async function handleCancel() {
    setCancelling(true);
    setNotice(null);
    try {
      await api.post(`/purchase-orders/${id}/cancel`);
      setCancelOpen(false);
      mutate();
    } catch (err) {
      setNotice(err instanceof ApiError ? err.message : 'Failed to cancel purchase');
      setCancelOpen(false);
    } finally {
      setCancelling(false);
    }
  }

  async function handleApprove() {
    setApproving(true);
    setNotice(null);
    try {
      await api.post(`/purchase-orders/${id}/approve`);
      mutate();
    } catch (err) {
      setNotice(err instanceof ApiError ? err.message : 'Failed to approve purchase');
    } finally {
      setApproving(false);
    }
  }

  async function handleReceive() {
    setReceiving(true);
    setNotice(null);
    try {
      await api.post(`/purchase-orders/${id}/receive`);
      mutate();
    } catch (err) {
      setNotice(err instanceof ApiError ? err.message : 'Failed to mark purchase as received');
    } finally {
      setReceiving(false);
    }
  }

  async function handleRecordDirect() {
    setRecordingDirect(true);
    setNotice(null);
    try {
      await api.post(`/purchase-orders/${id}/record-direct`);
      setRecordDirectOpen(false);
      mutate();
    } catch (err) {
      setNotice(err instanceof ApiError ? err.message : 'Failed to record purchase directly');
      setRecordDirectOpen(false);
    } finally {
      setRecordingDirect(false);
    }
  }

  async function handleRetryWhatsapp() {
    setRetrying(true);
    setNotice(null);
    try {
      await api.post(`/purchase-orders/${id}/send-whatsapp`);
      mutate();
    } catch (err) {
      setNotice(err instanceof ApiError ? err.message : 'Failed to send WhatsApp');
    } finally {
      setRetrying(false);
    }
  }

  async function downloadPdf() {
    setDownloading(true);
    try {
      const token = getAccessToken();
      const res = await fetch(`${API_BASE_URL}/purchase-orders/${id}/pdf`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        credentials: 'include',
      });
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${purchase?.purchaseNumber ?? 'purchase'}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setDownloading(false);
    }
  }

  function handleSendWhatsApp() {
    if (!purchase) return;
    openWhatsApp({
      recipientName: (purchase.supplier?.name ?? '') || 'Supplier',
      recipientPhone: purchase.supplier?.phone ?? undefined,
      defaultMessage: `Purchase ${purchase.purchaseNumber}\nTotal: ₹${purchase.totalValue}`,
    });
  }

  if (isLoading || !purchase) return <p className="text-brand-400 text-sm">Loading purchase...</p>;

  const cancelled = purchase.status === 'CANCELLED';
  // Board-feet (timber) lines only - a plain Sheet/Liquid/Count material
  // has no dimensions and contributes nothing here. Qty is already stored
  // in Board Feet for those lines, so CFT is just Qty/12 (1 CFT = 12 BF).
  const totalCft = purchase.items
    .filter((i) => i.rawMaterial?.measurementKind === 'BOARD_FEET')
    .reduce((s, i) => s + i.quantity / 12, 0);

  return (
    <div className="space-y-6">
      <div>
        <button className="text-sm text-brand-500 hover:underline mb-2" onClick={() => router.push('/purchase-orders')}>
          &larr; Purchase Orders
        </button>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-2xl font-bold text-brand-900">{purchase.purchaseNumber}</h1>
              <Chip color={STATUS_CHIP[purchase.status]} label={PURCHASE_STATUS_LABEL[purchase.status]} />
            </div>
            <p className="text-sm text-brand-500 mt-1">
              {purchase.supplier?.name}
              {purchase.supplier?.phone && ` · ${purchase.supplier.phone}`}
            </p>
          </div>
          <div className="flex gap-2">
            <button className="btn-secondary" onClick={downloadPdf} disabled={downloading}>
              {downloading ? 'Preparing...' : 'Download PDF'}
            </button>
            {(purchase.status === 'APPROVED' || purchase.status === 'RECORDED') && purchase.supplier?.phone && (
              <button className="btn-secondary" onClick={handleRetryWhatsapp} disabled={retrying}>
                {retrying ? 'Sending...' : 'Send PO PDF via WhatsApp'}
              </button>
            )}
            {purchase.supplier?.phone && (
              <WhatsAppActionButton
                recipientName={purchase.supplier?.name || 'Supplier'}
                recipientPhone={purchase.supplier?.phone}
                onClick={handleSendWhatsApp}
                size="md"
              />
            )}
            {!cancelled && (
              <>
                <button className="btn-secondary" onClick={() => router.push(`/purchase-orders?edit=${purchase.id}`)}>
                  Edit
                </button>
                <button className="btn-secondary text-red-600 border-red-200 hover:bg-red-50" onClick={() => setCancelOpen(true)}>
                  Cancel Purchase
                </button>
                {hasRole('SUPERADMIN') && (purchase.status === 'PENDING_APPROVAL' || purchase.status === 'APPROVED') && (
                  <button className="btn-secondary text-emerald-700 border-emerald-200 hover:bg-emerald-50" onClick={() => setRecordDirectOpen(true)}>
                    Mark as Old (Skip Approval)
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {notice && <p className="text-sm text-brand-700 bg-brand-50 border border-brand-100 rounded-lg px-3 py-2">{notice}</p>}
      {cancelled && (
        <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
          {purchase.receivedAt
            ? 'This purchase was cancelled - its stock and supplier balance impact has been reversed.'
            : purchase.approvedAt
              ? 'This purchase was cancelled after approval but before receipt - its supplier balance impact has been reversed; stock was never affected.'
              : 'This purchase was cancelled before approval - it never affected stock or the supplier balance.'}
        </p>
      )}

      <PurchaseProcessTracker
        purchase={purchase}
        canApprove={hasRole('SUPERADMIN')}
        approving={approving}
        onApprove={handleApprove}
        canReceive={hasRole('ADMIN')}
        receiving={receiving}
        onReceive={handleReceive}
        onRetryWhatsapp={handleRetryWhatsapp}
        retrying={retrying}
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <StatCard label="Purchase Date" value={formatDate(purchase.purchaseDate)} />
        <StatCard label="Total" value={formatCurrency(purchase.totalValue)} />
        {purchase.approvedBy && purchase.approvedAt && (
          <StatCard label="Approved By" value={purchase.approvedBy.name} sub={formatDate(purchase.approvedAt)} />
        )}
        {purchase.receivedBy && purchase.receivedAt && (
          <StatCard label="Received By" value={purchase.receivedBy.name} sub={formatDate(purchase.receivedAt)} />
        )}
      </div>

      <div className="card overflow-x-auto">
        <div className="px-5 py-4 border-b border-brand-100">
          <h2 className="font-semibold text-brand-900">Items</h2>
        </div>
        <table className="table-shell">
          <thead>
            <tr>
              <th>Material</th>
              <th className="!text-right">Width</th>
              <th className="!text-right">Thickness</th>
              <th className="!text-right">Length</th>
              <th className="!text-right">Pieces</th>
              <th className="!text-right">CFT</th>
              <th className="!text-right">Qty</th>
              <th>Unit</th>
              <th>Rate</th>
              <th>Total</th>
            </tr>
          </thead>
          <tbody>
            {purchase.items.map((item) => {
              // These five columns only ever apply to a board-feet (timber)
              // line - a plain Sheet/Liquid/Count material has no
              // dimensions at all, so they just show "-" for those rows.
              const isBoardFeet = item.rawMaterial?.measurementKind === 'BOARD_FEET';
              return (
                <tr key={item.id}>
                  <td className="font-medium">{item.rawMaterial?.name}</td>
                  <td className="text-right">{isBoardFeet ? `${item.widthIn}w` : '-'}</td>
                  <td className="text-right">{isBoardFeet ? `${item.thicknessIn}t` : '-'}</td>
                  <td className="text-right">{isBoardFeet ? `${item.lengthFt}l` : '-'}</td>
                  <td className="text-right">{isBoardFeet ? item.pieces : '-'}</td>
                  <td className="text-right">{isBoardFeet ? (item.quantity / 12).toFixed(2) : '-'}</td>
                  <td className="text-right">{item.quantity}</td>
                  <td className="text-brand-500">{item.rawMaterial?.unit}</td>
                  <td>
                    {/* Timber is priced per CFT, not per Board Foot - unitPrice is
                        stored as its per-BF equivalent (see Purchase Orders'
                        handleSubmit), so show it back out as the /CFT rate that
                        was actually agreed with the supplier. */}
                    {isBoardFeet ? `${formatCurrency(item.unitPrice * 12)}/CFT` : formatCurrency(item.unitPrice)}
                  </td>
                  <td className="font-medium">{formatCurrency(item.quantity * item.unitPrice)}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={5}></td>
              <td className="text-right font-semibold text-ink">{totalCft > 0 ? `${totalCft.toFixed(2)} CFT` : ''}</td>
              <td colSpan={3} className="text-right font-semibold text-ink">
                Total
              </td>
              <td className="font-semibold text-ink">{formatCurrency(purchase.totalValue)}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      {purchase.notes && (
        <div className="card p-5">
          <h2 className="font-semibold text-brand-900 mb-2">Notes</h2>
          <p className="text-sm text-brand-600">{purchase.notes}</p>
        </div>
      )}

      {purchase.referenceImage && (
        <div className="card p-5">
          <h2 className="font-semibold text-brand-900 mb-3">Model Image</h2>
          <a href={assetUrl(purchase.referenceImage.url) ?? '#'} target="_blank" rel="noreferrer">
            <img
              src={assetUrl(purchase.referenceImage.url) ?? ''}
              alt={purchase.referenceImage.fileName}
              className="h-24 w-24 object-cover rounded-md border border-brand-200"
            />
          </a>
          {purchase.referenceImage.modelNo && <p className="text-xs text-brand-500 mt-1">{purchase.referenceImage.modelNo}</p>}
        </div>
      )}

      {cancelOpen && (
        <ConfirmDialog
          title="Cancel Purchase"
          message={`Cancel ${purchase.purchaseNumber}? ${
            purchase.status === 'RECORDED'
              ? 'This reverses its stock and supplier balance impact.'
              : purchase.status === 'APPROVED'
                ? 'This reverses its supplier balance impact (stock was never added since it has not been received yet).'
                : 'It has not been approved yet, so nothing to reverse.'
          } This cannot be undone.`}
          confirmLabel={cancelling ? 'Cancelling...' : 'Cancel Purchase'}
          danger
          onConfirm={handleCancel}
          onCancel={() => setCancelOpen(false)}
        />
      )}

      {recordDirectOpen && (
        <ConfirmDialog
          title="Mark as Old Purchase"
          message={`Mark ${purchase.purchaseNumber} as an old/already-happened purchase? It will skip ${
            purchase.status === 'PENDING_APPROVAL' ? 'Approve and Receive' : 'Receive'
          } and go straight to Recorded - stock and supplier balance update immediately.`}
          confirmLabel={recordingDirect ? 'Recording...' : 'Mark as Old'}
          onConfirm={handleRecordDirect}
          onCancel={() => setRecordDirectOpen(false)}
        />
      )}

      {showModal && whatsappOptions && (
        <WhatsAppModal
          onClose={closeWhatsApp}
          recipientInfo={{
            name: whatsappOptions.recipientName,
            phone: whatsappOptions.recipientPhone,
          }}
          defaultMessage={whatsappOptions.defaultMessage}
          onSuccess={() => mutate()}
        />
      )}
    </div>
  );
}

export default function PurchaseDetailPage() {
  return (
    <RoleGate minRole="ADMIN">
      <PurchaseDetailContent />
    </RoleGate>
  );
}
