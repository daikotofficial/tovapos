export type StockStatus = 'in-stock' | 'low' | 'critical' | 'out' | 'expiring-soon' | 'expired';

export type ProductCategory = string;

export interface InventoryCodeAlias {
  code: string;
  kind: 'sku' | 'barcode';
  batchId: string;
  active: boolean;
  addedAt: string;
  inactivatedAt?: string;
}

export interface StockBatch {
  id: string;
  productId: string;
  productName: string;
  sku: string;
  barcode?: string;
  quantityReceived: number;
  quantityRemaining: number;
  unitCost: number;
  sellingPrice: number;
  expiryDate: string;
  supplier?: string;
  supplierPhone?: string;
  invoiceNumber?: string;
  receivedAt: string;
  status: 'active' | 'exhausted' | 'returned';
}

export interface InventoryItem {
  id: string;
  name: string;
  genericName: string;
  sku: string;
  barcode?: string;
  skuAliases?: InventoryCodeAlias[];
  barcodeAliases?: InventoryCodeAlias[];
  variantName?: string;
  description?: string;
  category: ProductCategory;
  batchLot: string;
  currentQty: number;
  reorderLevel: number;
  maxStock: number;
  unitCost: number;
  sellingPrice: number;
  packPricingEnabled?: boolean;
  packPrice?: number;
  packQuantity?: number;
  packUnit?: 'pack' | 'carton';
  profitMargin?: number;
  discountType?: 'none' | 'percentage' | 'fixed';
  discountValue?: number;
  taxApplicable?: boolean;
  taxId?: string;
  taxRate?: number;
  taxMode?: 'inclusive' | 'exclusive';
  expiryDate: string;
  manufactureDate: string;
  supplier: string;
  supplierPhone?: string;
  supplierInvoiceNumber?: string;
  unitOfMeasurement?: string;
  imageUrl?: string;
  productStatus?: 'active' | 'inactive';
  requiresApproval: boolean;
  isControlled: boolean;
  stockStatus: StockStatus;
  location: string;
  lastRestocked: string;
  createdAt?: string;
  updatedAt?: string;
}

export type PaymentMethod = 'cash' | 'card' | 'bank-transfer' | 'split' | 'credit';

export type SplitPaymentMethod = Exclude<PaymentMethod, 'split' | 'credit'>;

export type PaymentBreakdown = Partial<Record<SplitPaymentMethod, number>>;

export type CreditPaymentMethod = Exclude<PaymentMethod, 'credit'>;

export interface CreditPayment {
  id: string;
  amount: number;
  method: CreditPaymentMethod;
  recordedAt: string;
  recordedBy: string;
  notes?: string;
}

export interface SaleLineItem {
  id: string;
  inventoryItemId: string;
  productId: string;
  name: string;
  genericName: string;
  sku: string;
  barcode?: string;
  batchLot: string;
  expiryDate: string;
  quantity: number;
  unitPrice: number;
  unitCost: number;
  saleUnit?: 'piece' | 'pack' | 'carton';
  unitsPerSale?: number;
  discount: number;
  lineTotal: number;
  discountAmount?: number;
  taxApplicable?: boolean;
  taxRate?: number;
  taxMode?: 'inclusive' | 'exclusive';
  taxAmount?: number;
  requiresApproval: boolean;
  isControlled: boolean;
  category: string;
}

export interface SaleTransaction {
  id: string;
  transactionId: string;
  customerId?: string;
  items: SaleLineItem[];
  subtotal: number;
  discountTotal: number;
  taxAmount: number;
  grandTotal: number;
  loyaltyPointsEarned?: number;
  loyaltyPointsRedeemed?: number;
  loyaltyCreditAmount?: number;
  paymentMethod: PaymentMethod;
  paymentStatus?: 'paid' | 'unpaid' | 'partial';
  amountPaid?: number;
  amountDue?: number;
  creditPayments?: CreditPayment[];
  cashTendered?: number;
  changeGiven?: number;
  paymentBreakdown?: PaymentBreakdown;
  customerName?: string;
  timestamp: string;
  cashier: string;
  cashierId?: string;
  shiftId?: string;
  branch?: string;
  status: 'completed' | 'voided' | 'refunded';
  syncStatus: 'pending' | 'synced' | 'failed';
}

export interface StockMovement {
  id: string;
  operationId: string;
  inventoryItemId: string;
  /** The stock balance scope this movement belongs to. */
  branch?: string;
  productName: string;
  sku: string;
  barcode?: string;
  batchLot: string;
  type: 'sale' | 'restock' | 'receive' | 'return' | 'adjustment' | 'refund' | 'sync-correction';
  quantityDelta: number;
  quantityBefore: number;
  quantityAfter: number;
  unitCost: number;
  unitPrice?: number;
  referenceId: string;
  referenceLabel: string;
  reason: string;
  batchId?: string;
  supplier?: string;
  supplierPhone?: string;
  invoiceNumber?: string;
  valueBefore?: number;
  valueAfter?: number;
  createdAt: string;
  createdBy: string;
  syncStatus: 'pending' | 'synced' | 'failed';
}

