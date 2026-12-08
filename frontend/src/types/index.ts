import type { PaginatedResult } from '@/components/Pagination';

export type Role = 'SUPERADMIN' | 'ADMIN' | 'CARPENTER' | 'CARVER' | 'POLISHER';
export type DeliveryStatus = 'PENDING' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'DELIVERY_FAILED' | 'CANCELLED';
export type WorkStatus = 'ASSIGNED' | 'IN_PROGRESS' | 'QUALITY_CHECK' | 'REWORK' | 'COMPLETED';
export type PurchaseStatus = 'PENDING_APPROVAL' | 'APPROVED' | 'RECORDED' | 'CANCELLED';
export const PURCHASE_STATUS_LABEL: Record<PurchaseStatus, string> = {
  PENDING_APPROVAL: 'Pending Approval',
  APPROVED: 'Approved - Awaiting Receipt',
  RECORDED: 'Received',
  CANCELLED: 'Cancelled',
};
export type PurchaseWhatsappStatus = 'PENDING' | 'SENDING' | 'SENT' | 'FAILED';
export type StockMovementType = 'IN' | 'OUT' | 'ADJUSTMENT';
// WhatsApp order-confirmation message content: full pricing/payment info
// for a customer, operational-only (no money) for a production employee.
export type MessageRecipientType = 'customer' | 'employee';

