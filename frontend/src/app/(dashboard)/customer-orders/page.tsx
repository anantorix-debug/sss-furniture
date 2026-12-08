'use client';

import { useEffect, useState } from 'react';
import useSWR from 'swr';
import { fetcher } from '@/lib/swr';
import { api, ApiError, getAccessToken } from '@/lib/api';
import { useAuth } from '@/context/AuthContext';
import { formatCurrency, formatDate, toDateInputValue } from '@/lib/format';
import { Modal } from '@/components/Modal';
import { ItemSpecsEditor, specsPayload } from '@/components/ItemSpecsEditor';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { StatusBadge, BalanceBadge, Chip, type ChipColor } from '@/components/StatusBadge';
import { ViewField } from '@/components/ViewField';
import { StatCard } from '@/components/StatCard';
import { PaymentsPanel } from '@/components/PaymentsPanel';
import { FormRow, FormField } from '@/components/orders/OrderFormFields';
import { AssignProductionModal, type AssignProductionPayload } from '@/components/AssignProductionModal';
import { WorkItemTimelineCard } from '@/components/WorkItemTimelineCard';
import { ActionsMenu } from '@/components/ActionsMenu';
import { RoleGate } from '@/components/RoleGate';
import { ModelNoPicker } from '@/components/ModelNoPicker';
import { ProductSelector } from '@/components/ProductSelector';
import type { CompanyProductEntry } from '@/lib/companyProducts';
import { GalleryGrid } from '@/components/GalleryGrid';
import type { GalleryImage, ItemSpecs } from '@/types';
import { assetUrl } from '@/lib/api';
import { downloadCsv } from '@/lib/csv';
import { Pagination, type PaginatedResult } from '@/components/Pagination';
import { WhatsAppModal } from '@/components/WhatsAppModal';
import { WhatsAppActionButton } from '@/components/WhatsAppActionButton';
import { useWhatsApp } from '@/hooks/useWhatsApp';
import { useForceable } from '@/hooks/useForceable';
import { sharePdf } from '@/lib/sharePdf';