export type ExpenseCategory = string;

export type ExpensePaymentMethod = 'cash' | 'card' | 'bank-transfer' | 'mobile';

export interface ExpenseRecord {
  id: string;
  expenseId: string;
  title: string;
  category: ExpenseCategory;
  amount: number;
  paymentMethod: ExpensePaymentMethod;
  vendorName?: string;
  notes?: string;
  incurredAt: string;
  recordedBy: string;
  status: 'recorded' | 'voided';
  syncStatus: 'pending' | 'synced' | 'failed';
  createdAt: string;
  updatedAt?: string;
  businessArea?: 'retail' | 'hospitality';
}

export interface RecordExpenseInput {
  title: string;
  category: ExpenseCategory;
  amount: number;
  paymentMethod: ExpensePaymentMethod;
  vendorName?: string;
  notes?: string;
  incurredAt: string;
  recordedBy: string;
}

export interface InputVatRecord {
  id: string;
  recordNumber: string;
  date: string;
  vendorName: string;
  vendorTin?: string;
  invoiceNumber?: string;
  goodsAmount: number;
  inputVatAmount: number;
  totalInvoiceAmount?: number;
  notes?: string;
  recordedBy: string;
  status: 'recorded' | 'voided';
  createdAt: string;
  updatedAt: string;
}

export type SyncEntity =
  | 'inventory'
  | 'stockMovement'
  | 'sale'
  | 'user'
  | 'customer'
  | 'vendor'
  | 'settings'
  | 'expense'
  | 'inputVat'
  | 'expenseHead'
  | 'report'
  | 'hospitalityService'
  | 'hospitalityReservation'
  | 'hospitalityGuest';
export type SyncAction = 'create' | 'update' | 'delete';

export interface SyncQueueItem {
  id: string;
  operationId: string;
  idempotencyKey: string;
  entity: SyncEntity;
  entityId: string;
  action: SyncAction;
  payload: unknown;
  createdAt: string;
  createdOffline: boolean;
  attempts: number;
  status: 'pending' | 'processing' | 'failed' | 'synced';
  lastError?: string;
  conflictStrategy?: 'server-wins' | 'client-wins' | 'merge-delta' | 'manual-review';
  dependsOn?: string[];
}

export interface SaleInputItem {
  inventoryItemId: string;
  quantity: number;
  discount: number;
  unitPrice: number;
  saleUnit?: 'piece' | 'pack' | 'carton';
}

export interface CompleteSaleInput {
  items: SaleInputItem[];
  subtotal: number;
  discountTotal: number;
  taxAmount: number;
  grandTotal: number;
  paymentMethod: PaymentMethod;
  cashTendered?: number;
  changeGiven?: number;
  paymentBreakdown?: PaymentBreakdown;
  customerName?: string;
  customerId?: string;
  loyaltyPointsToRedeem?: number;
  cashier: string;
  shiftId?: string;
}

export interface ReconcileCreditSaleInput {
  amount: number;
  method: CreditPaymentMethod;
  recordedBy: string;
  notes?: string;
}

export type Permission =
  | 'view-only'
  | 'dashboard'
  | 'checkout'
  | 'add-product'
  | 'edit-product'
  | 'delete-product'
  | 'inventory'
  | 'adjust-stock'
  | 'stock-management'
  | 'give-discount'
  | 'void-sale'
  | 'reports'
  | 'credit-sales'
  | 'export-reports'
  | 'users'
  | 'settings'
  | 'customers'
  | 'vendors'
  | 'expenses'
  | 'refunds'
  | 'view-profit'
  | 'view-cost-price'
  | 'expiry-alerts'
  | 'manage-tax'
  | 'branches'
  | 'notifications'
  | 'sync-logs'
  | 'categories'
  | 'expense-heads'
  | 'hospitality-reservations'
  | 'hospitality-rooms'
  | 'hospitality-guests'
  | 'hospitality-payments'
  | 'warehouse-view'
  | 'warehouse-receive'
  | 'warehouse-process'
  | 'warehouse-dispatch'
  | 'warehouse-approve'
  | 'warehouse-receive-transfer'
  | 'warehouse-adjust';

export type WarehouseLocationKind = 'warehouse' | 'store';
export type WarehouseStockState = 'available' | 'reserved' | 'in-transit' | 'quarantined';
export type WarehouseStockSource = 'received' | 'processed';
export type WarehouseTransferStatus =
  | 'draft'
  | 'requested'
  | 'approved'
  | 'dispatched'
  | 'partially-received'
  | 'received'
  | 'cancelled';