export interface User {
  id: string;
  name: string;
  email: string;
  phone?: string | null;
  role: Role;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export type PaymentType = 'ADVANCE' | 'PARTIAL' | 'BALANCE' | 'FULL';

export interface Payment {
  id: string;
  date: string;
  amount: number;
  type?: PaymentType;
  mode?: string | null;
  note?: string | null;
  createdAt: string;
}

// Optional quotation details for one order line, printed in the order PDF.
export interface ItemSpecs {
  overallSize?: string;
  headboardHeight?: string;
  frameHeight?: string;
  plywood?: string;
  innerSide?: string;
  outerSide?: string;
  work?: string;
  polish?: string;
  finishType?: string;
  foam?: string;
  headboard?: string;
  assemblyMethod?: string;
  fittings?: string;
}

export interface CustomerOrderItem {
  id: string;
  productId?: string | null;
  product?: { modelNo?: string | null } | null;
  // Who linked/typed this line's own Catalog Model No, and when - shown
  // next to it, per product line.
  modelNoSetBy?: { id: string; name?: string | null; role?: string | null } | null;
  modelNoSetAt?: string | null;
  productName: string;
  category?: string | null;
  size?: string | null;
  sizeUnit?: string | null;
  // Pre-set here so the sequential production pipeline can auto-carry it
  // to the Polish stage without an Admin having to notice and fill it in.
  color?: string | null;
  quantity: number;
  unitPrice: number;
  specs?: ItemSpecs | null;
  // Stock-first split, computed at create/edit time.
  stockReservedQty?: number;
  productionQty?: number;
  // Optional "this line looks like this" photo picked from the existing
  // Gallery - per-product, independent of the order-wide galleryImages.
  referenceImageId?: string | null;
  referenceImage?: GalleryImage | null;
}

export interface CustomerOrder {
  id: string;
  orderId: string;
  jobNumber?: string | null;
  orderDate: string;
  customerName: string;
  phone?: string | null;
  address?: string | null;
  product: string;
  size?: string | null;
  sizeUnit?: string | null;
  colour?: string | null;
  specialInstructions?: string | null;
  cotTrack?: string | null;
  actualDeliveryDate?: string | null;
  deliveryStatus: DeliveryStatus;
  createdBy?: { id: string; name: string };
  createdAt: string;
  assignedEmployee?: { id: string; name: string } | null;
  assignedBy?: { id: string; name: string } | null;
  assignedAt?: string | null;
  modelNoUpdatedBy?: { id: string; name?: string | null; role?: string | null } | null;
  modelNoUpdatedAt?: string | null;
  // Omitted entirely for Carpenter/Polisher viewers - `paymentStatus`
  // (a non-monetary SETTLED/DUE flag) is all they get instead.
  orderValue?: number;
  items?: CustomerOrderItem[];
  payments?: Payment[];
  totalReceived?: number;
  balanceAmount?: number;
  paymentStatus?: 'SETTLED' | 'DUE';
  // Reference-only Gallery images selected for this order (never re-uploaded).
  galleryImages?: GalleryImage[];
}

export interface PartyOrderItem {
  id: string;
  productId?: string | null;
  product?: Product | null;
  productName: string;
  finish?: string | null;
  size?: string | null;
  sizeUnit?: string | null;
  // Pre-set here so the sequential production pipeline can auto-carry it
  // to the Polish stage without an Admin having to notice and fill it in.
  color?: string | null;
  pattern?: string | null;
  details?: string | null;
  qty: number;
  specs?: ItemSpecs | null;
  modelNo?: string | null;
  modelNoUpdatedBy?: { id: string; name?: string | null; role?: string | null } | null;
  modelNoUpdatedAt?: string | null;
  // Stock-first split, computed at create/edit time.
  stockReservedQty?: number;
  productionQty?: number;
  // Omitted entirely for Carpenter/Polisher viewers.
  unitPrice?: number;
  totalValue?: number;
  // Optional "this line looks like this" photo picked from the existing
  // Gallery - per-product, same purpose as CustomerOrderItem.referenceImage.
  referenceImageId?: string | null;
  referenceImage?: GalleryImage | null;
}

export interface PartyOrder {
  id: string;
  cotNo?: string | null;
  jobNumber?: string | null;
  orderDate: string;
  shopName: string;
  shopId?: string | null;
  phone?: string | null;
  // Legacy single-product fields - present only on rows created before the
  // multi-line redesign. New orders use `items` instead.
  model?: string | null;
  size?: string | null;
  sizeUnit?: string | null;
  finish?: string | null;
  details?: string | null;
  qty?: number | null;
  items: PartyOrderItem[];
  courierTrack?: string | null;
  actualDeliveryDate?: string | null;
  deliveryStatus: DeliveryStatus;
  createdBy?: { id: string; name: string };
  createdAt: string;
  assignedEmployee?: { id: string; name: string } | null;
  assignedBy?: { id: string; name: string } | null;
  assignedAt?: string | null;
  modelNoUpdatedBy?: { id: string; name?: string | null; role?: string | null } | null;
  modelNoUpdatedAt?: string | null;
  // Omitted entirely for Carpenter/Polisher viewers - `paymentStatus`
  // (a non-monetary SETTLED/DUE flag) is all they get instead.
  price?: number;
  totalAmount?: number;
  payments?: Payment[];
  receivedAmount?: number;
  balanceAmount?: number;
  paymentStatus?: 'SETTLED' | 'DUE';
}

export interface GalleryImage {
  id: string;
  url: string;
  fileName: string;
  fileSize: number;
  modelNo?: string | null;
  caption?: string | null;
  uploadedBy?: { id: string; name: string };
  createdAt: string;
}

export interface Shop {
  id: string;
  name: string;
  contactPerson?: string | null;
  contactPhone?: string | null;
  whatsapp?: string | null;
  address?: string | null;
  isActive: boolean;
}

// One shop's aggregated Party Order numbers - used both as the shop-list
// card data and as the "Overall"/"Filtered" summary pair on the Shop
// Dashboard. totalValue/totalPaid/balanceDue are omitted entirely (not
// zeroed) for viewers who can't see financials, same convention as
// PartyOrder's own price/totalAmount fields.
export interface ShopSummary {
  shopId: string | null;
  shopName: string;
  contactPerson?: string | null;
  contactPhone?: string | null;
  whatsapp?: string | null;
  address?: string | null;
  isActive: boolean;
  orderCount: number;
  totalValue?: number;
  totalPaid?: number;
  balanceDue?: number;
  pendingCount: number;
  deliveredCount: number;
  lastOrderDate: string | null;
}

// One Product Supply Details row - one PartyOrderItem line (or, for legacy
// orders with no items[], one synthesized row from the order's own
// model/size/finish/price fields). price/value are omitted for viewers who
// can't see financials, same convention as ShopSummary's money fields.
export interface ShopSupplyRow {
  orderId: string;
  date: string;
  order: string;
  polishColor: string | null;
  size: string | null;
  pattern: string | null;
  modelNo: string | null;
  price?: number;
  qty: number;
  value?: number;
}

// One Payment Ledger row - one payment against any of the shop's filtered
// orders, oldest first, with the shop's running balance after that payment.
export interface ShopLedgerRow {
  date: string;
  voucherNo: string | null;
  orderValue: number;
  amount: number;
  mode: string | null;
  balance: number;
  // The per-order rows this one shop payment was split into - sent back to
  // edit or remove it.
  paymentIds: string[];
  // Part of this payment stored against Old Balance orders.
  oldAmount?: number;
  // Job Nos of the orders this payment was applied to.
  orderRefs?: string[];
}

// One order on the shop statement (debit side of the Payment Ledger).
export interface ShopOrderLedgerRow {
  orderId: string;
  date: string;
  ref: string | null;
  particulars: string;
  total: number;
  balance: number;
  status: string;
}

export interface ShopDashboardResult {
  shop: Shop;
  overallSummary: ShopSummary;
  filteredSummary: ShopSummary;
  orders: PaginatedResult<PartyOrder>;
  items: ShopSupplyRow[];
  paymentLedger: ShopLedgerRow[];
  orderLedger: ShopOrderLedgerRow[];
}

export interface SupplierSummary {
  id: string;
  name: string;
  phone?: string | null;
  address?: string | null;
  totalPurchaseValue: number;
  totalPaid: number;
  balance: number;
  status: 'DUE' | 'SETTLED';
}

export interface SupplierPurchase {
  id: string;
  date: string;
  particulars: string;
  qty?: number | null;
  unit?: string | null;
  price?: number | null;
  value: number;
  rawMaterialId?: string | null;
  rawMaterial?: { id: string; name: string; unit: string; measurementKind: MaterialMeasurementKind } | null;
  purchase?: { id: string; purchaseNumber: string } | null;
  thicknessIn?: number | null;
  widthIn?: number | null;
  lengthFt?: number | null;
  pieces?: number | null;
}

export interface SupplierPayment {
  id: string;
  date: string;
  particulars?: string | null;
  voucherNo?: string | null;
  amount: number;
  mode?: string | null;
  balanceAfter?: number;
}

export interface SupplierDetail extends SupplierSummary {
  purchases: SupplierPurchase[];
  payments: SupplierPayment[];
}

// Manual, historical "who worked this order" log - shown/entered directly
// on the Customer/Party Order form (see OrderWorkEntry on the backend).
export interface OrderWorkEntry {
  id: string;
  workerName: string;
  workDescription?: string | null;
  workerPrice: number;
  extraPrice?: number | null;
  workDate: string;
  createdAt: string;
}

export type WorkerType = 'CARPENTER' | 'POLISHER' | 'CARVER';

export interface WhatsappGroup {
  id: string;
  name: string;
}

export interface WhatsappChat {
  id: string;
  name: string;
  isGroup: boolean;
  unread: number;
  timestamp: number | null;
  archived?: boolean;
  pinned?: boolean;
  isReadOnly?: boolean;
  isLid?: boolean;
  phoneNumber?: string | null;
}

export interface WhatsappGroupSetting {
  id: string;
  workerType: WorkerType;
  groupId: string;
  groupName?: string | null;
  updatedAt: string;
}

export interface CarpenterSummary {
  id: string;
  name: string;
  phone?: string | null;
  workerType: WorkerType;
  // Deactivated workers are hidden from the active list and can't be
  // assigned new work, but their past work items/payments stay intact -
  // the alternative to deletion for a worker with real history.
  isActive: boolean;
  // The login (Carpenter/Carver/Polisher role User) this payee profile is
  // linked to, if any - lets that user's "My Work" page find their own jobs.
  user?: { id: string; name: string; role: Role } | null;
  // Which named team (of this worker's own type) they belong to, if any -
  // see ProductionTeam. Null/omitted means the type-wide pool, unchanged
  // from before teams existed.
  team?: { id: string; name: string } | null;
  // Omitted entirely for Carpenter/Polisher viewers - they never see
  // wages/balances, including their own or anyone else's.
  totalWorkValue?: number;
  totalPaid?: number;
  balance?: number;
  workItemCount: number;
}

export interface ProductionTeam {
  id: string;
  name: string;
  headUserId?: string | null;
  headUser?: { id: string; name: string; role: string } | null;
  workerType: WorkerType;
  groupId?: string | null;
  groupName?: string | null;
  isActive: boolean;
  workers?: { id: string; name: string; phone?: string | null }[];
}

export type ProductionStage = 'CARPENTER' | 'CARVING' | 'POLISH';
export type ProductionSource = 'CUSTOMER_ORDER' | 'PARTY_ORDER' | 'STOCK' | 'OTHER';
// LIVE = went through the real Assign -> Start -> End workflow. HISTORICAL =
// manually entered from an old paper record (see Historical Entry).
export type EntryType = 'LIVE' | 'HISTORICAL';

export interface CarpenterWorkItem {
  id: string;
  carpenterId?: string | null;
  carpenter?: { id: string; name: string; phone?: string | null; workerType?: WorkerType } | null;
  stage: ProductionStage;
  workDate: string;
  modelNo?: string | null;
  pieceModelNos?: (string | null)[] | null;
  productName: string;
  category?: string | null;
  pattern?: string | null;
  size?: string | null;
  sizeUnit?: string | null;
  entryType?: EntryType;
  // Which colour to polish this piece - only meaningful at the POLISH
  // stage, required whenever production is explicitly assigned there.
  color?: string | null;
  // Omitted for Carpenter/Polisher viewers.
  price?: number;
  extra?: number;
  quantity: number;
  total?: number;
  status: WorkStatus;
  qcNote?: string | null;
  createdBy?: { name: string };
  whatsapp?: { sent: boolean; reason?: string };
  stockMovements?: StockMovement[];
  // Which trigger created this item (default STOCK) - drives the
  // completion-time bridge into Godown Stock vs. an order's
  // FinishedStockItem. See CarpenterService.updateWorkStatus.
  source?: ProductionSource;
  sourceCustomerOrderId?: string | null;
  sourceCustomerOrderItemId?: string | null;
  sourcePartyOrderItemId?: string | null;
  // The Model reference photo picked on the order line this work item came
  // from, if any - lets a production worker see exactly what to build.
  referenceImage?: GalleryImage | null;
  productId?: string | null;
  // Sequential Carpenter -> Carving -> Polish engine fields. batchId ties
  // together the stage-rows of one production run - null on legacy rows
  // that predate the sequential pipeline (still shown on the old
  // QC/Finished Stock flow instead of the new Verification tab).
  batchId?: string | null;
  startedAt?: string | null;
  finishedAt?: string | null;
  notes?: string | null;
  assignedById?: string | null;
  assignedBy?: { name: string } | null;
}

// Historical / Offline Entry - one old paper record, grouped from however
// many employee/stage lines it covers (GET/POST /carpenter-work-items/historical).
export interface HistoricalEntryLine {
  id: string;
  carpenterId: string;
  carpenter?: { id: string; name: string; phone?: string | null; workerType?: WorkerType } | null;
  stage: ProductionStage;
  quantity: number;
  notes?: string | null;
}

export interface HistoricalBatch {
  batchId: string;
  workDate: string;
  modelNo?: string | null;
  productName: string;
  pattern?: string | null;
  size?: string | null;
  sizeUnit?: string | null;
  source: ProductionSource;
  sourceCustomerOrderId?: string | null;
  sourceCustomerOrder?: { id: string; orderId: string; customerName: string } | null;
  sourceCustomerOrderItemId?: string | null;
  sourcePartyOrderItemId?: string | null;
  sourcePartyOrderItem?: { id: string; productName: string; order: { id: string; shopName: string } } | null;
  createdBy?: { id: string; name: string };
  createdAt: string;
  entries: HistoricalEntryLine[];
}

// Production Control Center - GET /carpenter-work-items/dashboard
export interface ProductionDashboard {
  kpis: {
    activeWorkers: number;
    jobsInProgress: number;
    pendingByStage: Record<ProductionStage, number>;
    readyForVerification: number;
    stockProductionToday: number;
    orderProductionToday: number;
    materialsUsedToday: number;
    completedToday: number;
  };
  groups: {
    todaysWork: CarpenterWorkItem[];
    waiting: CarpenterWorkItem[];
    stockProduction: CarpenterWorkItem[];
    orderProduction: CarpenterWorkItem[];
    completedToday: CarpenterWorkItem[];
  };
}

export type QcResult = 'PASSED' | 'FAILED' | 'REWORK_REQUIRED';

export interface QualityCheck {
  id: string;
  jobNumber: string;
  workItemId?: string | null;
  result: QcResult;
  remarks?: string | null;
  inspectedBy?: { id: string; name: string };
  createdAt: string;
}

export type FinishedStockStatus = 'AVAILABLE' | 'RESERVED' | 'DISPATCHED';

export interface FinishedStockItem {
  id: string;
  jobNumber: string;
  productName: string;
  quantity: number;
  completionDate: string;
  location?: string | null;
  status: FinishedStockStatus;
}

export interface DispatchRecord {
  id: string;
  jobNumber: string;
  finishedStockId?: string | null;
  dispatchDate: string;
  vehicle?: string | null;
  driverName?: string | null;
  driverContact?: string | null;
  remarks?: string | null;
  dispatchedBy?: { id: string; name: string };
}

export type CarpenterPaymentType = 'SALARY' | 'ADVANCE' | 'BONUS' | 'EXTRA_WORK' | 'DEDUCTION' | 'OTHER';

export interface CarpenterPayment {
  id: string;
  date: string;
  amount: number;
  mode?: string | null;
  note?: string | null;
  paymentType?: CarpenterPaymentType | null;
  reference?: string | null;
}

export const CARPENTER_PAYMENT_TYPE_LABEL: Record<CarpenterPaymentType, string> = {
  SALARY: 'Salary',
  ADVANCE: 'Advance',
  BONUS: 'Bonus',
  EXTRA_WORK: 'Extra Work',
  DEDUCTION: 'Deduction',
  OTHER: 'Other',
};

export interface CarpenterDetail extends CarpenterSummary {
  workItems: CarpenterWorkItem[];
  // Omitted entirely for Carpenter/Polisher viewers.
  payments?: CarpenterPayment[];
}

export interface DashboardSummary {
  customerOrders: { count: number; pending: number; delivered: number; totalValue: number; totalReceived: number; totalBalance: number };
  partyOrders: { count: number; pending: number; delivered: number; totalValue: number; totalReceived: number; totalBalance: number };
  suppliers: { count: number; totalPurchaseValue: number; totalPaid: number; totalBalance: number };
  carpenters: { count: number };
}

export interface DashboardTrendPoint {
  date: string; // YYYY-MM-DD
  customerOrders: number;
  partyOrders: number;
  paymentsReceived: number;
  productionCompleted: number;
}

// --- Products & Inventory --------------------------------------------------

export interface ProductImage {
  id: string;
  url: string;
  fileName: string;
  fileSize: number;
  isPrimary: boolean;
}

export interface Product {
  id: string;
  sku?: string | null;
  modelNo?: string | null; // "Not Updated" in the UI until Production Employee assigns one
  name: string;
  category?: string | null;
  modelSize?: string | null;
  materialFinish?: string | null;
  sizeUnit?: string | null;
  pattern?: string | null;
  details?: string | null;
  unit?: string | null;
  retailPrice: number; // Unit Price
  wholesalePrice?: number | null;
  costPrice?: number | null;
  isActive: boolean;
  createdAt: string;
  images: ProductImage[];
  // Godown stock - omitted for Carpenter/Polisher viewers (financial strip).
  quantity?: number;
  availableQuantity?: number;
  reservedQuantity?: number;
}

export type ProductStockMovementType = 'IN' | 'RESERVED' | 'RELEASED' | 'DISPATCHED' | 'ADJUSTMENT';

export interface ProductStockMovement {
  id: string;
  productId: string;
  product?: { id: string; name: string; modelNo?: string | null };
  type: ProductStockMovementType;
  quantity: number;
  previousAvailable: number;
  newAvailable: number;
  orderType?: 'CUSTOMER' | 'PARTY' | null;
  orderId?: string | null;
  reason?: string | null;
  createdBy?: { id: string; name: string };
  createdAt: string;
}

export type MaterialGroup = 'WOOD' | 'CARVING' | 'POLISH' | 'OTHER';

// Which physical quantity a material is bought/sold in - separate from
// MaterialGroup (which team uses it). Drives the Suppliers "Add Purchase"
// form's dynamic fields and the material's locked unit.
export type MaterialMeasurementKind = 'BOARD_FEET' | 'SHEET' | 'LIQUID' | 'COUNT' | 'OTHER';

export interface RawMaterial {
  id: string;
  name: string;
  type?: string | null;
  unit: string;
  materialGroup: MaterialGroup;
  measurementKind: MaterialMeasurementKind;
  reorderLevel?: number | null;
  inStock: number;
  purchaseRate: number;
  stockValue: number;
  isLow: boolean;
  // Physical-quantity breakdown - not financial data, visible to everyone
  // who can see inStock.
  totalPurchased: number;
  totalConsumed: number;
  totalAdjusted: number;
  // For a BOARD_FEET material - the plank size from its most recent
  // Purchase, so Issue Material can auto-fill dimensions and only ask for
  // Pieces. Null if no dimensioned purchase has been recorded yet.
  lastPieceDimensions?: { thicknessIn: number; widthIn: number; lengthFt: number } | null;
  // Real sums of each movement's own recorded pieces count - not an
  // estimate. Only movements that actually carry a piece count (dimensioned
  // purchases, Issue Material once Pieces is entered) contribute; a plain
  // Stock Adjustment has none, see hasUntrackedAdjustment. Null for a
  // non-board-feet material, where "pieces" is meaningless.
  totalPurchasedPieces?: number | null;
  totalConsumedPieces?: number | null;
  // True if this material has at least one Adjustment movement, which has
  // no piece count - so totalPurchasedPieces - totalConsumedPieces may not
  // equal the true pieces currently in stock.
  hasUntrackedAdjustment?: boolean;
}

export interface StockMovement {
  id: string;
  rawMaterialId: string;
  rawMaterial?: { id: string; name: string; unit: string };
  type: StockMovementType;
  quantity: number;
  unitCost?: number | null;
  reason?: string | null;
  workItemId?: string | null;
  workItem?: { id: string; productName: string; carpenter?: { name: string; workerType?: WorkerType } | null } | null;
  purchaseId?: string | null;
  purchase?: { id: string; purchaseNumber: string; supplier?: { name: string } | null } | null;
  // Pieces count and per-piece dimensions from this movement's own
  // Purchase line item, when it came from a dimensioned (board-feet)
  // purchase. Null otherwise.
  pieces?: number | null;
  thicknessIn?: number | null;
  widthIn?: number | null;
  lengthFt?: number | null;
  // Server-computed cost for this movement - pieces x per-piece Board
  // Feet x rate when dimension data is available (this movement's own
  // exact size), else quantity x rate. Null when there's no cost data at
  // all (e.g. a manual Stock In with no rate entered).
  amount?: number | null;
  date: string;
  // When this row was actually recorded - `date` above is just the
  // (date-only) day it's logged against, not a timestamp, so a "Time"
  // column needs this instead.
  createdAt: string;
  createdBy?: { name: string };
}

export interface RawMaterialDetail extends RawMaterial {
  stockMovements: StockMovement[];
}

// --- Purchase Orders --------------------------------------------------------

export interface PurchaseItem {
  id: string;
  rawMaterialId: string;
  rawMaterial?: { id: string; name: string; unit: string; measurementKind?: MaterialMeasurementKind };
  // Purchased amount - for a BOARD_FEET material this is the server-computed
  // Total Board Feet, not whatever was typed in. Immediately what enters
  // stock - there is no separate receiving step.
  quantity: number;
  unitPrice: number;
  thicknessIn?: number | null;
  widthIn?: number | null;
  lengthFt?: number | null;
  pieces?: number | null;
}

export interface Purchase {
  id: string;
  purchaseNumber: string;
  supplierId: string;
  supplier?: { id: string; name: string; phone?: string | null };
  status: PurchaseStatus;
  purchaseDate: string;
  notes?: string | null;
  items: PurchaseItem[];
  // Picked from the existing Gallery (by Model No) - see GalleryImage.
  referenceImageId?: string | null;
  referenceImage?: GalleryImage | null;
  totalValue: number;
  createdBy?: { name: string };
  approvedBy?: { name: string } | null;
  approvedAt?: string | null;
  receivedBy?: { name: string } | null;
  receivedAt?: string | null;
  whatsappStatus?: PurchaseWhatsappStatus | null;
  whatsappSentAt?: string | null;
  whatsappError?: string | null;
  createdAt: string;
}

// --- Unified payments & reports ---------------------------------------------

export type PaymentSource = 'CUSTOMER_ORDER' | 'PARTY_ORDER' | 'SUPPLIER' | 'CARPENTER' | 'EXPENSE' | 'INVESTOR' | 'BANK_FINANCE';

export interface UnifiedPayment {
  id: string;
  source: PaymentSource;
  date: string;
  amount: number;
  mode?: string | null;
  note?: string | null;
  relatedName: string;
  relatedId: string;
  direction: 'IN' | 'OUT';
  /** Investor and bank entries only. */
  entryType?: InvestorTransactionType;
}

export interface UnifiedPaymentsResponse {
  payments: UnifiedPayment[];
  totalIn: number;
  totalOut: number;
  net: number;
}

export interface SalesReportRow {
  channel: 'Retail' | 'Wholesale';
  date: string;
  reference: string;
  party: string;
  value: number;
  received: number;
  status: DeliveryStatus;
}

export interface SalesReport {
  rows: SalesReportRow[];
  count: number;
  totalValue: number;
  totalReceived: number;
  totalBalance: number;
}

export interface ProfitAndLoss {
  revenue: { retail: number; wholesale: number; total: number };
  costs: { materials: number; labour: number; total: number };
  profit: number;
}

// --- Audit log ---------------------------------------------------------------

// --- Global Job/Model Number tracking -----------------------------------

export interface TrackMaterialPurchase {
  date: string;
  quantity: number;
  purchaseNumber?: string | null;
  supplierName?: string | null;
  supplierPhone?: string | null;
  unitCost?: number | null;
}

export interface TrackMaterial {
  id: string;
  rawMaterialName: string;
  rawMaterialType?: string | null;
  unit: string;
  quantityIssued: number;
  issuedDate: string;
  purchaseHistory: TrackMaterialPurchase[];
}

export interface TrackWorkItem {
  id: string;
  modelNo?: string | null;
  stage: string;
  productName: string;
  category?: string | null;
  size?: string | null;
  quantity: number;
  status: WorkStatus;
  assignedDate: string;
  startedAt?: string | null;
  finishedAt?: string | null;
  qcNote?: string | null;
  photoUrl?: string | null;
  carpenter?: { name: string; phone?: string | null; workerType?: WorkerType } | null;
  createdBy?: string;
  price?: number;
  extra?: number;
  total?: number;
  materials: TrackMaterial[];
}

export interface TrackResult {
  query: string;
  found: boolean;
  product: {
    id: string;
    sku?: string | null;
    modelNo?: string | null;
    name: string;
    category?: string | null;
    modelSize?: string | null;
    materialFinish?: string | null;
    unit?: string | null;
    isActive: boolean;
    retailPrice?: number;
    wholesalePrice?: number | null;
    costPrice?: number | null;
  } | null;
  customerOrders: {
    id: string;
    orderId: string;
    jobNumber?: string | null;
    customerName: string;
    phone?: string | null;
    address?: string | null;
    product: string;
    colour?: string | null;
    deliveryStatus: DeliveryStatus;
    orderDate: string;
    expectedDeliveryDate?: string | null;
    actualDeliveryDate?: string | null;
    cotTrack?: string | null;
    carvingRequired?: boolean;
    specialInstructions?: string | null;
    createdBy?: string;
    assignedEmployee?: string | null;
    modelNoUpdatedBy?: string | null;
    modelNoUpdatedAt?: string | null;
    paymentStatus: 'SETTLED' | 'DUE';
    orderValue?: number;
    totalReceived?: number;
    balanceAmount?: number;
  }[];
  // Multi-line Customer Order matches via each line's own Catalog Model No
  // (Product link) - separate from customerOrders above, which only
  // matches the order-level cotTrack. Same shape/purpose as
  // partyOrderItems below.
  customerOrderItems: {
    id: string;
    orderId: string;
    modelNo?: string | null;
    productName: string;
    category?: string | null;
    size?: string | null;
    quantity: number;
    stockReservedQty: number;
    productionQty: number;
    orderIdLabel: string;
    customerName: string;
    phone?: string | null;
    address?: string | null;
    deliveryStatus: DeliveryStatus;
    orderDate: string;
    actualDeliveryDate?: string | null;
    createdBy?: string;
    modelNoSetBy?: string | null;
    modelNoSetAt?: string | null;
    paymentStatus: 'SETTLED' | 'DUE';
    unitPrice?: number;
    totalReceived?: number;
    balanceAmount?: number;
  }[];
  partyOrders: {
    id: string;
    cotNo?: string | null;
    shopName: string;
    phone?: string | null;
    model: string;
    finish?: string | null;
    qty: number;
    deliveryStatus: DeliveryStatus;
    orderDate: string;
    actualDeliveryDate?: string | null;
    createdBy?: string;
    assignedEmployee?: string | null;
    modelNoUpdatedBy?: string | null;
    modelNoUpdatedAt?: string | null;
    paymentStatus: 'SETTLED' | 'DUE';
    price?: number;
    totalAmount?: number;
    totalReceived?: number;
    balanceAmount?: number;
  }[];
  // Multi-line Party Order matches (current flow) - one per matching
  // product line, since an order can now hold many different Model Nos.
  partyOrderItems: {
    id: string;
    orderId: string;
    modelNo?: string | null;
    productName: string;
    finish?: string | null;
    size?: string | null;
    qty: number;
    stockReservedQty: number;
    productionQty: number;
    shopName: string;
    phone?: string | null;
    deliveryStatus: DeliveryStatus;
    orderDate: string;
    actualDeliveryDate?: string | null;
    createdBy?: string;
    modelNoUpdatedBy?: string | null;
    modelNoUpdatedAt?: string | null;
    paymentStatus: 'SETTLED' | 'DUE';
    unitPrice?: number;
    totalValue?: number;
    totalReceived?: number;
    balanceAmount?: number;
  }[];
  workItems: TrackWorkItem[];
  expenses?: {
    id: string;
    voucherNumber?: number | null;
    date: string;
    amount: number;
    particulars: string;
    reference?: string | null;
    categoryName: string;
    categoryScope?: string | null;
    referenceTypeName?: string | null;
    paymentMode?: string | null;
    createdBy: string;
  }[];
  carpenterPayments?: {
    id: string;
    voucherNo?: string | null;
    reference?: string | null;
    date: string;
    amount: number;
    mode?: string | null;
    paymentType: string;
    carpenterName: string;
    carpenterPhone?: string | null;
    createdBy?: string | null;
  }[];
  purchaseOrders?: {
    id: string;
    purchaseNumber: string;
    invoiceNumber?: string | null;
    date: string;
    status: string;
    supplierName: string;
    supplierPhone?: string | null;
    totalAmount?: number;
  }[];
  investorTransactions?: {
    id: string;
    type: string;
    date: string;
    amount: number;
    reference?: string | null;
    paymentMode?: string | null;
    notes?: string | null;
    investorName: string;
  }[];
  supplierPayments?: {
    id: string;
    voucherNo?: string | null;
    particulars?: string | null;
    date: string;
    amount: number;
    balanceAfter?: number | null;
    mode?: string | null;
    supplierId: string;
    supplierName: string;
    supplierPhone?: string | null;
    createdBy?: string | null;
  }[];
}

export interface AuditLogEntry {
  id: string;
  userId?: string | null;
  userEmail?: string | null;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  metadata?: Record<string, unknown> | null;
  createdAt: string;
  user?: { name: string; role: Role } | null;
}

// Persisted, server-tracked notifications (production stage/material
// events) - distinct from NotificationBell's other, locally-computed
// sources (low stock, QC-pending work items, pending POs).
export interface AppNotification {
  id: string;
  userId: string;
  type: string;
  title: string;
  message: string;
  targetType?: string | null;
  targetId?: string | null;
  isRead: boolean;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Expenses (Super Admin financial control center)
// ---------------------------------------------------------------------------

export type ExpenseScope = 'COMPANY' | 'PERSONAL';
export type ExpenseRecordStatus = 'ACTIVE' | 'ARCHIVED';

export interface ExpenseCategory {
  id: string;
  name: string;
  scope: ExpenseScope | null;
  defaultReferenceTypeId?: string | null;
  defaultReferenceType?: ExpenseReferenceType | null;
  isActive: boolean;
}

export interface ExpenseReferenceType {
  id: string;
  code: string;
  label: string;
  isActive: boolean;
}

export interface ExpensePaymentMode {
  id: string;
  name: string;
  isActive: boolean;
}

export interface Expense {
  id: string;
  date: string;
  voucherNumber: number | null;
  referenceTypeId?: string | null;
  referenceType?: ExpenseReferenceType | null;
  categoryId: string;
  category: ExpenseCategory;
  particulars: string;
  amount: number;
  paymentModeId: string;
  paymentMode: ExpensePaymentMode;
  scope: ExpenseScope;
  paidBy?: string | null;
  employeeId?: string | null;
  employee?: { id: string; name: string; phone?: string | null } | null;
  vendorName?: string | null;
  description?: string | null;
  notes?: string | null;
  attachmentUrl?: string | null;
  tags?: string | null;
  status: ExpenseRecordStatus;
  createdBy?: { id: string; name: string };
  updatedBy?: { id: string; name: string } | null;
  createdAt: string;
  updatedAt: string;
}

export interface ExpenseAuditEntry {
  id: string;
  action: string;
  changes?: Record<string, { old: unknown; new: unknown }> | null;
  user?: { id: string; name: string } | null;
  createdAt: string;
}

export interface ExpenseSummary {
  overallTotal: number;
  companyTotal: number;
  personalTotal: number;
  today: number;
  thisWeek: number;
  thisMonth: number;
  thisYear: number;
  byCategory: { categoryId: string; categoryName: string; total: number }[];
  byPaymentMode: { paymentModeId: string; paymentModeName: string; total: number }[];
}

export interface ExpenseMonthly {
  year: number;
  month: number;
  total: number;
  company: number;
  personal: number;
  byCategory: { categoryId: string; categoryName: string; total: number }[];
}

// ---------------------------------------------------------------------------
// Investors & Bank Finance (principal + interest)
// ---------------------------------------------------------------------------

/** PAYOUT = old profit-share payout, counted as interest paid. */
export type InvestorTransactionType = 'INVESTMENT' | 'PAYOUT' | 'INTEREST' | 'PRINCIPAL' | 'EMI';
export type InvestmentKind = 'INVESTOR' | 'BANK';

export interface InvestorTransaction {
  id: string;
  investorId: string;
  type: InvestorTransactionType;
  label?: string;
  split?: { interest: number; principal: number; advance?: number } | null;
  date: string;
  amount: number;
  paymentMode?: string | null;
  reference?: string | null;
  notes?: string | null;
  createdById?: string | null;
  createdBy?: { id: string; name: string; email?: string } | null;
  createdAt: string;
  updatedAt: string;
}

export interface InvestorSummary {
  principalReceived: number;
  principalRepaid: number;
  principalLeft: number;
  interestDue: number;
  interestPaid: number;
  /** Investor: interest due now (negative = paid ahead). Bank: interest inside the EMIs still to come. */
  interestLeft: number;
  /** Investor: one month's interest now. Bank: the EMI. */
  monthlyPayment: number;
  /** To pay today, including anything carried forward from earlier months. */
  dueNow: { interest: number; principal: number; total: number };
  /** Bank: paid before its due date, used on that date. */
  advance: number;
  emi: null | { amount: number; paid: number; tenure: number | null; left: number | null; nextDate: string | null; overdue: number };
  canSettle: boolean;
}

export interface Investor {
  id: string;
  kind: InvestmentKind;
  name: string;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  panNumber?: string | null;
  bankDetails?: string | null;
  monthlyRate?: number | null;
  annualRate?: number | null;
  tenureMonths?: number | null;
  emiAmount?: number | null;
  emiStartDate?: string | null;
  status: 'ACTIVE' | 'SETTLED' | 'INACTIVE';
  completed: boolean;
  settledAt?: string | null;
  joinedDate: string;
  notes?: string | null;
  summary: InvestorSummary;
  transactionsCount?: number;
  transactions?: InvestorTransaction[];
  createdAt: string;
  updatedAt: string;
}

export interface InvestorStats {
  totalInvestors: number;
  activeInvestors: number;
  totalCapitalInvested: number;
  totalPayoutsDistributed: number;
  netActiveCapital: number;
  overallRoi: number;
  lifetimeCompanyRevenue: number;
  lifetimeCompanyCosts: number;
  lifetimeCompanyNetProfit: number;
}


