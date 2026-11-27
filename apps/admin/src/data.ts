export function formatPrice(rupees: number | string | null | undefined): string {
  const num = typeof rupees === "number" ? rupees : Number(rupees) || 0;
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(num);
}

export interface AdminOrderRefund {
  amountRupees: number;
  status: string;
  gateway?: string;
  reference?: string;
  verifiedAt?: string | null;
  notes?: string | null;
}

export interface AdminOrder {
  id: string;
  orderNumber: string;
  mode: "READY_STOCK" | "MADE_TO_ORDER";
  customerName: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  items: { name: string; quantity: number; priceRupees: number }[];
  itemsSubtotalRupees: number;
  deliveryFeeRupees: number;
  totalAmountRupees: number;
  amountPaidRupees: number;
  balanceDueRupees: number;
  status:
    | "PAYMENT_CONFIRMED"
    | "CONFIRMED"
    | "GRACE_PERIOD_ACTIVE"
    | "IN_PRODUCTION"
    | "WORKSHOP_CRAFTING"
    | "QC_INSPECTION"
    | "PRODUCTION_COMPLETED"
    | "AWAITING_DISPATCH"
    | "DISPATCHED"
    | "DELIVERED"
    | "CANCELLED"
    | "REFUNDED";
  carrierName: string;
  awbNumber?: string;
  graceDaysRemaining?: number;
  isGraceActive?: boolean;
  releaseEligibleDate?: string | null;
  isFullyPaid?: boolean;
  paymentStatusLabel?: string;
  qcNotes?: string;
  qcImages?: string[];
  refund?: AdminOrderRefund | null;
  cancelledAt?: string | null;
  quoteNumber?: string | null;
  placedAt: string;
}

export interface BulkInquiry {
  id: string;
  inquiryNumber?: string;
  clientName: string;
  practiceOrStudio: string;
  email: string;
  phone: string;
  destinationCity: string;
  destinationPincode: string;
  requestedEditions: string;
  quantityUnits: number;
  specifications: string;
  lineItemsJson?: string | null;
  lineItems?: Array<{
    name: string;
    finish?: string;
    quantity: number;
    unitPriceRupees: number;
  }>;
  quoteNumber?: string | null;
  quoteStatus?: string | null;
  orderNumber?: string | null;
  orderStatus?: string | null;
  orderId?: string | null;
  status: "NEW" | "IN_REVIEW" | "QUOTE_ISSUED" | "ORDER_CONFIRMED" | "ORDER_CANCELLED" | "CLOSED" | string;
  submittedAt: string;
}

export interface SupportTicket {
  id: string;
  ticketNumber: string;
  orderNumber?: string;
  customerName: string;
  email: string;
  phone: string;
  subject: string;
  category:
    | "ORDER_INQUIRY"
    | "SPEC_ALTERATION"
    | "DELIVERY_SCHEDULE"
    | "DAMAGE_REPORT"
    | "CANCELLATION"
    | "GENERAL_ASSISTANCE"
    | (string & {});
  priority: "NORMAL" | "HIGH" | "URGENT";
  status: "OPEN" | "IN_PROGRESS" | "RESOLVED";
  createdAt: string;
  messages: {
    id: string;
    sender: "CUSTOMER" | "STAFF";
    authorName: string;
    text: string;
    timestamp: string;
  }[];
}

export interface CustomerProfileAddress {
  id: string;
  label: string;
  fullName: string;
  phone: string;
  addressLine1: string;
  addressLine2?: string;
  city: string;
  state: string;
  pincode: string;
  isDefault: boolean;
}

export interface CustomerProfile {
  id: string;
  name: string;
  email: string;
  phone: string;
  practiceOrStudio?: string;
  gstin?: string;
  emailVerified?: boolean;
  isRegistered: boolean;
  totalOrders: number;
  lifetimeSpendRupees: number;
  city: string;
  state: string;
  pincode: string;
  addresses?: CustomerProfileAddress[];
  createdAt: string;
  notes?: string;
}