export interface WarehouseLocation {
  id: string;
  name: string;
  kind: WarehouseLocationKind;
  branch?: string;
  active: boolean;
  createdAt: string;
  createdBy: string;
}

export interface WarehouseProduct {
  id: string;
  name: string;
  sku: string;
  unitOfMeasurement: string;
  active: boolean;
  createdAt: string;
  createdBy: string;
}

export interface WarehouseStock {
  id: string;
  locationId: string;
  productId: string;
  productName: string;
  sku: string;
  batchLot: string;
  quantity: number;
  unit: string;
  unitCost: number;
  sellingPrice?: number;
  expiryDate?: string;
  receivedDate: string;
  state: WarehouseStockState;
  sourceType: WarehouseStockSource;
  updatedAt: string;
}

export interface WarehouseTransferLine {
  id: string;
  stockId?: string;
  productId: string;
  productName: string;
  sku: string;
  batchLot: string;
  quantityRequested: number;
  quantityDispatched: number;
  quantityReceived: number;
  quantityRejected: number;
  unit: string;
  unitCost: number;
  sellingPrice?: number;
  expiryDate?: string;
  receivedDate?: string;
  notes?: string;
}

export interface WarehouseTransfer {
  id: string;
  transferNumber: string;
  fromLocationId: string;
  toLocationId: string;
  status: WarehouseTransferStatus;
  lines: WarehouseTransferLine[];
  requestedBy: string;
  requestedAt: string;
  approvedBy?: string;
  approvedAt?: string;
  approvalNote?: string;
  dispatchedBy?: string;
  dispatchedAt?: string;
  receivedBy?: string;
  receivedAt?: string;
  finalApprovalNote?: string;
  finalApprovedBy?: string;
  finalApprovedAt?: string;
  notes?: string;
}

export type WarehouseLedgerEntryType =
  | 'receipt'
  | 'processing-input'
  | 'processing-output'
  | 'processing-loss'
  | 'processing-offcut'
  | 'reserve'
  | 'release'
  | 'dispatch'
  | 'transfer-receipt'
  | 'rejection'
  | 'adjustment'
  | 'reversal';

export interface WarehouseLedgerEntry {
  id: string;
  operationId: string;
  referenceId: string;
  locationId: string;
  productId: string;
  productName: string;
  sku: string;
  batchLot: string;
  type: WarehouseLedgerEntryType;
  quantityDelta: number;
  balanceAfter: number;
  unit: string;
  unitCost: number;
  receivedDate?: string;
  performedBy: string;
  performedByUserId: string;
  performedByRole: UserRole;
  reason: string;
  metadata?: Record<string, unknown>;
  createdAt: string;
}

export type UserRole =
  | 'super-admin'
  | 'owner'
  | 'manager'
  | 'cashier'
  | 'inventory'
  | 'accountant'
  | 'expense-clerk'
  | 'auditor'
  | 'viewer'
  | 'custom'
  | 'receptionist'
  | 'housekeeping'
  | 'booking-agent';