// Red alert for Pending orders whose delivery date is 2 days away or less,
// including today and overdue. Compared by calendar day in local time.
function deliveryAlert(order: CustomerOrder): { label: string } | null {
  if (order.deliveryStatus !== 'PENDING' || !order.actualDeliveryDate) return null;
  const [y, m, d] = order.actualDeliveryDate.slice(0, 10).split('-').map(Number);
  const now = new Date();
  const days = Math.round((Date.UTC(y, m - 1, d) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
  if (days > 2) return null;
  if (days < 0) return { label: `Overdue ${-days} day${days === -1 ? '' : 's'}` };
  if (days === 0) return { label: 'Due today' };
  return { label: days === 1 ? 'Due tomorrow' : 'Due in 2 days' };
}

interface CustomerOrderSummary {
  orders: number;
  pending: number;
  delivered: number;
  cancelled: number;
  orderValue?: number;
  received?: number;
  balanceDue?: number;
  dueOrders?: number;
}
import { buildCustomerOrderMessage } from '@/lib/orderMessages';
import { OrderWorkEntriesPanel, type StagedWorkEntry } from '@/components/OrderWorkEntriesPanel';
import { HoverPreview } from '@/components/HoverPreview';
import { SuccessTick } from '@/components/SuccessTick';
import type { CustomerOrder, CustomerOrderItem, DeliveryStatus, Product, CarpenterWorkItem } from '@/types';
import { ImportButton } from '@/components/ImportButton';
import { SizePicker } from '@/components/SizePicker';
import { ColourPicker } from '@/components/ColourPicker';
import { AccountStrip } from '@/components/reports/AccountStrip';

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api';

interface ItemRow {
  productId?: string;
  modelNo?: string;
  productName: string;
  category: string;
  size: string;
  sizeUnit: string;
  color: string;
  quantity: string;
  unitPrice: string;
  availableQuantity?: number;
  referenceImageId?: string;
  referenceImage?: GalleryImage | null;
  specs?: ItemSpecs;
}

const emptyRow: ItemRow = { productName: '', category: '', size: '', sizeUnit: '', color: '', quantity: '1', unitPrice: '' };

const emptyForm = {
  orderId: 'SSS-',
  orderDate: new Date().toISOString().slice(0, 10),
  customerName: '',
  phone: '',
  address: '',
  size: '',
  sizeUnit: '',
  actualDeliveryDate: '',
  deliveryStatus: 'PENDING' as DeliveryStatus,
};

function CustomerOrdersContent() {
  const { hasRole } = useAuth();
  const { forcePrompt, closeForcePrompt, runForceable } = useForceable();
  const [editModelNoDateFor, setEditModelNoDateFor] = useState<CustomerOrder | null>(null);
  const [search, setSearch] = useState('');
  // Reports links here with ?search=<customer name> to show that customer's orders.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get('search');
    if (q) setSearch(q);
  }, []);
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const { data: result, isLoading, mutate } = useSWR<PaginatedResult<CustomerOrder> & { summary?: CustomerOrderSummary }>(
    `/customer-orders?${new URLSearchParams({
      ...(search ? { search } : {}),
      ...(statusFilter ? { status: statusFilter } : {}),
      page: String(page),
      limit: '20',
    })}`,
    fetcher,
  );
  const data = result?.data;
  const summary = result?.summary;

  // Any filter change starts back at page 1 - otherwise you can land on a
  // now-empty page 4 after narrowing a search down to 2 results.
  function updateSearch(value: string) {
    setSearch(value);
    setPage(1);
  }
  function updateStatusFilter(value: string) {
    setStatusFilter(value);
    setPage(1);
  }
  const {
    showModal,
    whatsappOptions,
    openWhatsApp,
    closeWhatsApp,
  } = useWhatsApp();

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<CustomerOrder | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [items, setItems] = useState<ItemRow[]>([{ ...emptyRow }]);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // Staged Work Entries for a brand-new order (not saved yet) - submitted
  // right after the order itself is created. See OrderWorkEntriesPanel.
  const [pendingWorkEntries, setPendingWorkEntries] = useState<StagedWorkEntry[]>([]);
  // GPay-style confirmation after a successful save/payment - see SuccessTick.
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  function addItemRow() {
    setItems((rows) => [...rows, { ...emptyRow }]);
  }
  function removeItemRow(idx: number) {
    setItems((rows) => rows.filter((_, i) => i !== idx));
  }
  function updateItemRow(idx: number, patch: Partial<ItemRow>) {
    setItems((rows) => rows.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  }
  function selectItemProduct(idx: number, product: Product | null) {
    if (!product) {
      updateItemRow(idx, { productId: undefined, availableQuantity: undefined });
      return;
    }
    updateItemRow(idx, {
      productId: product.id,
      modelNo: product.modelNo ?? '',
      productName: product.name,
      category: product.category ?? '',
      size: product.modelSize ?? '',
      sizeUnit: product.sizeUnit ?? '',
      // Only overwrite Polish Colour when the catalogue product actually has
      // one on file - never invent a value over whatever's already typed.
      ...(product.materialFinish ? { color: product.materialFinish } : {}),
      unitPrice: String(product.retailPrice ?? 0),
      availableQuantity: product.availableQuantity,
    });
  }
  // Picking a Product Name suggestion (ProductSelector, backed by the static
  // company reference list - see its own note) fills in the free-text
  // fields only. It never links productId/modelNo - those stay exactly as
  // typing a brand-new name already works today.
  function selectCompanyProduct(idx: number, entry: CompanyProductEntry) {
    updateItemRow(idx, {
      productId: undefined,
      productName: entry.name,
      category: entry.category,
      size: entry.size ?? '',
      unitPrice: String(entry.price),
    });
  }
  const lineTotal = (row: ItemRow) => (parseFloat(row.quantity) || 0) * (parseFloat(row.unitPrice) || 0);
  const formTotal = items.reduce((s, r) => s + lineTotal(r), 0);

  const [paymentsOrder, setPaymentsOrder] = useState<CustomerOrder | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CustomerOrder | null>(null);
  // Multi-product orders open the picker (list every line, pick which one to
  // assign) instead of jumping straight to the assign form - a single order
  // can have several products, each needing its own worker/stage/price.
  const [assignTarget, setAssignTarget] = useState<CustomerOrder | null>(null);
  const [assignItemTarget, setAssignItemTarget] = useState<{ order: CustomerOrder; item: CustomerOrderItem } | null>(null);
  const [viewTarget, setViewTarget] = useState<CustomerOrder | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Which product row's own image picker is open, if any.
  const [itemImagePickerIdx, setItemImagePickerIdx] = useState<number | null>(null);

  function setItemImage(idx: number, image: GalleryImage | null) {
    updateItemRow(idx, { referenceImageId: image?.id, referenceImage: image });
  }

  function openCreate() {
    setEditing(null);
    setForm(emptyForm);
    setItems([{ ...emptyRow }]);
    setFormError(null);
    setPendingWorkEntries([]);
    setFormOpen(true);
  }

  function openEdit(order: CustomerOrder) {
    setEditing(order);
    setForm({
      orderId: order.orderId,
      orderDate: toDateInputValue(order.orderDate),
      customerName: order.customerName,
      phone: order.phone ?? '',
      address: order.address ?? '',
      size: order.size ?? '',
      sizeUnit: order.sizeUnit ?? '',
      actualDeliveryDate: toDateInputValue(order.actualDeliveryDate),
      deliveryStatus: order.deliveryStatus,
    });
    setItems(
      order.items?.length
        ? order.items.map((i) => ({
          productId: i.productId ?? undefined,
          modelNo: i.product?.modelNo ?? undefined,
          productName: i.productName,
          category: i.category ?? '',
          size: i.size ?? '',
          sizeUnit: i.sizeUnit ?? '',
          color: i.color ?? '',
          quantity: String(i.quantity),
          unitPrice: String(i.unitPrice),
          referenceImageId: i.referenceImageId ?? undefined,
          referenceImage: i.referenceImage ?? null,
          specs: i.specs ?? undefined,
        }))
        : [{ ...emptyRow, productName: order.product, unitPrice: String(order.orderValue ?? 0) }],
    );
    setFormError(null);
    setPendingWorkEntries([]);
    setFormOpen(true);
  }

  // saveAndNew: after a successful CREATE (never on an edit), reopen a
  // fresh blank "New Order" form instead of closing - for entering several
  // orders back to back without reopening the modal each time.
  async function handleSubmit(saveAndNew = false) {
    setFormError(null);
    setSubmitting(true);
    const payload = {
      orderId: form.orderId,
      orderDate: form.orderDate,
      customerName: form.customerName,
      phone: form.phone || undefined,
      address: form.address || undefined,
      size: form.size || undefined,
      sizeUnit: form.sizeUnit || undefined,
      actualDeliveryDate: form.actualDeliveryDate || undefined,
      deliveryStatus: form.deliveryStatus,
      items: items
        .filter((i) => i.productName && i.unitPrice)
        .map((i) => ({
          productId: i.productId,
          modelNo: i.modelNo || undefined,
          productName: i.productName,
          category: i.category || undefined,
          size: i.size || undefined,
          sizeUnit: i.sizeUnit || undefined,
          color: i.color || undefined,
          quantity: parseInt(i.quantity, 10) || 1,
          unitPrice: parseFloat(i.unitPrice),
          referenceImageId: i.referenceImageId || undefined,
          specs: specsPayload(i.specs),
        })),
      // galleryImageIds intentionally omitted - the order-wide gallery
      // picker was removed from this form (each product line has its own
      // image instead); omitting the field leaves any pre-existing
      // order-wide selection on an order untouched rather than clearing it.
    };
    await runForceable(async (force) => {
      try {
        if (editing) {
          await api.patch(`/customer-orders/${editing.id}${force ? '?force=true' : ''}`, payload);
        } else {
          const created = await api.post<CustomerOrder>('/customer-orders', payload);
          // Staged Work Entries only exist for a brand-new order - submit
          // them now that it has a real id, best-effort one at a time.
          for (const entry of pendingWorkEntries) {
            await api.post(`/customer-orders/${created.id}/work-entries`, entry).catch(() => undefined);
          }
        }
        mutate();
        setSuccessMessage(editing ? 'Order Updated' : 'Order Created');
        if (saveAndNew && !editing) {
          openCreate();
        } else {
          setFormOpen(false);
        }
      } catch (err) {
        setFormError(err instanceof ApiError ? err.message : 'Failed to save order');
        throw err;
      } finally {
        setSubmitting(false);
      }
    }, hasRole('SUPERADMIN'));
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    const target = deleteTarget;
    await runForceable(async (force) => {
      try {
        await api.delete(`/customer-orders/${target.id}${force ? '?force=true' : ''}`);
        setDeleteTarget(null);
        mutate();
      } catch (err) {
        // Global toast (lib/api.ts) already shows why - a 409 from a
        // non-Super-Admin, or any other error, just leaves the confirm
        // dialog open so the user can Cancel or retry.
        throw err;
      }
    }, hasRole('SUPERADMIN'));
  }

  async function refreshPaymentsOrder(id: string) {
    const fresh = await api.get<CustomerOrder>(`/customer-orders/${id}`);
    setPaymentsOrder(fresh);
    mutate();
  }

  // Customer PDF comes as an Estimate (before delivery) or a Bill. 'auto' = Bill once delivered.
  function pdfOf(order: CustomerOrder, kind: 'estimate' | 'bill' | 'auto' = 'auto') {
    const k = kind === 'auto' ? (order.deliveryStatus === 'DELIVERED' ? 'bill' : 'estimate') : kind;
    const label = k === 'bill' ? 'Bill' : 'Estimate';
    return { url: `/customer-orders/${order.id}/pdf?type=${k}`, filename: `${label} - ${order.orderId}.pdf`, label };
  }

  async function downloadOrderPdf(order: CustomerOrder, kind: 'estimate' | 'bill' = 'estimate') {
    const doc = pdfOf(order, kind);
    const token = getAccessToken();
    const res = await fetch(`${API_BASE_URL}${doc.url}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      credentials: 'include',
    });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = doc.filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleSendWhatsApp(order: CustomerOrder) {
    const galleryUrls = (order.galleryImages ?? []).map((i) => assetUrl(i.url)).filter((u): u is string => Boolean(u));
    openWhatsApp({
      recipientName: (order.customerName ?? '') || 'Customer',
      recipientPhone: order.phone ?? undefined,
      defaultMessage: buildCustomerOrderMessage(order, 'customer'),
      messageVariants: {
        customer: buildCustomerOrderMessage(order, 'customer'),
        employee: buildCustomerOrderMessage(order, 'employee'),
      },
      // Selected Gallery images (if any) go out instead of the generic
      // template image - multiple images send as one message per image.
      ...(galleryUrls.length > 0 ? { defaultImageUrls: galleryUrls } : { defaultImageUrl: '/wa-template.jpeg' }),
      // Lets the sender attach the branded PDF instead, from inside the
      // same chat-picker popup - see WhatsAppModal's "Attach Order
      // Confirmation PDF" button.
      pdfUrl: pdfOf(order).url,
      pdfFilename: pdfOf(order).filename,
    });
  }

  // "Send PDF via WhatsApp" specifically - lets the sender pick which chat
  // or group to send to (same picker popup), with the PDF fetched and
  // attached automatically (autoAttachPdf) instead of making them notice
  // and click "Attach PDF" themselves - sending itself still only happens
  // when they click Send Message inside the popup.
  function handleSendPdfViaWhatsApp(order: CustomerOrder, kind: 'estimate' | 'bill' = 'estimate') {
    const doc = pdfOf(order, kind);
    openWhatsApp({
      recipientName: (order.customerName ?? '') || 'Customer',
      recipientPhone: order.phone ?? undefined,
      // No caption text - this action sends only the PDF file itself.
      defaultMessage: '',
      pdfUrl: doc.url,
      pdfFilename: doc.filename,
      autoAttachPdf: true,
    });
  }

  // Separate from the in-popup attach flow below -
  // hands the PDF to the device's native share sheet (WhatsApp, email,
  // anything installed), which doesn't depend on the backend's own
  // WhatsApp connection being up. Falls back to a normal download on
  // browsers with no file-sharing support.
  async function shareOrderPdf(order: CustomerOrder) {
    setNotice(null);
    try {
      const doc = pdfOf(order);
      const result = await sharePdf(doc.url, doc.filename, `${doc.label} - ${order.orderId}`);
      if (result === 'downloaded') setNotice('Sharing is not supported on this browser - the PDF was downloaded instead.');
    } catch {
      setNotice('Failed to share the PDF');
    }
  }

  return (
    <div className="space-y-6">
      {successMessage && <SuccessTick message={successMessage} onDone={() => setSuccessMessage(null)} />}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-brand-900">Customer Orders</h1>
          <p className="text-sm text-brand-500 mt-1">Track direct customer orders, payments, and delivery status.</p>
          {notice && <p className="text-sm text-brand-700 bg-brand-50 border border-brand-100 rounded-lg px-3 py-2 mt-2">{notice}</p>}
        </div>
        <div className="flex gap-2">
          <button
            className="btn-secondary"
            onClick={() =>
              downloadCsv(
                'customer-orders',
                (data ?? []).map((o) => ({
                  'Order ID': o.orderId,
                  'Job No.': o.jobNumber ?? '',
                  Date: formatDate(o.orderDate),
                  Customer: o.customerName,
                  Phone: o.phone ?? '',
                  Product: o.product,
                  'Order Value': o.orderValue ?? 0,
                  Received: o.totalReceived ?? 0,
                  Balance: o.balanceAmount ?? 0,
                  'Model No': (o.items ?? []).map((i) => i.product?.modelNo).filter(Boolean).join(', ') || o.cotTrack || '',
                  Status: o.deliveryStatus,
                  'Delivery Date': formatDate(o.actualDeliveryDate),
                })),
              )
            }
          >
            Export Excel
          </button>
          <ImportButton kind="customer-orders" />
          <button className="btn-primary" onClick={openCreate}>
            + New Order
          </button>
        </div>
      </div>

      <div className="flex flex-wrap gap-3">
        <input
          className="input max-w-xs"
          placeholder="Search order, customer, phone, product..."
          value={search}
          onChange={(e) => updateSearch(e.target.value)}
        />
        <select className="input max-w-[160px]" value={statusFilter} onChange={(e) => updateStatusFilter(e.target.value)}>
          <option value="">All statuses</option>
          <option value="PENDING">Pending</option>
          <option value="DELIVERED">Delivered</option>
          <option value="CANCELLED">Cancelled</option>
        </select>
      </div>

      <AccountStrip kind="Customer" />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard
          label="Orders"
          value={summary ? String(summary.orders) : '-'}
          sub={summary ? `${summary.pending} pending · ${summary.delivered} delivered · ${summary.cancelled} cancelled` : undefined}
        />
        {(!summary || summary.orderValue !== undefined) && (
          <>
            <StatCard label="Order Value" value={summary?.orderValue !== undefined ? formatCurrency(summary.orderValue) : '-'} />
            <StatCard label="Received" accent="success" value={summary?.received !== undefined ? formatCurrency(summary.received) : '-'} />
            <StatCard
              label="Balance Due"
              accent="warning"
              value={summary?.balanceDue !== undefined ? formatCurrency(summary.balanceDue) : '-'}
              sub={summary?.dueOrders !== undefined ? `${summary.dueOrders} order${summary.dueOrders === 1 ? '' : 's'} with balance` : undefined}
            />
          </>
        )}
      </div>

      <div className="card overflow-x-auto">
        <table className="table-shell">
          <thead>
            <tr>
              <th>Order ID</th>
              <th>Job No.</th>
              <th>Date</th>
              <th>Customer</th>
              <th>Product</th>
              <th>Order Value</th>
              <th>Balance</th>
              <th>Status</th>
              <th>Delivery</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {isLoading && (
              <tr>
                <td colSpan={10} className="text-center py-8 text-brand-400">
                  Loading orders...
                </td>
              </tr>
            )}
            {!isLoading && data?.length === 0 && (
              <tr>
                <td colSpan={10} className="text-center py-8 text-brand-400">
                  No orders found
                </td>
              </tr>
            )}
            {data?.map((order) => {
              const due = deliveryAlert(order);
              return (
              <tr key={order.id} className={due ? 'bg-red-50' : undefined}>
                <td className="font-medium">{order.orderId}</td>
                <td className="text-brand-600 text-xs font-medium whitespace-nowrap">{order.jobNumber ?? '-'}</td>
                <td>{formatDate(order.orderDate)}</td>
                <td>
                  {order.customerName}
                  {order.phone && <div className="text-xs text-brand-400">{order.phone}</div>}
                </td>
                <td>
                  <ProductCell order={order} />
                </td>
                <td>{formatCurrency(order.orderValue ?? 0)}</td>
                <td>
                  {formatCurrency(order.balanceAmount ?? 0)} <BalanceBadge amount={order.balanceAmount ?? 0} />
                </td>
                <td>
                  <StatusBadge status={order.deliveryStatus} />
                </td>
                <td className="whitespace-nowrap">
                  {due ? (
                    <div title={due.label}>
                      <p className="font-bold text-red-700">{formatDate(order.actualDeliveryDate)}</p>
                      <span className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-red-600 px-2 py-0.5 text-[11px] font-semibold text-white">
                        <span className="relative flex h-2 w-2">
                          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white opacity-75" />
                          <span className="relative inline-flex h-2 w-2 rounded-full bg-white" />
                        </span>
                        {due.label}
                      </span>
                    </div>
                  ) : (
                    formatDate(order.actualDeliveryDate)
                  )}
                </td>
                <td>
                  <div className="flex gap-2 items-center">
                    <WhatsAppActionButton
                      recipientName={(order.customerName ?? '') || 'Customer'}
                      recipientPhone={order.phone ?? undefined}
                      onClick={() => handleSendWhatsApp(order)}
                      size="sm"
                    />
                    <ActionsMenu
                      items={[
                        { label: 'View Details', onClick: () => setViewTarget(order) },
                        { label: 'Payments', onClick: () => setPaymentsOrder(order) },
                        { label: 'Edit', onClick: () => openEdit(order) },
                        { label: 'Download Estimate', onClick: () => downloadOrderPdf(order, 'estimate') },
                        { label: 'Download Bill', onClick: () => downloadOrderPdf(order, 'bill') },
                        { label: 'Send Estimate via WhatsApp', onClick: () => handleSendPdfViaWhatsApp(order, 'estimate') },
                        { label: 'Send Bill via WhatsApp', onClick: () => handleSendPdfViaWhatsApp(order, 'bill') },
                        { label: `Share ${pdfOf(order).label}`, onClick: () => shareOrderPdf(order) },
                        {
                          label: 'Assign to Production',
                          onClick: () => setAssignTarget(order),
                          hidden: !hasRole('ADMIN') || order.deliveryStatus === 'DELIVERED',
                        },
                        {
                          label: 'Delete',
                          onClick: () => setDeleteTarget(order),
                          danger: true,
                          hidden: !hasRole('ADMIN'),
                        },
                      ]}
                    />
                  </div>
                </td>
              </tr>
              );
            })}
          </tbody>
        </table>
        {result && (
          <Pagination page={result.page} totalPages={result.totalPages} total={result.total} limit={result.limit} onPageChange={setPage} />
        )}
      </div>

      {formOpen && (
        <Modal title={editing ? `Edit Order ${editing.orderId}` : 'New Customer Order'} onClose={() => setFormOpen(false)} wide>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSubmit(false);
            }}
            className="space-y-3"
          >
            <FormRow>
              <FormField label="Order ID">
                <input
                  className="input"
                  required
                  value={form.orderId}
                  onChange={(e) => setForm((f) => ({ ...f, orderId: e.target.value }))}
                  placeholder="SSS-083"
                />
              </FormField>
              <FormField label="Order Date">
                <input
                  type="date"
                  className="input"
                  required
                  value={form.orderDate}
                  onChange={(e) => setForm((f) => ({ ...f, orderDate: e.target.value }))}
                />
              </FormField>
            </FormRow>
            <FormRow>
              <FormField label="Customer Name">
                <input
                  className="input"
                  required
                  value={form.customerName}
                  onChange={(e) => setForm((f) => ({ ...f, customerName: e.target.value }))}
                />
              </FormField>
              <FormField label="Phone">
                <input className="input" value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} />
              </FormField>
            </FormRow>
            <FormField label="Address" full>
              <input className="input" value={form.address} onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))} />
            </FormField>

            <div>
              <label className="label">Products</label>
              <div className="space-y-2">
                {items.map((row, idx) => {
                  const qty = parseInt(row.quantity, 10) || 1;
                  const available = row.availableQuantity ?? 0;
                  const stockPortion = row.productId ? Math.min(qty, available) : 0;
                  const productionPortion = qty - stockPortion;
                  return (
                    <div key={idx} className="space-y-1 border border-brand-100 rounded-lg p-2">
                      <span className="text-xs font-medium text-brand-400">Product {idx + 1}</span>
                      <div className="grid grid-cols-1 sm:grid-cols-[140px_1fr] gap-2">
                        <ModelNoPicker
                          modelNo={row.modelNo ?? ''}
                          onChangeModelNo={(v) => updateItemRow(idx, { modelNo: v })}
                          onSelect={(p) => selectItemProduct(idx, p)}
                          placeholder="Catalog Model No."
                        />
                        <ProductSelector
                          value={row.productName}
                          onChangeName={(v) => updateItemRow(idx, { productName: v, productId: undefined })}
                          onSelect={(entry) => selectCompanyProduct(idx, entry)}
                          placeholder="Product Name"
                        />
                      </div>
                      <input
                        className="input"
                        placeholder="Category"
                        value={row.category}
                        onChange={(e) => updateItemRow(idx, { category: e.target.value })}
                      />
                      <SizePicker value={row.size} onChange={(size) => updateItemRow(idx, { size })} />
                      <ColourPicker value={row.color} onChange={(color) => updateItemRow(idx, { color })} />
                      <div className="flex items-center gap-2">
                        {row.referenceImage ? (
                          <div className="relative">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={assetUrl(row.referenceImage.url) ?? ''}
                              alt={row.referenceImage.fileName}
                              className="h-12 w-12 object-cover rounded-md border border-brand-200"
                            />
                            <button
                              type="button"
                              className="absolute -top-1.5 -right-1.5 h-5 w-5 rounded-full bg-red-500 text-white text-[11px] leading-none"
                              onClick={() => setItemImage(idx, null)}
                            >
                              ×
                            </button>
                          </div>
                        ) : null}
                        <button
                          type="button"
                          className="btn-secondary text-xs px-2 py-1"
                          onClick={() => setItemImagePickerIdx(idx)}
                        >
                          {row.referenceImage ? 'Change Image' : '+ Add Image'}
                        </button>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-[70px_110px_100px_auto] gap-2 sm:items-center">
                        <input
                          type="number"
                          min="1"
                          className="input"
                          placeholder="Qty"
                          value={row.quantity}
                          onChange={(e) => updateItemRow(idx, { quantity: e.target.value })}
                        />
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          className="input"
                          placeholder="Unit Price"
                          required
                          value={row.unitPrice}
                          onChange={(e) => updateItemRow(idx, { unitPrice: e.target.value })}
                        />
                        <div className="input flex items-center justify-end font-medium text-ink bg-brand-50">{formatCurrency(lineTotal(row))}</div>
                        <button type="button" className="text-red-500 text-xs" onClick={() => removeItemRow(idx)} disabled={items.length === 1}>
                          Remove
                        </button>
                      </div>
                      <ItemSpecsEditor value={row.specs} onChange={(specs) => updateItemRow(idx, { specs })} />
                      {row.productId && (
                        <p className="text-[11px] text-brand-500 px-0.5">
                          Model No is {available > 0 ? <span className="text-emerald-700">In Stock</span> : <span className="text-red-600">Sold</span>} - Required: {qty} →{' '}
                          {stockPortion > 0 && <span className="text-emerald-700">Stock {stockPortion}</span>}
                          {stockPortion > 0 && productionPortion > 0 && ' + '}
                          {productionPortion > 0 && <span className="text-amber-600">Production {productionPortion}</span>}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="flex items-center justify-between mt-2">
                <button type="button" className="text-brand-600 text-xs hover:underline" onClick={addItemRow}>
                  + Add product
                </button>
                <p className="text-sm font-semibold text-brand-900">Total: {formatCurrency(formTotal)}</p>
              </div>
            </div>

            <div>
              <label className="label">Model No</label>
              <div className="input bg-brand-50 text-brand-500 flex items-center">
                {editing?.cotTrack ? (
                  <span className="text-ink font-medium">{editing.cotTrack}</span>
                ) : (
                  <span className="italic">Not Updated &mdash; will be updated by Production Employee</span>
                )}
              </div>
            </div>
            <FormRow>
              <FormField label="Actual Delivery Date">
                <input
                  type="date"
                  className="input"
                  value={form.actualDeliveryDate}
                  onChange={(e) => setForm((f) => ({ ...f, actualDeliveryDate: e.target.value }))}
                />
              </FormField>
              <FormField label="Delivery Status">
                <select
                  className="input"
                  value={form.deliveryStatus}
                  onChange={(e) => setForm((f) => ({ ...f, deliveryStatus: e.target.value as DeliveryStatus }))}
                >
                  <option value="PENDING">Pending</option>
                  <option value="DELIVERED">Delivered</option>
                  <option value="CANCELLED">Cancelled</option>
                </select>
              </FormField>
            </FormRow>

            <OrderWorkEntriesPanel
              basePath="customer-orders"
              orderId={editing?.id}
              pendingEntries={pendingWorkEntries}
              onPendingChange={setPendingWorkEntries}
            />

            {formError && <p className="text-sm text-red-600">{formError}</p>}

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" className="btn-secondary" onClick={() => setFormOpen(false)}>
                Cancel
              </button>
              {!editing && (
                <button type="button" disabled={submitting} className="btn-secondary" onClick={() => handleSubmit(true)}>
                  {submitting ? 'Saving...' : 'Save & New'}
                </button>
              )}
              <button type="submit" disabled={submitting} className="btn-primary">
                {submitting ? 'Saving...' : editing ? 'Save Changes' : 'Done'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {paymentsOrder && (
        <Modal title={`Payments - ${paymentsOrder.orderId}`} onClose={() => setPaymentsOrder(null)} wide>
          <PaymentsPanel
            totalAmount={paymentsOrder.orderValue ?? 0}
            totalReceived={paymentsOrder.totalReceived ?? 0}
            balanceAmount={paymentsOrder.balanceAmount ?? 0}
            payments={paymentsOrder.payments ?? []}
            canDelete={hasRole('ADMIN')}
            canAdd={hasRole('ADMIN')}
            onSendWhatsApp={(message) =>
              openWhatsApp({
                recipientName: paymentsOrder.customerName || 'Customer',
                recipientPhone: paymentsOrder.phone ?? undefined,
                defaultMessage: message,
                defaultImageUrl: '/wa-template.jpeg',
              })
            }
            onAddPayment={async (payload) => {
              await api.post(`/customer-orders/${paymentsOrder.id}/payments`, payload);
              await refreshPaymentsOrder(paymentsOrder.id);
              setSuccessMessage('Payment Recorded');
            }}
            onDeletePayment={async (paymentId) => {
              await api.delete(`/customer-orders/${paymentsOrder.id}/payments/${paymentId}`);
              await refreshPaymentsOrder(paymentsOrder.id);
            }}
          />
        </Modal>
      )}

      {deleteTarget && (
        <ConfirmDialog
          title="Delete Order"
          message={`Delete order ${deleteTarget.orderId} for ${deleteTarget.customerName}? This cannot be undone.`}
          confirmLabel="Delete"
          danger
          onConfirm={handleDelete}
          onCancel={() => setDeleteTarget(null)}
        />
      )}

      {forcePrompt && (
        <ConfirmDialog
          title="Force This Through?"
          message={`${forcePrompt.message}\n\nAs Super Admin you can force this through anyway - this permanently removes the connected production/stock history rather than just losing the link to it. This cannot be undone.`}
          confirmLabel="Force Through Anyway"
          danger
          onConfirm={forcePrompt.onForce}
          onCancel={closeForcePrompt}
        />
      )}

      {assignTarget && (assignTarget.items?.length ?? 0) > 0 && (
        <AssignProductionPickerModal
          order={assignTarget}
          onClose={() => setAssignTarget(null)}
          onPickItem={(item) => {
            setAssignItemTarget({ order: assignTarget, item });
            setAssignTarget(null);
          }}
        />
      )}

      {assignItemTarget && (
        <AssignProductionModal
          productName={assignItemTarget.item.productName}
          initialCategory={assignItemTarget.item.category ?? undefined}
          initialColor={assignItemTarget.item.color ?? undefined}
          initialQuantity={assignItemTarget.item.productionQty}
          onOpenWhatsAppPicker={
            hasRole('SUPERADMIN')
              ? () =>
                openWhatsApp({
                  recipientName: assignItemTarget.item.productName,
                  defaultMessage: `New work assigned - ${assignItemTarget.item.productName} for order ${assignItemTarget.order.orderId} (${assignItemTarget.order.customerName}).`,
                })
              : undefined
          }
          onClose={() => setAssignItemTarget(null)}
          onSubmit={async (payload: AssignProductionPayload) => {
            const result = await api.post<{ whatsapp?: { sent: boolean; reason?: string; group?: { sent: boolean; reason?: string } } }>(
              `/customer-orders/${assignItemTarget.order.id}/items/${assignItemTarget.item.id}/assign-production`,
              payload,
            );
            const w = result.whatsapp;
            const whatsappNote = w?.sent || w?.group?.sent
              ? ` WhatsApp sent${w?.sent ? ' to worker' : ''}${w?.group?.sent ? (w?.sent ? ' and team group' : ' to team group') : ''}.`
              : '';
            setNotice(`Work assigned for ${assignItemTarget.item.productName}.${whatsappNote}`);
            setAssignItemTarget(null);
            mutate();
          }}
        />
      )}

      {assignTarget && (assignTarget.items?.length ?? 0) === 0 && (
        <AssignProductionModal
          productName={assignTarget.product}
          onClose={() => setAssignTarget(null)}
          onSubmit={async (payload: AssignProductionPayload) => {
            const result = await api.post<{ whatsapp?: { sent: boolean; reason?: string; group?: { sent: boolean; reason?: string } } }>(
              `/customer-orders/${assignTarget.id}/assign-production`,
              payload,
            );
            const w = result.whatsapp;
            const whatsappNote = w?.sent || w?.group?.sent
              ? ` WhatsApp sent${w?.sent ? ' to worker' : ''}${w?.group?.sent ? (w?.sent ? ' and team group' : ' to team group') : ''}.`
              : '';
            setNotice(`Work assigned.${whatsappNote}`);
            setAssignTarget(null);
            mutate();
          }}
        />
      )}

      {viewTarget && <OrderDetailsModal order={viewTarget} onClose={() => setViewTarget(null)} />}

      {editModelNoDateFor && (
        <EditModelNoDateModal order={editModelNoDateFor} onClose={() => setEditModelNoDateFor(null)} onSaved={() => mutate()} />
      )}

      {itemImagePickerIdx !== null && (
        <Modal title="Select Product Image" onClose={() => setItemImagePickerIdx(null)} wide>
          <GalleryGrid
            canManage={false}
            selectable
            selectedIds={items[itemImagePickerIdx]?.referenceImageId ? [items[itemImagePickerIdx].referenceImageId as string] : []}
            onToggle={(image) => {
              setItemImage(itemImagePickerIdx, image);
              setItemImagePickerIdx(null);
            }}
          />
          <div className="flex justify-end pt-3">
            <button type="button" className="btn-secondary text-sm" onClick={() => setItemImagePickerIdx(null)}>
              Close
            </button>
          </div>
        </Modal>
      )}

      {showModal && whatsappOptions && (
        <WhatsAppModal
          onClose={closeWhatsApp}
          recipientInfo={{
            name: whatsappOptions.recipientName,
            phone: whatsappOptions.recipientPhone,
          }}
          defaultMessage={whatsappOptions.defaultMessage}
          defaultImageUrl={whatsappOptions.defaultImageUrl}
          defaultImageUrls={whatsappOptions.defaultImageUrls}
          pdfUrl={whatsappOptions.pdfUrl}
          pdfFilename={whatsappOptions.pdfFilename}
          autoAttachPdf={whatsappOptions.autoAttachPdf}
          messageVariants={whatsappOptions.messageVariants}
          defaultRecipientType={whatsappOptions.defaultRecipientType}
          onSuccess={() => mutate()}
        />
      )}
    </div>
  );
}

export default function CustomerOrdersPage() {
  return (
    <RoleGate minRole="ADMIN">
      <CustomerOrdersContent />
    </RoleGate>
  );
}

const STAGE_CHIP: Record<string, ChipColor> = { CARPENTER: 'blue', CARVING: 'amber', POLISH: 'darkGreen' };
const STATUS_CHIP: Record<string, ChipColor> = {
  ASSIGNED: 'gray',
  IN_PROGRESS: 'blue',
  QUALITY_CHECK: 'amber',
  REWORK: 'red',
  COMPLETED: 'green',
};

// "Assign to Production" on a multi-product order can't just open one form
// for "the order" - each line is its own product, possibly going to a
// different worker/stage/price. This lists every line (pulled straight from
// what was already entered on the order form - never asks again) and shows
// each one's current production status, or an Assign button if it doesn't
// have one yet.
function AssignProductionPickerModal({
  order,
  onClose,
  onPickItem,
}: {
  order: CustomerOrder;
  onClose: () => void;
  onPickItem: (item: CustomerOrderItem) => void;
}) {
  const { data: workItems } = useSWR<CarpenterWorkItem[]>(`/carpenter-work-items?sourceCustomerOrderId=${order.id}`, fetcher);
  const items = order.items ?? [];

  return (
    <Modal title={`Assign to Production - ${order.orderId}`} onClose={onClose} wide>
      <div className="space-y-3">
        <p className="text-xs text-brand-400">Pick which product to assign - already-entered details carry over, so nothing needs retyping.</p>
        {items.map((item) => {
          const existing = (workItems ?? []).filter((w) => w.sourceCustomerOrderItemId === item.id);
          // A placeholder work item exists for every line the moment the
          // order is created (that's what makes it show up as "Waiting" on
          // Production Control before anyone's touched it) - so "a work
          // item exists" is not the same as "this line has actually been
          // assigned a worker". Only a claimed (carpenterId set) row means
          // that; an unclaimed one still needs the Assign button.
          const claimed = existing.filter((w) => w.carpenterId);
          const canAssign = existing.length === 0 || claimed.length < existing.length;
          const needsProduction = (item.productionQty ?? 0) > 0;
          return (
            <div key={item.id} className="border border-brand-100 rounded-lg p-3 space-y-2">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-1 text-sm">
                <ViewField label="Product" value={item.productName} />
                <ViewField label="Category" value={item.category ?? '-'} />
                <ViewField label="Size" value={[item.size, item.sizeUnit].filter(Boolean).join(' ') || '-'} />
                <ViewField label="Qty" value={String(item.quantity)} />
              </div>
              {!needsProduction && <p className="text-xs text-emerald-700">Fully fulfilled from Godown Stock - no production needed.</p>}
              {claimed.length > 0 && (
                <div className="space-y-1">
                  {claimed.map((w) => (
                    <div key={w.id} className="flex items-center gap-2 flex-wrap text-xs">
                      <Chip color={STAGE_CHIP[w.stage] ?? 'gray'} label={w.stage} />
                      <span className="text-brand-600">{w.carpenter?.name}</span>
                      <span className="text-brand-400">Qty {w.quantity}</span>
                      <Chip color={STATUS_CHIP[w.status] ?? 'gray'} label={w.status.replace('_', ' ')} />
                    </div>
                  ))}
                </div>
              )}
              {needsProduction && canAssign && (
                <button type="button" className="btn-primary text-xs" onClick={() => onPickItem(item)}>
                  Assign to Production
                </button>
              )}
            </div>
          );
        })}
        <div className="flex justify-end pt-2">
          <button type="button" className="btn-secondary" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </Modal>
  );
}

// Table thumbnail - prefers each line's own product image; falls back to
// the order-wide gallery selection for older orders that only ever used
// that. Shows the first image plus a "+N" badge when there's more than one.
// A name-or-role display fallback: every account normally has a name, but
// this guards the edge case anyway.
function attributedTo(person?: { name?: string | null; role?: string | null } | null): string | null {
  if (!person) return null;
  return person.name || person.role || null;
}

// Merged "Model No / Image / Product" column - one compact cell (thumbnail +
// product name) with the full per-line detail (each product's own image,
// name, and Catalog Model No, or the order-level tracking Model No as a
// fallback) revealed in a hover popup instead of three separate columns.
function ProductCell({ order }: { order: CustomerOrder }) {
  const items = order.items ?? [];
  const itemImages = items.map((i) => i.referenceImage).filter((img): img is GalleryImage => Boolean(img));
  const images = itemImages.length > 0 ? itemImages : order.galleryImages ?? [];
  const first = images[0];
  const itemModelNos = items.filter((i) => i.product?.modelNo);

  const trigger = (
    <>
      {first ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={assetUrl(first.url) ?? ''} alt={first.fileName} className="h-10 w-10 shrink-0 object-cover rounded-md border border-brand-200" />
      ) : (
        <span className="h-10 w-10 shrink-0 rounded-md border border-dashed border-brand-200" />
      )}
      <div className="min-w-0">
        <p className="truncate">{order.product}</p>
        {itemModelNos.length > 0 ? (
          <p className="text-[11px] text-ink font-medium truncate">{itemModelNos.map((i) => i.product!.modelNo).join(', ')}</p>
        ) : order.cotTrack ? (
          <p className="text-[11px] text-ink font-medium truncate">{order.cotTrack}</p>
        ) : (
          <p className="text-[11px] text-brand-400 italic">Not Updated</p>
        )}
      </div>
    </>
  );

  if (items.length === 0) {
    return <div className="inline-flex items-center gap-2 max-w-[260px]">{trigger}</div>;
  }

  return (
    <HoverPreview triggerClassName="inline-flex items-center gap-2 max-w-[260px]" trigger={trigger}>
      {/* Every line's own image, name, Model No and who set it. */}
      <div className="bg-white border border-brand-200 rounded-lg shadow-xl p-4 w-max max-w-[440px] max-h-[70vh] overflow-y-auto text-sm space-y-3">
        {items.map((item) => (
          <div key={item.id} className="flex items-start gap-3">
            {item.referenceImage ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={assetUrl(item.referenceImage.url) ?? ''} alt={item.referenceImage.fileName} className="h-20 w-20 object-cover rounded-md border border-brand-100 shrink-0" />
            ) : (
              <span className="h-20 w-20 shrink-0 rounded-md border border-dashed border-brand-200" />
            )}
            <div>
              <p className="font-medium text-ink">{item.productName}</p>
              <p className="text-brand-700">
                Size: <span className="font-semibold">{item.size ? [item.size, item.sizeUnit].filter(Boolean).join(' ') : 'Not set'}</span>
              </p>
              {item.color && <p className="text-brand-500 text-xs">Colour: {item.color}</p>}
              {item.product?.modelNo ? (
                <>
                  <p className="text-brand-600 font-medium">{item.product.modelNo}</p>
                  {item.modelNoSetBy && (
                    <p className="text-brand-400 text-xs">
                      by {attributedTo(item.modelNoSetBy)} &middot; {formatDate(item.modelNoSetAt)}
                    </p>
                  )}
                </>
              ) : (
                <p className="text-brand-400 italic">No Catalog Model No</p>
              )}
            </div>
          </div>
        ))}
      </div>
    </HoverPreview>
  );
}

// "Who's actually making this" - the order list only shows who's
// responsible for entering the Model No (a separate, optional field), which
// looks like "nobody's working on it" even when production is well
// underway. This pulls the real Carpenter/Carving/Polish job(s) for the
// order so that question has a real answer.
function OrderDetailsModal({ order, onClose }: { order: CustomerOrder; onClose: () => void }) {
  const { hasRole } = useAuth();
  const { data: workItems, isLoading, mutate: mutateWorkItems } = useSWR<CarpenterWorkItem[]>(
    `/carpenter-work-items?sourceCustomerOrderId=${order.id}`,
    fetcher,
  );

  return (
    <Modal title={`${order.orderId} - Order Details`} onClose={onClose} wide>
      <div className="space-y-4">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-3 text-sm">
          <ViewField label="Job No" value={order.jobNumber ?? '-'} />
          <ViewField label="Customer" value={order.customerName} />
          <ViewField label="Phone" value={order.phone ?? '-'} />
          <ViewField label="Order Date" value={formatDate(order.orderDate)} />
          <ViewField label="Model No" value={order.cotTrack ?? 'Not Updated'} />
          <ViewField label="Model No Entered By" value={order.modelNoUpdatedBy?.name ?? 'Not entered yet'} />
          <ViewField label="Delivery Status" value={order.deliveryStatus} />
          <ViewField label="Order Value" value={formatCurrency(order.orderValue ?? 0)} />
          <ViewField label="Balance" value={formatCurrency(order.balanceAmount ?? 0)} />
        </div>

        <div className="border-t border-brand-100 pt-3">
          <h3 className="text-sm font-semibold text-brand-900 mb-2">Products</h3>
          <div className="space-y-2">
            {(order.items ?? []).map((item) => (
              <div key={item.id} className="border border-brand-100 rounded-lg p-3">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-2 text-sm">
                  <ViewField label="Product" value={item.productName} />
                  <ViewField label="Category" value={item.category ?? '-'} />
                  <ViewField label="Size" value={[item.size, item.sizeUnit].filter(Boolean).join(' ') || '-'} />
                  {item.color && <ViewField label="Polish Colour" value={item.color} />}
                  <ViewField label="Qty" value={String(item.quantity)} />
                  <ViewField label="From Stock" value={String(item.stockReservedQty ?? 0)} />
                  <ViewField label="From Production" value={String(item.productionQty ?? 0)} />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="border-t border-brand-100 pt-3">
          <h3 className="text-sm font-semibold text-brand-900 mb-2">Who&apos;s Working On It</h3>
          {isLoading && <p className="text-sm text-brand-400">Loading...</p>}
          {!isLoading && (workItems?.length ?? 0) === 0 && (
            <p className="text-sm text-brand-400">No production job has been assigned for this order yet.</p>
          )}
          <div className="space-y-2">
            {workItems?.map((w) => (
              <WorkItemTimelineCard key={w.id} workItem={w} canEditDates={hasRole('ADMIN')} onUpdated={() => mutateWorkItems()} />
            ))}
          </div>
        </div>

        <OrderWorkEntriesPanel basePath="customer-orders" orderId={order.id} />

        <div className="flex justify-end pt-2">
          <button className="btn-secondary" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </Modal>
  );
}

// SUPERADMIN-only correction of when the Model No was recorded as entered -
// for fixing a wrong/late timestamp after the fact. Never touches the
// Model No value itself or who entered it (see the backend note on
// CustomerOrdersService.updateModelNoDate).
function EditModelNoDateModal({ order, onClose, onSaved }: { order: CustomerOrder; onClose: () => void; onSaved: () => void }) {
  const [date, setDate] = useState(toDateInputValue(order.modelNoUpdatedAt));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      await api.patch(`/customer-orders/${order.id}/model-no-date`, { modelNoUpdatedAt: date });
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update date');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={`Correct Model No Date - ${order.orderId}`} onClose={onClose}>
      <form onSubmit={handleSave} className="space-y-3">
        <p className="text-sm text-brand-500">
          Model No entered by <span className="font-medium text-ink">{order.modelNoUpdatedBy?.name}</span>. This only corrects the date shown -
          it does not change the Model No or who entered it.
        </p>
        <div>
          <label className="label">Model No Entry Date</label>
          <input className="input" type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" disabled={saving} className="btn-primary">
            {saving ? 'Saving...' : 'Save'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