export interface CatalogueVariantItem {
  id: string;
  sku: string;
  title: string;
  materialFinish?: string;
  color?: string;
  imageUrl?: string | null;
  imageUrls?: string[];
  priceRupees: number;
  stock: number;
  description?: string;
  dimensions?: string;
  weightGrams?: number;
  isPublished?: boolean;
}

export interface CatalogueItem {
  id: string;
  slug: string;
  sku?: string;
  name: string;
  category: string;
  categorySlug?: string;
  subcategory?: string | null;
  productType?: string | null;
  mode: "READY_STOCK" | "MADE_TO_ORDER" | "QUOTE_ONLY";
  priceRupees: number;
  minPriceRupees?: number;
  maxPriceRupees?: number;
  isVariablePrice?: boolean;
  availableStock: number;
  reservedStock: number;
  isPublished: boolean;
  primaryImageUrl?: string | null;
  imageUrls?: string[];
  variants?: CatalogueVariantItem[];
  shortDescription: string;
  fullDescription: string;
  materials: string[];
  dimensions: string;
  weightGrams: number;
  packedWeightKg: number;
  packedVolumetricKg: number;
  returnPolicy: string;
  markdownFile: string;
  allowedDeliveryZones?: string[];
}

export interface DeliveryZoneConfig {
  code: "ZONE_A" | "ZONE_B" | "ZONE_C" | "ZONE_D" | "ZONE_E";
  letter: "A" | "B" | "C" | "D" | "E";
  name: string;
  label: string;
  description: string;
}

export const DELIVERY_ZONES_CONFIG: DeliveryZoneConfig[] = [
  { code: "ZONE_A", letter: "A", name: "Zone A", label: "Intra-City Metro (NCR Hub)", description: "Origin hub local radius (<50km) with expedited ground courier" },
  { code: "ZONE_B", letter: "B", name: "Zone B", label: "Regional Tier-1 Metros", description: "Direct arterial air & express surface freight (Mumbai, Bengaluru, etc.)" },
  { code: "ZONE_C", letter: "C", name: "Zone C", label: "Rest of India Tier-2", description: "Secondary urban logistics lanes & major district headquarters" },
  { code: "ZONE_D", letter: "D", name: "Zone D", label: "Special Terrains & Remote", description: "Hills, Northeast, island territories & extended transit corridors" },
  { code: "ZONE_E", letter: "E", name: "Zone E", label: "Heavy Freight / White-Glove", description: "Crated oversized haulage (>20kg) requiring scheduled two-person uncrating" },
];

export interface PincodeEntry {
  id: string;
  pincode: string;
  city: string;
  state: string;
  zoneCode: "ZONE_A" | "ZONE_B" | "ZONE_C" | "ZONE_D";
  zoneLabel: string;
  isServiceable: boolean;
  carrierAccepted: boolean;
  verifiedDate: string;
}

export interface StaffUser {
  id: string;
  name: string;
  email: string;
  role: "SUPER_ADMIN" | "COMMERCE_ADMIN" | "PRODUCTION_STAFF" | "SUPPORT_STAFF";
  roleLabel: string;
  avatarInitials: string;
}

export interface AuditEntry {
  id: string;
  staffName: string;
  action: string;
  entityType: string;
  entityId: string;
  timestamp: string;
  details: string;
}