export interface TovaUser {
  id: string;
  name: string;
  email: string;
  phone?: string;
  role: UserRole;
  permissions: Permission[];
  status: 'active' | 'suspended';
  branch?: string;
  pin: string;
  passwordHash?: string;
  passwordSalt?: string;
  passwordUpdatedAt?: string;
  newPassword?: string;
  lastLogin?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface RegisterBusinessInput {
  businessName: string;
  registrationNumber?: string;
  ownerName: string;
  email: string;
  phone: string;
  address?: string;
  password: string;
  confirmPassword?: string;
  agreeTerms?: boolean;
  businessMode?: BusinessMode;
  referralCode?: string;
}

export type BusinessMode = 'retail' | 'hospitality' | 'retail-hospitality';

export type HospitalityReservationStatus = 'reserved' | 'checked-in' | 'checked-out' | 'cancelled';

export interface HospitalityService {
  id: string;
  name: string;
  code: string;
  type?: 'room' | 'service';
  description?: string;
  amenities?: string[];
  capacity?: number;
  rate: number;
  rateUnit: 'night' | 'hour' | 'service';
  taxRate?: number;
  taxMode?: 'inclusive' | 'exclusive';
  active: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface HospitalityReservation {
  id: string;
  reservationCode: string;
  serviceId: string;
  serviceName: string;
  guestId?: string;
  guestName: string;
  guestPhone: string;
  guestEmail?: string;
  guestIdentityNumber?: string;
  checkInAt: string;
  checkOutAt: string;
  quantity: number;
  rate: number;
  discount: number;
  taxRate: number;
  taxMode: 'inclusive' | 'exclusive';
  subtotal: number;
  taxAmount: number;
  total: number;
  status: HospitalityReservationStatus;
  amountPaid: number;
  paymentStatus?: 'unpaid' | 'partial' | 'paid';
  paymentMethod?: CreditPaymentMethod;
  paymentRecordedAt?: string;
  notes?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  email?: string;
  address?: string;
  loyaltyPoints: number;
  creditLimit: number;
  totalSpend: number;
  discountRules?: CustomerDiscountRule[];
  createdAt: string;
  updatedAt?: string;
}

/** Hospitality guest records are intentionally separate from retail customers. */
export interface HospitalityGuest {
  id: string;
  name: string;
  phone: string;
  email?: string;
  identityNumber?: string;
  address?: string;
  city?: string;
  country?: string;
  notes?: string;
  createdAt: string;
  updatedAt?: string;
}

export type CustomerDiscountType = 'percentage' | 'fixed-unit-price';

export interface CustomerDiscountRule {
  id: string;
  inventoryItemId: string;
  type: CustomerDiscountType;
  value: number;
  maxQuantity?: number;
  active: boolean;
}

export interface Vendor {
  id: string;
  name: string;
  contactName: string;
  phone: string;
  email?: string;
  address?: string;
  paymentTerms: string;
  outstandingBalance: number;
  createdAt: string;
  updatedAt?: string;
}

export interface BusinessSettings {
  id: 'settings';
  businessName: string;
  businessMode?: BusinessMode;
  activeBusinessMode?: 'retail' | 'hospitality';
  logoUrl?: string;
  address?: string;
  phone?: string;
  email?: string;
  taxName?: string;
  taxNumber?: string;
  currency: string;
  taxRate: number;
  taxRates?: TaxDefinition[];
  taxMode?: 'inclusive' | 'exclusive';
  receiptFooter: string;
  subscriptionPlanId?: 'starter' | 'pro' | 'delux';
  subscriptionStatus?: 'trialing' | 'active' | 'past-due' | 'cancelled';
  subscriptionRenewsAt?: string;
  subscriptionBillingCycle?: 'monthly' | 'yearly';
  paystackCustomerCode?: string;
  paystackSubscriptionCode?: string;
  allowOfflineSales: boolean;
  allowNegativeStock?: boolean;
  allowSellingBelowCost?: boolean;
  allowCashierDiscounts?: boolean;
  allowCashierPriceOverride?: boolean;
  requireManagerForRefunds: boolean;
  lowStockAlertDays: number;
  expiryAlertDays?: number;
  notificationRecipients?: string;
  expiryEmailRecipients?: string;
  notificationChannels?: {
    inApp: boolean;
    dashboard: boolean;
    email: boolean;
  };
  themeColor?: string;
  themeMode?: 'light' | 'dark';
  fontFamily?: string;
  receiptPrefix?: string;
  receiptShowLogo?: boolean;
  receiptShowBusinessDetails?: boolean;
  receiptShowCustomer?: boolean;
  nextReceiptNumber?: number;
  branches?: string[];
  productCategories?: ProductCategory[];
  expenseCategories?: ExpenseCategory[];
  paymentMethods?: PaymentMethod[];
  loyaltyEnabled?: boolean;
  loyaltyEarnPercent?: number;
  loyaltyRedemptionThreshold?: number;
  barcodePrintingEnabled?: boolean;
  barcodeShowDescription?: boolean;
  barcodeShowPrice?: boolean;
  barcodeShowCodeText?: boolean;
  barcodeLabelWidthMm?: number;
  barcodeLabelHeightMm?: number;
  barcodeMarginTopMm?: number;
  barcodeMarginRightMm?: number;
  barcodeMarginBottomMm?: number;
  barcodeMarginLeftMm?: number;
  barcodeGraphicWidthPercent?: number;
  barcodeGraphicHeightMm?: number;
  barcodeColumns?: number;
  barcodeGapMm?: number;
  updatedAt?: string;
}

export interface TaxDefinition {
  id: string;
  name: string;
  rate: number;
  mode: 'inclusive' | 'exclusive';
  active: boolean;
}

export interface SupportTicket {
  id: string;
  tenantId: string;
  tenantName?: string;
  businessMode?: BusinessMode;
  subject: string;
  message: string;
  status: 'open' | 'pending' | 'resolved' | 'closed';
  priority: 'low' | 'normal' | 'high' | 'urgent';
  createdBy: string;
  createdByEmail?: string;
  response?: string;
  respondedBy?: string;
  respondedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AppNotification {
  id: string;
  tenantId: string;
  tenantName?: string;
  targetUserId?: string | null;
  targetUserName?: string | null;
  title: string;
  message: string;
  tone: 'info' | 'success' | 'warning' | 'danger';
  sentBy: string;
  sentByEmail?: string;
  createdAt: string;
  readAt?: string | null;
}