export interface ReturnRmaItem {
  id: string;
  rmaNumber: string; // e.g. RMA-2026-0042
  orderId: string;
  orderNumber: string;
  customerName: string;
  customerEmail: string;
  customerPhone?: string;
  productTitle: string;
  sku: string;
  amountRupees: number;
  trackType: "GRACE_COOLING" | "TRANSIT_DAMAGE" | "STATUTORY_DEFECT";
  status: "REQUESTED" | "REVERSE_AWB_ISSUED" | "INTAKE_INSPECTED" | "REFUND_PROCESSED" | "REJECTED";
  reverseCarrier?: string;
  reverseAwbNumber?: string;
  inspectionVerdict?: "RESTOCK_TO_INVENTORY" | "RE_MACHINE_OR_POLISH" | "SCRAP_TO_FOUNDRY";
  inspectionNotes?: string;
  creditNoteNumber?: string; // Statutory Rule 53 e.g. CN-2026-0012
  refundUtr?: string;
  gatewayRefundId?: string;
  createdAt: string;
  resolvedAt?: string;
}

export interface InventoryItem {
  id: string;
  variantId: string;
  productId: string;
  productName: string;
  variantTitle: string;
  sku: string;
  finishName: string;
  category: string;
  onHandStock: number;
  reservedStock: number;
  availableStock: number; // onHandStock - reservedStock
  lowStockThreshold: number;
  maxStockThreshold?: number;
  warehouseLocation: string; // e.g. "Delhi Hub (110062) - Bay A3"
  priceRupees: number;
  imageUrl?: string;
  isPublished?: boolean;
  isDraft?: boolean;
  productIsPublished?: boolean;
  productMode?: "READY_STOCK" | "MADE_TO_ORDER" | "QUOTE_ONLY";
}

export interface StockMovementRecord {
  id: string;
  inventoryId: string;
  sku: string;
  productName: string;
  type: "INITIAL_STOCK" | "RESTOCK" | "ORDER_FULFILLED" | "RETURN_RESTOCK" | "MANUAL_ADJUSTMENT" | "FOUNDRY_RECEIPT" | "SCRAP_DISCREPANCY" | "COMMITTED_RESERVE";
  quantity: number; // positive for addition, negative for deduction
  balanceAfter: number;
  referenceId?: string; // Order #, RMA #, or Adjustment Ticket
  notes: string;
  staffName: string;
  timestamp: string;
}

export const INITIAL_ORDERS: AdminOrder[] = [];

export const INITIAL_BULK_INQUIRIES: BulkInquiry[] = [];

export const INITIAL_SUPPORT_TICKETS: SupportTicket[] = [];

export const INITIAL_CUSTOMERS: CustomerProfile[] = [];

export const INITIAL_CATALOGUE: CatalogueItem[] = [];

export const INITIAL_PINCODES: PincodeEntry[] = [];

export const STAFF_USERS: StaffUser[] = [
  {
    id: "usr_admin_1",
    name: "Ar. Vikramaditya (Admin)",
    email: "admin@vdesign.in",
    role: "SUPER_ADMIN",
    roleLabel: "Super Administrator · Executive Control",
    avatarInitials: "AV",
  },
  {
    id: "usr_prod_2",
    name: "Rajesh Sharma (Workshop Head)",
    email: "workshop@vdesign.in",
    role: "PRODUCTION_STAFF",
    roleLabel: "Production Staff · Workshop Machining Release",
    avatarInitials: "RS",
  },
  {
    id: "usr_comm_3",
    name: "Kavita Rao (Client Desk)",
    email: "clientdesk@tavistra.in",
    role: "SUPPORT_STAFF",
    roleLabel: "Support Specialist · Courier & Ticket Resolution",
    avatarInitials: "KR",
  },
  {
    id: "usr_comm_4",
    name: "Pooja Mehta (Commerce Director)",
    email: "commerce@tavistra.in",
    role: "COMMERCE_ADMIN",
    roleLabel: "Commerce Admin · Catalogue, Quotes & Logistics",
    avatarInitials: "PM",
  },
];

export const INITIAL_AUDIT_LOGS: AuditEntry[] = [];

export const INITIAL_INVENTORY: InventoryItem[] = [];

export const INITIAL_STOCK_MOVEMENTS: StockMovementRecord[] = [];

export const INITIAL_RMAS: ReturnRmaItem[] = [];
